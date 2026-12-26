import type { DataSource, EntityManager } from 'typeorm';
import { DataSource as TypeORMDataSource } from 'typeorm';
import {
    afterAll,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
} from 'vitest';
import {
    DriverError,
    isDatabaseUniqueViolationError,
    readDatabaseErrorCode,
    runInTransaction,
    withLockedEntity,
} from '../../../src';
import { ConstraintParent } from '../../data/entity/constraint-parent';
import {
    abortsFailedTransaction,
    createIntegrationDataSourceOptions,
    supportsTransaction,
    useIntegrationDriver,
} from '../../data/typeorm/integration';

const driver = useIntegrationDriver();

async function capture(promise: Promise<unknown>) : Promise<unknown> {
    try {
        await promise;
    } catch (e) {
        return e;
    }

    throw new Error('The call was expected to fail.');
}

// 'b' is taken by row 2
async function insertDuplicate(manager: EntityManager) : Promise<void> {
    await manager.insert(ConstraintParent, { id: 3, name: 'b' });
}

async function insertDuplicateAndCatch(manager: EntityManager) : Promise<void> {
    try {
        await insertDuplicate(manager);
    } catch (e) {
        if (!isDatabaseUniqueViolationError(e)) {
            throw e;
        }
    }
}

describe.runIf(supportsTransaction(driver))(`src/database/transaction (${driver})`, () => {
    let dataSource : DataSource;

    async function readNames() : Promise<string[]> {
        const rows = await dataSource.getRepository(ConstraintParent).find({ order: { id: 'ASC' } });

        return rows.map((row) => row.name);
    }

    async function dropTables() : Promise<void> {
        const queryRunner = dataSource.createQueryRunner();

        try {
            await queryRunner.dropTable('constraint_child', true, true, true);
            await queryRunner.dropTable('constraint_parent', true, true, true);
        } finally {
            await queryRunner.release();
        }
    }

    beforeAll(async () => {
        dataSource = new TypeORMDataSource(createIntegrationDataSourceOptions([ConstraintParent]));
        await dataSource.initialize();
        await dropTables();
        await dataSource.synchronize(false);
    });

    beforeEach(async () => {
        await dataSource.getRepository(ConstraintParent).clear();
        await dataSource.getRepository(ConstraintParent).insert([
            { id: 1, name: 'a' },
            { id: 2, name: 'b' },
        ]);
    });

    afterAll(async () => {
        if (!dataSource || !dataSource.isInitialized) {
            return;
        }

        await dropTables();
        await dataSource.destroy();
    });

    it('should commit and resolve what the callback returns', async () => {
        await expect(runInTransaction(dataSource, async (manager) => {
            await manager.update(ConstraintParent, { id: 1 }, { name: 'a1' });

            return 'done';
        })).resolves.toEqual('done');

        expect(await readNames()).toEqual(['a1', 'b']);
    });

    it('should roll back if the callback throws', async () => {
        await expect(runInTransaction(dataSource, async (manager) => {
            await manager.update(ConstraintParent, { id: 1 }, { name: 'a1' });

            throw new Error('boom');
        })).rejects.toThrow('boom');

        expect(await readNames()).toEqual(['a', 'b']);
    });

    describe.runIf(abortsFailedTransaction(driver))('with a statement failure aborting the transaction', () => {
        function expectAborted(error: unknown) {
            expect(error).toBeInstanceOf(DriverError);
            expect(readDatabaseErrorCode((error as DriverError).cause)).toEqual('25P02');
        }

        it('should reject if the callback caught the failure', async () => {
            expectAborted(await capture(runInTransaction(dataSource, async (manager) => {
                await manager.update(ConstraintParent, { id: 1 }, { name: 'a1' });
                await insertDuplicateAndCatch(manager);

                return 'done';
            })));

            expect(await readNames()).toEqual(['a', 'b']);
        });

        it('should reject withLockedEntity if the callback caught the failure', async () => {
            expectAborted(await capture(withLockedEntity(
                dataSource,
                ConstraintParent,
                { id: 1 },
                async (entity, manager) => {
                    await manager.update(ConstraintParent, { id: entity.id }, { name: 'a1' });
                    await insertDuplicateAndCatch(manager);

                    return 'done';
                },
            )));

            expect(await readNames()).toEqual(['a', 'b']);
        });

        it('should reject the opening call if the failure of a joined call was caught', async () => {
            expectAborted(await capture(runInTransaction(dataSource, async (manager) => {
                await runInTransaction(manager, insertDuplicate).catch(() => undefined);
            })));
        });

        it('should reject a nested call which caught the failure, and keep the outer usable', async () => {
            await runInTransaction(dataSource, async (manager) => {
                expectAborted(await capture(
                    runInTransaction(manager, insertDuplicateAndCatch, { join: false }),
                ));

                await manager.update(ConstraintParent, { id: 1 }, { name: 'a1' });
            });

            expect(await readNames()).toEqual(['a1', 'b']);
        });
    });

    it.runIf(driver && !abortsFailedTransaction(driver))('should commit the other writes if the callback caught a failure', async () => {
        await expect(runInTransaction(dataSource, async (manager) => {
            await manager.update(ConstraintParent, { id: 1 }, { name: 'a1' });
            await insertDuplicateAndCatch(manager);

            return 'done';
        })).resolves.toEqual('done');

        expect(await readNames()).toEqual(['a1', 'b']);
    });

    it('should keep the outer transaction usable if a nested call fails', async () => {
        await runInTransaction(dataSource, async (manager) => {
            const error = await capture(runInTransaction(manager, async (nested) => {
                await nested.update(ConstraintParent, { id: 2 }, { name: 'b1' });
                await nested.insert(ConstraintParent, { id: 3, name: 'a' });
            }, { join: false }));

            expect(isDatabaseUniqueViolationError(error)).toBe(true);

            await manager.update(ConstraintParent, { id: 1 }, { name: 'a1' });
        });

        expect(await readNames()).toEqual(['a1', 'b']);
    });

    it('should not roll back by itself if a joined call throws', async () => {
        await runInTransaction(dataSource, async (manager) => {
            await expect(runInTransaction(manager, async (joined) => {
                expect(joined).toBe(manager);
                await joined.update(ConstraintParent, { id: 1 }, { name: 'a1' });

                throw new Error('boom');
            })).rejects.toThrow('boom');
        });

        expect(await readNames()).toEqual(['a1', 'b']);
    });
});

describe.runIf(driver === 'mongodb')('src/database/transaction (mongodb)', () => {
    it('should refuse the driver', async () => {
        const dataSource = new TypeORMDataSource(createIntegrationDataSourceOptions([]));

        await expect(runInTransaction(dataSource, async () => 'done')).rejects.toBeInstanceOf(DriverError);
    });
});
