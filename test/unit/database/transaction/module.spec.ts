import type { DataSourceOptions, EntityManager } from 'typeorm';
import { DataSource } from 'typeorm';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from 'vitest';
import { DriverError, runInTransaction } from '../../../../src';
import { isTransactionIsolated } from '../../../../src/database/transaction/module';
import { Role } from '../../../data/entity/role';
import { createDataSource, createDataSourceOptions } from '../../../data/typeorm/factory';

describe('src/database/transaction', () => {
    let dataSource : DataSource;

    beforeEach(async () => {
        dataSource = createDataSource({
            ...createDataSourceOptions(),
            synchronize: true,
        });
        await dataSource.initialize();
    });

    afterEach(async () => {
        await dataSource.destroy();
    });

    it('should refuse a driver with one shared connection before calling the callback', async () => {
        const fn = vi.fn();

        await expect(runInTransaction(dataSource, fn)).rejects.toBeInstanceOf(DriverError);
        await expect(runInTransaction(dataSource.manager, fn)).rejects.toBeInstanceOf(DriverError);

        expect(fn).not.toHaveBeenCalled();
    });

    it('should run without a transaction if not strict', async () => {
        const spy = vi.spyOn(dataSource.createQueryRunner(), 'startTransaction');

        await expect(runInTransaction(dataSource, async (manager) => {
            expect(manager).toBe(dataSource.manager);
            await manager.insert(Role, { id: 1, name: 'kept' });

            throw new Error('boom');
        }, { strict: false })).rejects.toThrow('boom');

        expect(spy).not.toHaveBeenCalled();
        expect(await dataSource.getRepository(Role).countBy({ name: 'kept' })).toEqual(1);
    });

    it('should resolve what the callback returns', async () => {
        await expect(runInTransaction(dataSource, async () => 'done', { strict: false }))
            .resolves.toEqual('done');
    });

    it.each([
        ['postgres', true],
        ['aurora-postgres', true],
        ['cockroachdb', true],
        ['mysql', true],
        ['mariadb', true],
        ['aurora-mysql', true],
        ['mssql', true],
        ['oracle', true],
        ['sap', true],
        ['spanner', true],
        ['better-sqlite3', false],
        ['sqljs', false],
        ['capacitor', false],
        ['cordova', false],
        ['expo', false],
        ['nativescript', false],
        ['react-native', false],
        ['mongodb', false],
    ] as [DataSourceOptions['type'], boolean][])('should know whether %s isolates a transaction', (type, expected) => {
        expect(isTransactionIsolated(type)).toBe(expected);
    });
});

describe('src/database/transaction (drivers without savepoints)', () => {
    // The clients of both are not installed, so the open manager is faked.
    function createOpenManager(type: DataSourceOptions['type']) {
        const transaction = vi.fn();
        const manager = {
            dataSource: { options: { type } },
            queryRunner: { isTransactionActive: true },
            transaction,
        } as unknown as EntityManager;

        return { manager, transaction };
    }

    it.each(['sap', 'spanner'] as const)('should refuse to nest on %s without touching the open transaction', async (type) => {
        const { manager, transaction } = createOpenManager(type);
        const fn = vi.fn();

        await expect(runInTransaction(manager, fn, { join: false })).rejects.toBeInstanceOf(DriverError);

        expect(transaction).not.toHaveBeenCalled();
        expect(fn).not.toHaveBeenCalled();

        await expect(runInTransaction(manager, async () => 'joined')).resolves.toEqual('joined');
    });
});

