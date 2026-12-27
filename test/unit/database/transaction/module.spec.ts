import { EventEmitter } from 'node:events';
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
import { DriverError, isDatabaseUniqueViolationError, runInTransaction } from '../../../../src';
import { isTransactionIsolated, openTransaction } from '../../../../src/database/transaction/module';
import { readSavepointStatement } from '../../../../src/database/transaction/watch';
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

describe('src/database/transaction (watch)', () => {
    it.each([
        ['SAVEPOINT typeorm_1', { action: 'create', name: 'typeorm_1' }],
        ['RELEASE SAVEPOINT typeorm_1', { action: 'release', name: 'typeorm_1' }],
        ['ROLLBACK TO SAVEPOINT typeorm_2', { action: 'rollback', name: 'typeorm_2' }],
        // by hand
        ['ROLLBACK TO retry', { action: 'rollback', name: 'retry' }],
        // mssql
        ['SAVE TRANSACTION typeorm_1', { action: 'create', name: 'typeorm_1' }],
        ['ROLLBACK TRANSACTION typeorm_1', { action: 'rollback', name: 'typeorm_1' }],
        ['ROLLBACK', undefined],
        ['COMMIT', undefined],
        ['SELECT 1', undefined],
    ])('should read what %s does to a savepoint', (sql, expected) => {
        expect(readSavepointStatement(sql)).toEqual(expected);
    });

    it('should run without a query runner, as on mongodb', async () => {
        // typeorm's mongodb manager has none, and its transaction() opens nothing
        const manager = {
            dataSource: { options: { type: 'mongodb' } },
            transaction: (fn: (manager: EntityManager) => Promise<unknown>) => fn(manager),
        } as unknown as EntityManager;
        const failure = new Error('refused reference');

        await expect(openTransaction(manager, async () => 'done')).resolves.toEqual('done');

        const error = await openTransaction(manager, async (_, { abort }) => abort(failure)).catch((e) => e);

        expect(error).toBeInstanceOf(DriverError);
        expect(error.cause).toBe(failure);
    });
});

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

