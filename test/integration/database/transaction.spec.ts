import type { DataSource, EntityManager, QueryRunner } from 'typeorm';
import { DataSource as TypeORMDataSource } from 'typeorm';
import {
    afterAll,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from 'vitest';
import {
    DriverError,
    isDatabaseLockConflictError,
    isDatabaseUniqueViolationError,
    readDatabaseErrorCode,
    runInTransaction,
    withLockedEntity,
} from '../../../src';
import { ConstraintParent } from '../../data/entity/constraint-parent';
import {
    abortsFailedTransaction,
    createIntegrationDataSourceOptions,
    endsTransactionOnDeadlock,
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

// in an aborted transaction the insert fails for that reason instead
async function insertDuplicateAndIgnore(manager: EntityManager) : Promise<void> {
    await insertDuplicate(manager).catch(() => undefined);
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
            expect(isDatabaseUniqueViolationError((error as DriverError).cause)).toBe(true);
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

        it('should name the failure which aborted the transaction, not one a savepoint confined', async () => {
            const error = await capture(runInTransaction(dataSource, async (manager) => {
                await runInTransaction(manager, insertDuplicate, { join: false }).catch(() => undefined);
                await manager.query('SELECT * FROM typeorm_extension_missing_table').catch(() => undefined);
                await insertDuplicateAndIgnore(manager);
            }));

            expect(error).toBeInstanceOf(DriverError);
            expect(readDatabaseErrorCode((error as DriverError).cause)).toEqual('42P01');
        });

        it('should keep the first failure as cause, also if a later one is reported by the parser', async () => {
            const error = await capture(runInTransaction(dataSource, async (manager) => {
                await insertDuplicateAndCatch(manager);
                await manager.query('SELEC 1').catch(() => undefined);
            }));

            expectAborted(error);
        });

        it('should store nothing after a savepoint in the aborted transaction', async () => {
            // typeorm rolls back the whole transaction when SAVEPOINT fails
            const error = await capture(runInTransaction(dataSource, async (manager) => {
                await insertDuplicateAndCatch(manager);
                await runInTransaction(manager, async () => undefined, { join: false }).catch(() => undefined);
                await manager.insert(ConstraintParent, { id: 4, name: 'after' }).catch(() => undefined);
            }));

            expectAborted(error);
            expect(await readNames()).toEqual(['a', 'b']);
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

    describe.runIf(endsTransactionOnDeadlock(driver))('with a deadlock', () => {
        // Two calls update rows 1 and 2 in opposite order. The victim catches
        // the error and goes on writing. Resolves the victims' errors.
        async function runDeadlock(
            sources: [DataSource | EntityManager, DataSource | EntityManager],
            cross: (manager: EntityManager, fn: (manager: EntityManager) => Promise<void>, index: number) => Promise<void>,
        ) : Promise<unknown[]> {
            const locked = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];

            const run = (index: number) => runInTransaction(sources[index], async (manager) => {
                await manager.update(ConstraintParent, { id: index + 1 }, { name: `${index}-first` });
                locked[index].resolve();
                await locked[1 - index].promise;

                try {
                    await cross(manager, async (inner) => {
                        await inner.update(ConstraintParent, { id: 2 - index }, { name: `${index}-second` });
                    }, index);
                } catch {
                    await manager.insert(ConstraintParent, { id: 10 + index, name: `${index}-after` }).catch(() => undefined);
                }
            });

            const results = await Promise.allSettled([run(0), run(1)]);

            return results.flatMap((result) => (result.status === 'rejected' ? [result.reason] : []));
        }

        async function expectWinnerOnly(errors: unknown[]) {
            expect(errors).toHaveLength(1);

            if (driver !== 'mssql') {
                // mssql refuses the commit by itself
                expect(errors[0]).toBeInstanceOf(DriverError);
                expect(isDatabaseLockConflictError((errors[0] as DriverError).cause)).toBe(true);
            }

            const names = await readNames();
            const winner = names[0].charAt(0);

            expect(names.sort()).toEqual([`${winner}-first`, `${winner}-second`]);
        }

        it('should store nothing of a victim which caught the error', async () => {
            const errors = await runDeadlock([dataSource, dataSource], (manager, fn) => fn(manager));

            await expectWinnerOnly(errors);
        });

        it('should store nothing which was queued behind the deadlock', async () => {
            const errors = await runDeadlock([dataSource, dataSource], async (manager, fn, index) => {
                const update = fn(manager);

                // the update is sent by then, and waits for the lock
                await new Promise((resolve) => {
                    setImmediate(resolve);
                });

                const insert = manager.insert(ConstraintParent, { id: 20 + index, name: `${index}-queued` });

                const [result] = await Promise.allSettled([update, insert]);

                if (result.status === 'rejected') {
                    throw result.reason;
                }
            });

            expect(errors).toHaveLength(1);

            const names = await readNames();
            const winner = names[0].charAt(0);

            expect(names.sort()).toEqual([`${winner}-first`, `${winner}-queued`, `${winner}-second`]);
        });

        // On postgres the savepoint confines the deadlock, so the victim goes on.
        it.runIf(driver === 'mysql' || driver === 'mariadb')('should end the outer transaction with a nested one', async () => {
            const runners : QueryRunner[] = [dataSource.createQueryRunner(), dataSource.createQueryRunner()];

            try {
                const errors = await runDeadlock(
                    [runners[0].manager, runners[1].manager],
                    (manager, fn) => runInTransaction(manager, fn, { join: false }),
                );

                await expectWinnerOnly(errors);

                // the query runners are usable afterwards
                for (const [index, runner] of runners.entries()) {
                    expect(runner.isTransactionActive).toBe(false);

                    await runInTransaction(runner.manager, async (manager) => {
                        await manager.insert(ConstraintParent, { id: 20 + index, name: `later-${index}` });
                    });
                    await expect(runInTransaction(runner.manager, async (manager) => {
                        await manager.insert(ConstraintParent, { id: 30, name: 'rolled back' });

                        throw new Error('boom');
                    })).rejects.toThrow('boom');
                }
            } finally {
                await Promise.all(runners.map((runner) => runner.release()));
            }

            const names = await readNames();

            expect(names).toHaveLength(4);
            expect(names).toEqual(expect.arrayContaining(['later-0', 'later-1']));
        });

        it.runIf(driver === 'mariadb')('should store nothing after a snapshot conflict', async () => {
            const queryRunner = dataSource.createQueryRunner();

            try {
                // off by default before mariadb 11.6.2
                await queryRunner.query('SET SESSION innodb_snapshot_isolation = ON');

                const error = await capture(runInTransaction(queryRunner.manager, async (manager) => {
                    await manager.insert(ConstraintParent, { id: 3, name: 'before' });
                    expect(await manager.count(ConstraintParent)).toBe(3);

                    // another connection changes a row of the snapshot
                    await dataSource.getRepository(ConstraintParent).update({ id: 1 }, { name: 'other' });

                    await manager.update(ConstraintParent, { id: 1 }, { name: 'mine' }).catch(() => undefined);
                    await manager.insert(ConstraintParent, { id: 4, name: 'after' }).catch(() => undefined);
                }));

                expect(error).toBeInstanceOf(DriverError);
                expect(readDatabaseErrorCode((error as DriverError).cause)).toEqual('ER_CHECKREAD');
            } finally {
                await queryRunner.query('SET SESSION innodb_snapshot_isolation = DEFAULT');
                await queryRunner.release();
            }

            expect(await readNames()).toEqual(['other', 'b']);
        });
    });

    describe('with abortOnFailure', () => {
        const options = { abortOnFailure: true };

        function expectAborted(error: unknown) {
            expect(error).toBeInstanceOf(DriverError);
            expect(isDatabaseUniqueViolationError((error as DriverError).cause)).toBe(true);
        }

        it('should reject with a caught failure as cause, and store nothing', async () => {
            expectAborted(await capture(runInTransaction(dataSource, async (manager) => {
                await manager.update(ConstraintParent, { id: 1 }, { name: 'a1' });
                await insertDuplicateAndCatch(manager);

                return 'done';
            }, options)));

            expect(await readNames()).toEqual(['a', 'b']);
        });

        it('should refuse a statement after the caught failure, with the same cause', async () => {
            expectAborted(await capture(runInTransaction(dataSource, async (manager) => {
                await insertDuplicateAndCatch(manager);

                // let through, this is what the call rejects with
                await manager.update(ConstraintParent, { id: 1 }, { name: 'a1' });
            }, options)));

            expect(await readNames()).toEqual(['a', 'b']);
        });

        it('should reject with what abort was given as cause, and store nothing', async () => {
            const failure = new Error('refused reference');

            const error = await capture(runInTransaction(dataSource, async (manager, { abort }) => {
                await manager.update(ConstraintParent, { id: 1 }, { name: 'a1' });
                abort(failure);

                expect(await capture(manager.update(ConstraintParent, { id: 2 }, { name: 'b1' })))
                    .toBeInstanceOf(DriverError);
            }, options));

            expect(error).toBeInstanceOf(DriverError);
            expect((error as DriverError).cause).toBe(failure);
            expect(await readNames()).toEqual(['a', 'b']);
        });

        it('should not end the outer transaction for a failure a savepoint confined', async () => {
            await runInTransaction(dataSource, async (manager) => {
                await manager.update(ConstraintParent, { id: 1 }, { name: 'a1' });

                // the nested call inherits the option
                expectAborted(await capture(runInTransaction(manager, async (nested) => {
                    await nested.insert(ConstraintParent, { id: 5, name: 'e' });
                    await insertDuplicateAndCatch(nested);
                }, { join: false })));

                await manager.insert(ConstraintParent, { id: 4, name: 'd' });
            }, options);

            expect(await readNames()).toEqual(['a1', 'b', 'd']);
        });

        it('should send no statement of its own', async () => {
            const statements : string[] = [];
            const { createQueryRunner } = dataSource;
            const spy = vi.spyOn(dataSource, 'createQueryRunner').mockImplementation((mode) => {
                const runner = createQueryRunner.call(dataSource, mode);
                const { query } = runner;

                runner.query = ((sql: string, ...args: any[]) => {
                    statements.push(sql);

                    return (query as (...input: any[]) => Promise<any>).call(runner, sql, ...args);
                }) as QueryRunner['query'];

                return runner;
            });

            try {
                await runInTransaction(dataSource, async (manager) => {
                    await manager.update(ConstraintParent, { id: 1 }, { name: 'a1' });
                }, options);
            } finally {
                spy.mockRestore();
            }

            // what is left is how the driver opens and ends a transaction
            const own = statements.filter((sql) => !/^(START TRANSACTION|BEGIN|COMMIT|SET TRANSACTION|(RELEASE )?SAVEPOINT cockroach_restart)/.test(sql));

            expect(own).toHaveLength(1);
            expect(own[0]).toMatch(/^UPDATE/);
        });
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