describe('src/database/transaction (server drivers, faked runner)', () => {
    // A failed probe which is no aborted transaction can not be provoked on a
    // real server on demand, so the query of a real postgres runner is faked.
    function create(respond: (sql: string) => unknown, type: 'postgres' | 'mysql' = 'postgres') {
        const dataSource = new DataSource({ type, host: '127.0.0.1' });
        const statements : string[] = [];
        const { createQueryRunner } = dataSource;

        vi.spyOn(dataSource, 'createQueryRunner').mockImplementation((mode) => {
            const runner = createQueryRunner.call(dataSource, mode);

            vi.spyOn(runner, 'query').mockImplementation(async (sql: string) => {
                statements.push(sql);

                return respond(sql);
            });

            return runner;
        });

        return { dataSource, statements };
    }

    it('should probe once before the commit, in the opening call only', async () => {
        const { dataSource, statements } = create(() => []);

        await runInTransaction(dataSource, async (manager) => {
            await runInTransaction(manager, async (joined) => {
                expect(joined).toBe(manager);
            });
            await runInTransaction(manager, async () => undefined, { join: false });
        });

        expect(statements).toEqual([
            'START TRANSACTION',
            'SAVEPOINT typeorm_1',
            'RELEASE SAVEPOINT typeorm_1',
            'SELECT 1',
            'COMMIT',
        ]);
    });

    it('should rethrow any other failure of the probe as it is', async () => {
        const error = new Error('Connection terminated unexpectedly');
        const { dataSource, statements } = create((sql) => {
            if (sql === 'SELECT 1') {
                throw error;
            }

            return [];
        });

        await expect(runInTransaction(dataSource, async () => 'done')).rejects.toBe(error);
        expect(statements).toEqual(['START TRANSACTION', 'SELECT 1', 'ROLLBACK']);
    });

    it('should rethrow the error of the callback as it is', async () => {
        const error = Object.assign(new Error('aborted'), { code: '25P02' });
        const { dataSource, statements } = create(() => []);

        await expect(runInTransaction(dataSource, async () => {
            throw error;
        })).rejects.toBe(error);
        expect(statements).toEqual(['START TRANSACTION', 'ROLLBACK']);
    });

    it('should send nothing after the server ended the transaction', async () => {
        const deadlock = Object.assign(new Error('Deadlock found'), { code: 'ER_LOCK_DEADLOCK' });
        const { dataSource, statements } = create((sql) => {
            if (sql === 'UPDATE') {
                throw deadlock;
            }

            return [];
        }, 'mysql');
        const queryRunner = dataSource.createQueryRunner();

        const error = await runInTransaction(queryRunner.manager, async (manager) => {
            await runInTransaction(manager, (nested) => nested.query('UPDATE'), { join: false }).catch(() => undefined);
            await expect(manager.query('INSERT')).rejects.toBeInstanceOf(DriverError);
        }).catch((e) => e);

        expect(error).toBeInstanceOf(DriverError);
        expect(error.cause).toBe(deadlock);
        expect(statements).toEqual(['START TRANSACTION', 'SAVEPOINT typeorm_1', 'UPDATE', 'ROLLBACK']);

        // the query runner is no longer watched
        expect(queryRunner.isTransactionActive).toBe(false);
        await queryRunner.query('SELECT 2');
        expect(statements.at(-1)).toEqual('SELECT 2');
    });

    it('should rethrow a deadlock the callback did not catch as it is', async () => {
        const deadlock = Object.assign(new Error('Deadlock found'), { code: 'ER_LOCK_DEADLOCK' });
        const { dataSource } = create((sql) => {
            if (sql === 'UPDATE') {
                throw deadlock;
            }

            return [];
        }, 'mysql');

        await expect(runInTransaction(dataSource, (manager) => manager.query('UPDATE'))).rejects.toBe(deadlock);
    });

    it('should send what is still queued before the rollback', async () => {
        const { dataSource, statements } = create(async (sql) => {
            await new Promise((resolve) => {
                setImmediate(resolve);
            });

            if (sql === 'FAIL') {
                throw new Error('boom');
            }

            return [];
        }, 'mysql');

        await expect(runInTransaction(dataSource, async (manager) => {
            await Promise.all([manager.query('FAIL'), manager.query('A'), manager.query('B')]);
        })).rejects.toThrow('boom');

        // sent after the rollback, they would be stored
        expect(statements).toEqual(['START TRANSACTION', 'FAIL', 'A', 'B', 'ROLLBACK']);
    });

    it('should not wait for itself if a statement sends another one', async () => {
        // e.g. a subscriber in afterQuery, which typeorm awaits
        const { dataSource, statements } = create(
            (sql) => (sql === 'OUTER' ? queryRunner.query('INNER') : []),
            'mysql',
        );
        const queryRunner = dataSource.createQueryRunner();

        await runInTransaction(queryRunner.manager, (manager) => manager.query('OUTER'));

        expect(statements).toEqual(['START TRANSACTION', 'OUTER', 'INNER', 'COMMIT']);
    });

    it('should leave the query runner usable after nested calls which overlap', async () => {
        const deadlock = Object.assign(new Error('Deadlock found'), { code: 'ER_LOCK_DEADLOCK' });
        const { dataSource, statements } = create((sql) => {
            if (sql === 'UPDATE') {
                throw deadlock;
            }

            return [];
        }, 'mysql');
        const queryRunner = dataSource.createQueryRunner();

        await queryRunner.startTransaction();

        const slow = Promise.withResolvers<void>();
        const first = runInTransaction(queryRunner.manager, (manager) => manager.query('UPDATE'), { join: false });
        const second = runInTransaction(queryRunner.manager, () => slow.promise, { join: false });

        await expect(first).rejects.toThrow();
        slow.resolve();
        await second.catch(() => undefined);

        await queryRunner.query('SELECT 2');
        expect(statements.at(-1)).toEqual('SELECT 2');
    });

    it('should cover a subscriber which writes on before the commit', async () => {
        const deadlock = Object.assign(new Error('Deadlock found'), { code: 'ER_LOCK_DEADLOCK' });
        const { dataSource, statements } = create((sql) => {
            if (sql === 'UPDATE') {
                throw deadlock;
            }

            return [];
        }, 'mysql');

        dataSource.subscribers.push({
            beforeTransactionCommit: async ({ queryRunner }) => {
                await queryRunner.query('UPDATE').catch(() => undefined);
                await queryRunner.query('INSERT').catch(() => undefined);
            },
            // the transaction is over, so this is no part of it
            afterTransactionRollback: async ({ queryRunner }) => {
                await queryRunner.query('LOG');
            },
        });

        const error = await runInTransaction(dataSource, async () => 'done').catch((e) => e);

        expect(error).toBeInstanceOf(DriverError);
        expect(error.cause).toBe(deadlock);
        expect(statements).toEqual(['START TRANSACTION', 'UPDATE', 'ROLLBACK', 'LOG']);
    });
});