describe('src/database/transaction (server drivers, faked runner)', () => {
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

describe('src/database/transaction (abortOnFailure, faked runner)', () => {
    // no vendor code: any failure counts
    const boom = new Error('boom');
    const failing = (sql: string) => {
        if (sql === 'FAIL') {
            throw boom;
        }

        return [];
    };

    it.each(['postgres', 'mysql'] as const)('should reject on %s if the callback caught a failure, and send nothing after it', async (type) => {
        const { dataSource, statements } = create(failing, type);

        const error = await runInTransaction(dataSource, async (manager) => {
            await manager.query('A');
            await manager.query('FAIL').catch(() => undefined);

            const refused = await manager.query('B').catch((e) => e);

            expect(refused).toBeInstanceOf(DriverError);
            expect(refused.cause).toBe(boom);

            return 'done';
        }, { abortOnFailure: true }).catch((e) => e);

        expect(error).toBeInstanceOf(DriverError);
        expect(error.cause).toBe(boom);
        expect(statements).toEqual(['START TRANSACTION', 'A', 'FAIL', 'ROLLBACK']);
    });

    it('should send no statement of its own', async () => {
        const { dataSource, statements } = create(() => []);

        await expect(runInTransaction(dataSource, async (manager) => {
            await manager.query('A');

            return 'done';
        }, { abortOnFailure: true })).resolves.toEqual('done');

        expect(statements).toEqual(['START TRANSACTION', 'A', 'COMMIT']);
    });

    it('should rethrow a failure the callback did not catch as it is', async () => {
        const { dataSource } = create(failing);

        await expect(runInTransaction(dataSource, (manager) => manager.query('FAIL'), { abortOnFailure: true }))
            .rejects.toBe(boom);
    });

    it('should refuse what is queued behind a failure', async () => {
        const { dataSource, statements } = create(async (sql) => {
            await new Promise((resolve) => {
                setImmediate(resolve);
            });

            return failing(sql);
        });

        await expect(runInTransaction(dataSource, async (manager) => {
            const results = await Promise.allSettled([manager.query('FAIL'), manager.query('A'), manager.query('B')]);

            expect(results.map((result) => result.status)).toEqual(['rejected', 'rejected', 'rejected']);
        }, { abortOnFailure: true })).rejects.toBeInstanceOf(DriverError);

        expect(statements).toEqual(['START TRANSACTION', 'FAIL', 'ROLLBACK']);
    });

    it('should let a savepoint confine a failure', async () => {
        const { dataSource, statements } = create(failing);

        await expect(runInTransaction(dataSource, async (manager) => {
            // the nested call rejects although it caught
            const nested = await runInTransaction(manager, async (inner) => {
                await inner.query('FAIL').catch(() => undefined);
            }, { join: false, abortOnFailure: true }).catch((e) => e);

            expect(nested).toBeInstanceOf(DriverError);
            expect(nested.cause).toBe(boom);

            await manager.query('A');

            return 'done';
        }, { abortOnFailure: true })).resolves.toEqual('done');

        expect(statements).toEqual([
            'START TRANSACTION',
            'SAVEPOINT typeorm_1',
            'FAIL',
            'ROLLBACK TO SAVEPOINT typeorm_1',
            'A',
            'COMMIT',
        ]);
    });

    it('should let a savepoint of typeorm confine a failure', async () => {
        const { dataSource, statements } = create(failing);

        await runInTransaction(dataSource, async (manager) => {
            await manager.transaction((inner) => inner.query('FAIL')).catch(() => undefined);
            await manager.query('A');
        }, { abortOnFailure: true });

        expect(statements.slice(-2)).toEqual(['A', 'COMMIT']);
    });

    it('should refuse a savepoint after a failure', async () => {
        const { dataSource, statements } = create(failing);

        const error = await runInTransaction(dataSource, async (manager) => {
            await manager.query('FAIL').catch(() => undefined);
            await runInTransaction(manager, async () => undefined, { join: false }).catch(() => undefined);
        }, { abortOnFailure: true }).catch((e) => e);

        expect(error).toBeInstanceOf(DriverError);
        expect(error.cause).toBe(boom);
        expect(statements).toEqual(['START TRANSACTION', 'FAIL', 'ROLLBACK']);
    });

    it('should refuse a subscriber which writes on before the commit', async () => {
        const { dataSource, statements } = create(failing);

        dataSource.subscribers.push({
            beforeTransactionCommit: async ({ queryRunner }) => {
                await queryRunner.query('FAIL').catch(() => undefined);
                await queryRunner.query('INSERT').catch(() => undefined);
            },
        });

        const error = await runInTransaction(dataSource, async () => 'done', { abortOnFailure: true })
            .catch((e) => e);

        // typeorm's commit is refused, with the failure as cause
        expect(error).toBeInstanceOf(DriverError);
        expect(error.cause).toBe(boom);
        expect(statements).toEqual(['START TRANSACTION', 'FAIL', 'ROLLBACK']);
    });

    it('should count the error of a stream', async () => {
        const { dataSource, statements } = create(() => []);
        const queryRunner = dataSource.createQueryRunner();
        const stream = new EventEmitter();
        const original = vi.spyOn(queryRunner, 'stream').mockImplementation(async () => stream as any);

        const error = await runInTransaction(queryRunner.manager, async (manager) => {
            const output = await manager.queryRunner!.stream('SELECT');

            output.on('error', () => undefined);
            output.emit('error', boom);

            await expect(manager.queryRunner!.stream('SELECT')).rejects.toBeInstanceOf(DriverError);
        }, { abortOnFailure: true }).catch((e) => e);

        expect(error).toBeInstanceOf(DriverError);
        expect(error.cause).toBe(boom);
        expect(original).toHaveBeenCalledTimes(1);
        expect(statements).toEqual(['START TRANSACTION', 'ROLLBACK']);

        // no longer watched
        await queryRunner.stream('SELECT');
        expect(original).toHaveBeenCalledTimes(2);
    });

    it('should abort without a failed statement, and keep the first failure', async () => {
        const { dataSource, statements } = create(() => []);
        const first = new Error('refused reference');

        const error = await runInTransaction(dataSource, async (manager, { abort }) => {
            await manager.query('A');
            abort(first);
            abort(new Error('second'));

            const refused = await manager.query('B').catch((e) => e);

            expect(refused).toBeInstanceOf(DriverError);
            expect(refused.cause).toBe(first);

            return 'done';
        }).catch((e) => e);

        expect(error).toBeInstanceOf(DriverError);
        expect(error.cause).toBe(first);
        // not abortOnFailure: the probe is the helper's, but never reached
        expect(statements).toEqual(['START TRANSACTION', 'A', 'ROLLBACK']);
    });

    it('should keep a failed statement as cause if abort follows', async () => {
        const { dataSource } = create(failing);

        const error = await runInTransaction(dataSource, async (manager, { abort }) => {
            await manager.query('FAIL').catch(() => undefined);
            abort(new Error('later'));
        }, { abortOnFailure: true }).catch((e) => e);

        expect(error.cause).toBe(boom);
    });

    it('should reject a joined call which aborts, as if it had thrown', async () => {
        const { dataSource, statements } = create(() => [], 'mysql');
        const failure = new Error('refused reference');

        const join = (manager: EntityManager) => runInTransaction(manager, async (joined, { abort }) => {
            abort(failure);

            return 'done';
        });

        // let through, it rolls back
        const error = await runInTransaction(dataSource, join).catch((e) => e);

        expect(error).toBeInstanceOf(DriverError);
        expect(error.cause).toBe(failure);
        expect(statements).toEqual(['START TRANSACTION', 'ROLLBACK']);

        // caught, the transaction is the opening call's to end
        await runInTransaction(dataSource, async (manager) => {
            await join(manager).catch(() => undefined);
            await manager.query('A');
        });

        expect(statements.slice(-2)).toEqual(['A', 'COMMIT']);
    });

    it('should reject a nested call without the option whose failure was caught, where the driver releases a savepoint', async () => {
        const { dataSource, statements } = create(failing);

        await runInTransaction(dataSource, async (manager) => {
            const nested = await runInTransaction(manager, async (inner) => {
                await inner.query('FAIL').catch(() => undefined);
            }, { join: false }).catch((e) => e);

            // the release is refused, and typeorm rolls the savepoint back
            expect(nested).toBeInstanceOf(DriverError);
            expect(nested.cause).toBe(boom);

            await manager.query('A');
        }, { abortOnFailure: true });

        expect(statements.slice(-3)).toEqual(['ROLLBACK TO SAVEPOINT typeorm_1', 'A', 'COMMIT']);
    });

    it('should end only the savepoint if a nested call aborts', async () => {
        const { dataSource, statements } = create(() => []);
        const failure = new Error('refused reference');

        await runInTransaction(dataSource, async (manager) => {
            const nested = await runInTransaction(manager, async (inner, { abort }) => {
                abort(failure);
            }, { join: false }).catch((e) => e);

            expect(nested).toBeInstanceOf(DriverError);
            expect(nested.cause).toBe(failure);

            await manager.query('A');
        });

        expect(statements).toEqual([
            'START TRANSACTION',
            'SAVEPOINT typeorm_1',
            'ROLLBACK TO SAVEPOINT typeorm_1',
            'A',
            'SELECT 1',
            'COMMIT',
        ]);
    });

    it('should reject a joined call which aborts in a transaction the helper did not open', async () => {
        const { dataSource, statements } = create(() => []);
        const queryRunner = dataSource.createQueryRunner();
        const failure = new Error('refused reference');

        await queryRunner.startTransaction();

        const error = await runInTransaction(queryRunner.manager, async (manager, { abort }) => {
            abort(failure);

            return 'done';
        }).catch((e) => e);

        expect(error).toBeInstanceOf(DriverError);
        expect(error.cause).toBe(failure);

        // the transaction is the caller's
        await queryRunner.rollbackTransaction();
        expect(statements).toEqual(['START TRANSACTION', 'ROLLBACK']);
    });

    it('should not let a savepoint undo an abort of the outer call', async () => {
        const { dataSource, statements } = create(failing);
        const failure = new Error('refused reference');

        const error = await runInTransaction(dataSource, async (manager, { abort }) => {
            await runInTransaction(manager, async (inner) => {
                abort(failure);
                await inner.query('FAIL');
            }, { join: false }).catch(() => undefined);

            await manager.query('A').catch(() => undefined);
        }, { abortOnFailure: true }).catch((e) => e);

        expect(error).toBeInstanceOf(DriverError);
        expect(error.cause).toBe(failure);
        // FAIL and A are refused
        expect(statements).toEqual([
            'START TRANSACTION',
            'SAVEPOINT typeorm_1',
            'ROLLBACK TO SAVEPOINT typeorm_1',
            'ROLLBACK',
        ]);
    });

    it('should not let an older savepoint undo a failure before a newer one', async () => {
        const { dataSource, statements } = create(failing);

        const error = await runInTransaction(dataSource, async (manager, { abort }) => {
            await runInTransaction(manager, async () => {
                // by a sibling, while the savepoint is open
                abort(boom);

                throw new Error('nested');
            }, { join: false }).catch(() => undefined);
        }).catch((e) => e);

        expect(error).toBeInstanceOf(DriverError);
        expect(error.cause).toBe(boom);
        expect(statements.at(-1)).toEqual('ROLLBACK');
    });

    it('should keep an abort of the outer call after a failed statement in a savepoint', async () => {
        const { dataSource, statements } = create(failing);
        const failure = new Error('refused reference');

        const error = await runInTransaction(dataSource, async (manager, { abort }) => {
            await runInTransaction(manager, async (inner) => {
                await inner.query('FAIL').catch(() => undefined);
                abort(failure);
            }, { join: false }).catch(() => undefined);

            await manager.query('A').catch(() => undefined);
        }, { abortOnFailure: true }).catch((e) => e);

        expect(error).toBeInstanceOf(DriverError);
        // the first failure stays the cause
        expect(error.cause).toBe(boom);
        expect(statements).not.toContain('A');
        expect(statements.at(-1)).toEqual('ROLLBACK');
    });

    it('should let a nested call switch abortOnFailure on for its savepoint', async () => {
        const { dataSource, statements } = create(failing, 'mysql');

        await runInTransaction(dataSource, async (manager) => {
            const nested = await runInTransaction(manager, async (inner) => {
                await inner.query('FAIL').catch(() => undefined);
            }, { join: false, abortOnFailure: true }).catch((e) => e);

            expect(nested).toBeInstanceOf(DriverError);

            // not the outer call's choice: a caught failure does not end it
            await manager.query('FAIL').catch(() => undefined);
            await manager.query('A');
        });

        expect(statements.slice(-4)).toEqual(['ROLLBACK TO SAVEPOINT typeorm_1', 'FAIL', 'A', 'COMMIT']);
    });

    it('should keep the probe if a stream was opened', async () => {
        const { dataSource, statements } = create(() => []);
        const queryRunner = dataSource.createQueryRunner();

        vi.spyOn(queryRunner, 'stream').mockImplementation(async () => new EventEmitter() as any);

        await runInTransaction(queryRunner.manager, async (manager) => {
            await manager.queryRunner!.stream('SELECT');
        }, { abortOnFailure: true });

        expect(statements).toEqual(['START TRANSACTION', 'SELECT 1', 'COMMIT']);
    });

    it('should not swallow the error of a stream nobody listens to', async () => {
        const { dataSource } = create(() => []);
        const queryRunner = dataSource.createQueryRunner();
        const stream = new EventEmitter();

        vi.spyOn(queryRunner, 'stream').mockImplementation(async () => stream as any);

        let thrown : unknown;

        const error = await runInTransaction(queryRunner.manager, async (manager) => {
            await manager.queryRunner!.stream('SELECT');

            try {
                stream.emit('error', boom);
            } catch (e) {
                thrown = e;
            }
        }, { abortOnFailure: true }).catch((e) => e);

        expect(thrown).toBe(boom);
        expect(error).toBeInstanceOf(DriverError);
        expect(error.cause).toBe(boom);
    });

    it('should leave the error of a stream to a listener which is there', async () => {
        const { dataSource } = create(() => []);
        const queryRunner = dataSource.createQueryRunner();
        const stream = new EventEmitter();
        const listener = vi.fn();

        vi.spyOn(queryRunner, 'stream').mockImplementation(async () => stream as any);

        const error = await runInTransaction(queryRunner.manager, async (manager) => {
            const output = await manager.queryRunner!.stream('SELECT');

            // runs and is gone before any other listener
            output.prependOnceListener('error', listener);
            output.emit('error', boom);
        }, { abortOnFailure: true }).catch((e) => e);

        expect(listener).toHaveBeenCalledWith(boom);
        expect(error).toBeInstanceOf(DriverError);
        expect(error.cause).toBe(boom);
    });

    it('should refuse a stream queued behind a failure', async () => {
        const { dataSource } = create(async (sql) => {
            await new Promise((resolve) => {
                setImmediate(resolve);
            });

            return failing(sql);
        });
        const queryRunner = dataSource.createQueryRunner();
        const original = vi.spyOn(queryRunner, 'stream').mockImplementation(async () => new EventEmitter() as any);

        let results : PromiseSettledResult<unknown>[] = [];

        const error = await runInTransaction(queryRunner.manager, async (manager) => {
            results = await Promise.allSettled([manager.query('FAIL'), manager.queryRunner!.stream('SELECT')]);
        }, { abortOnFailure: true }).catch((e) => e);

        expect(results.map((result) => result.status)).toEqual(['rejected', 'rejected']);
        expect(original).not.toHaveBeenCalled();
        expect(error).toBeInstanceOf(DriverError);
        expect(error.cause).toBe(boom);
    });

    it('should keep the cause of an abort if a statement on its way ends the transaction', async () => {
        const deadlock = Object.assign(new Error('Deadlock found'), { code: 'ER_LOCK_DEADLOCK' });
        const { dataSource } = create(async (sql) => {
            await new Promise((resolve) => {
                setImmediate(resolve);
            });

            if (sql === 'UPDATE') {
                throw deadlock;
            }

            return [];
        }, 'mysql');
        const first = new Error('refused reference');

        const error = await runInTransaction(dataSource, async (manager, { abort }) => {
            const pending = manager.query('UPDATE').catch(() => undefined);

            // wait until it is sent
            await Promise.resolve();
            abort(first);
            await pending;
        }).catch((e) => e);

        expect(error).toBeInstanceOf(DriverError);
        expect(error.cause).toBe(first);
    });

    it('should leave the query runner unwatched after an abort without abortOnFailure', async () => {
        const { dataSource } = create(() => []);
        const queryRunner = dataSource.createQueryRunner();
        const { query, stream } = queryRunner;

        let refused : unknown;

        const error = await runInTransaction(queryRunner.manager, async (manager, { abort }) => {
            abort(boom);

            refused = await manager.queryRunner!.stream('SELECT').catch((e) => e);
        }).catch((e) => e);

        expect(refused).toBeInstanceOf(DriverError);
        expect(error).toBeInstanceOf(DriverError);
        expect(error.cause).toBe(boom);
        expect(queryRunner.query).toBe(query);
        expect(queryRunner.stream).toBe(stream);
    });

    it('should leave the query runner unwatched', async () => {
        const { dataSource, statements } = create(failing, 'mysql');
        const queryRunner = dataSource.createQueryRunner();
        const { query, stream } = queryRunner;

        await runInTransaction(queryRunner.manager, async (manager, { abort }) => {
            abort(boom);
        }, { abortOnFailure: true }).catch(() => undefined);

        expect(queryRunner.query).toBe(query);
        expect(queryRunner.stream).toBe(stream);

        await queryRunner.query('SELECT 2');
        expect(statements.at(-1)).toEqual('SELECT 2');
    });
});

describe('src/database/transaction (serialized, better-sqlite3)', () => {
    let dataSource : DataSource;

    const options = { abortOnFailure: true, serialized: true };

    async function readNames() : Promise<string[]> {
        const rows = await dataSource.getRepository(Role).find({ order: { id: 'ASC' } });

        return rows.map((row) => row.name);
    }

    beforeEach(async () => {
        dataSource = createDataSource({
            ...createDataSourceOptions(),
            synchronize: true,
        });
        await dataSource.initialize();
        await dataSource.getRepository(Role).insert({ id: 1, name: 'a' });
    });

    afterEach(async () => {
        await dataSource.destroy();
    });

    it('should commit a result', async () => {
        await expect(runInTransaction(dataSource, async (manager) => {
            expect(manager.queryRunner?.isTransactionActive).toBe(true);
            await manager.insert(Role, { id: 2, name: 'b' });

            return 'done';
        }, { serialized: true })).resolves.toEqual('done');

        expect(await readNames()).toEqual(['a', 'b']);
    });

    it('should roll back a throw', async () => {
        await expect(runInTransaction(dataSource, async (manager) => {
            await manager.insert(Role, { id: 2, name: 'b' });

            throw new Error('boom');
        }, { serialized: true })).rejects.toThrow('boom');

        expect(await readNames()).toEqual(['a']);
    });

    it('should commit the other writes after a caught failure without abortOnFailure', async () => {
        await runInTransaction(dataSource, async (manager) => {
            await manager.insert(Role, { id: 2, name: 'b' });
            await manager.insert(Role, { id: 1, name: 'taken' }).catch(() => undefined);
        }, { serialized: true });

        expect(await readNames()).toEqual(['a', 'b']);
    });

    it('should reject with a caught unique violation as cause, and store nothing', async () => {
        const error = await runInTransaction(dataSource, async (manager) => {
            await manager.insert(Role, { id: 2, name: 'b' });
            await manager.insert(Role, { id: 1, name: 'taken' }).catch(() => undefined);

            const refused = await manager.insert(Role, { id: 3, name: 'c' }).catch((e) => e);

            expect(refused).toBeInstanceOf(DriverError);
            expect(isDatabaseUniqueViolationError(refused.cause)).toBe(true);
        }, options).catch((e) => e);

        expect(error).toBeInstanceOf(DriverError);
        expect(isDatabaseUniqueViolationError(error.cause)).toBe(true);
        expect(await readNames()).toEqual(['a']);
    });

    it('should reject with what abort was given as cause, and store nothing', async () => {
        const failure = new Error('refused reference');

        const error = await runInTransaction(dataSource, async (manager, { abort }) => {
            await manager.insert(Role, { id: 2, name: 'b' });
            abort(failure);
        }, options).catch((e) => e);

        expect(error).toBeInstanceOf(DriverError);
        expect(error.cause).toBe(failure);
        expect(await readNames()).toEqual(['a']);
    });

    it('should not end the outer transaction for a failure a savepoint confined', async () => {
        await runInTransaction(dataSource, async (manager) => {
            await manager.insert(Role, { id: 2, name: 'b' });

            await expect(runInTransaction(manager, async (nested) => {
                await nested.insert(Role, { id: 3, name: 'c' });
                await nested.insert(Role, { id: 1, name: 'taken' });
            }, { join: false, serialized: true })).rejects.toSatisfy(isDatabaseUniqueViolationError);

            await manager.insert(Role, { id: 4, name: 'd' });
        }, options);

        expect(await readNames()).toEqual(['a', 'b', 'd']);
    });

    it('should need the option in a joined call as well', async () => {
        await runInTransaction(dataSource, async (manager) => {
            await expect(runInTransaction(manager, async () => 'joined')).rejects.toBeInstanceOf(DriverError);

            await expect(runInTransaction(manager, async (joined) => {
                expect(joined).toBe(manager);
                await joined.insert(Role, { id: 2, name: 'b' });

                return 'joined';
            }, { serialized: true })).resolves.toEqual('joined');
        }, { serialized: true });

        expect(await readNames()).toEqual(['a', 'b']);
    });

    it('should not let a savepoint undo an abort of the outer call without abortOnFailure', async () => {
        const failure = new Error('refused reference');

        const error = await runInTransaction(dataSource, async (manager, { abort }) => {
            await manager.insert(Role, { id: 2, name: 'b' });

            await runInTransaction(manager, async () => {
                abort(failure);

                throw new Error('nested');
            }, { join: false, serialized: true }).catch(() => undefined);
        }, { serialized: true }).catch((e) => e);

        expect(error).toBeInstanceOf(DriverError);
        expect(error.cause).toBe(failure);
        expect(await readNames()).toEqual(['a']);
    });

    it('should leave the shared connection usable', async () => {
        await runInTransaction(dataSource, async (manager) => {
            await manager.insert(Role, { id: 1, name: 'taken' }).catch(() => undefined);
        }, options).catch(() => undefined);

        await dataSource.getRepository(Role).insert({ id: 2, name: 'b' });
        await runInTransaction(dataSource, (manager) => manager.insert(Role, { id: 3, name: 'c' }), options);

        expect(await readNames()).toEqual(['a', 'b', 'c']);
    });

    it('should reject an abort without a transaction', async () => {
        const failure = new Error('refused reference');

        const error = await runInTransaction(dataSource, async (manager, { abort }) => {
            await manager.insert(Role, { id: 2, name: 'kept' });
            abort(failure);
        }, { strict: false }).catch((e) => e);

        expect(error).toBeInstanceOf(DriverError);
        expect(error.cause).toBe(failure);
        // nothing was open to roll back
        expect(await readNames()).toEqual(['a', 'kept']);
    });

    it('should still refuse mongodb', async () => {
        const manager = { dataSource: { options: { type: 'mongodb' } } } as unknown as EntityManager;
        const fn = vi.fn();

        await expect(runInTransaction(manager, fn, { serialized: true })).rejects.toBeInstanceOf(DriverError);
        expect(fn).not.toHaveBeenCalled();
    });
});
