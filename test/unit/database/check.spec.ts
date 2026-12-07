/* eslint-disable max-classes-per-file */
import fs from 'node:fs';
import path from 'node:path';
import type { DataSourceOptions, MigrationInterface } from 'typeorm';
import { DataSource } from 'typeorm';
import {
    afterEach,
    describe,
    expect,
    it,
    vi,
} from 'vitest';
import type { MigrationsInput } from '../../../src';
import {
    MigrationBaseline,
    MigrationPlanError,
    checkDatabase,
    hasDatabase,
    setDataSource,
} from '../../../src';
import { useRuntimeRegistry } from '../../../src/runtime';
import { createDataSource, createDataSourceOptions } from '../../data/typeorm/factory';
import { AddWidgetSize1700000000004 } from '../../data/typeorm/migration-baseline/add-widget-size';
import { Baseline1700000000003 } from '../../data/typeorm/migration-baseline/baseline';
import { AddWidgetColor1700000000002 } from '../../data/typeorm/migration-baseline/legacy/add-widget-color';
import { CreateWidget1700000000001 } from '../../data/typeorm/migration-baseline/legacy/create-widget';

/**
 * typeorm refuses a migration class without a timestamp suffix
 * when it collects the pending migrations.
 */
class MigrationWithoutTimestamp implements MigrationInterface {
    async up() : Promise<void> {
        // no-op
    }

    async down() : Promise<void> {
        // no-op
    }
}

const databasePath = path.join(
    import.meta.dirname,
    '..',
    '..',
    '..',
    'writable',
    'check-database.sqlite',
);

function createFileDataSourceOptions(input: Partial<DataSourceOptions> = {}) : DataSourceOptions {
    return {
        type: 'better-sqlite3',
        entities: createDataSourceOptions().entities,
        database: databasePath,
        ...input,
    } as DataSourceOptions;
}

/**
 * Run a callback against the file database through a data source
 * of its own, which knows no entities.
 */
async function inspectFile<T>(fn: (dataSource: DataSource) => Promise<T>) : Promise<T> {
    const inspector = new DataSource({ type: 'better-sqlite3', database: databasePath });

    await inspector.initialize();

    try {
        return await fn(inspector);
    } finally {
        await inspector.destroy();
    }
}

async function readTableNames() : Promise<string[]> {
    return inspectFile(async (inspector) => {
        const rows : { name: string }[] = await inspector.query(
            'SELECT name FROM sqlite_master WHERE type = \'table\' ORDER BY name',
        );

        return rows.map((row) => row.name);
    });
}

/**
 * A table with one row, which a dropped schema would lose.
 */
async function seedFile() : Promise<void> {
    fs.mkdirSync(path.dirname(databasePath), { recursive: true });

    await inspectFile(async (inspector) => {
        await inspector.query('CREATE TABLE "keep" ("id" integer PRIMARY KEY)');
        await inspector.query('INSERT INTO "keep" ("id") VALUES (1)');
    });
}

/**
 * An empty file is an empty sqlite database: the check opens it, but never a missing one.
 */
function createEmptyFile() : void {
    fs.mkdirSync(path.dirname(databasePath), { recursive: true });
    fs.writeFileSync(databasePath, '');
}

async function readKeptRows() : Promise<unknown[]> {
    return inspectFile((inspector) => inspector.query('SELECT "id" FROM "keep"'));
}

describe('src/database/methods/check', () => {
    let dataSource : DataSource | undefined;

    afterEach(async () => {
        vi.restoreAllMocks();
        useRuntimeRegistry().reset();

        if (dataSource && dataSource.isInitialized) {
            await dataSource.destroy();
        }

        dataSource = undefined;

        fs.rmSync(databasePath, { force: true });
    });

    /**
     * Count the query runners the instance hands out and their releases.
     * With an error, the runner's hasTable probe throws it.
     */
    function instrument(instance: DataSource, error?: Error) {
        const counter = { createQueryRunner: 0, release: 0 };
        const createQueryRunner = instance.createQueryRunner.bind(instance);

        instance.createQueryRunner = (...args) => {
            counter.createQueryRunner++;

            const queryRunner = createQueryRunner(...args);
            const release = queryRunner.release.bind(queryRunner);

            if (error) {
                queryRunner.hasTable = async () => {
                    throw error;
                };
            }

            queryRunner.release = async () => {
                counter.release++;

                return release();
            };

            return queryRunner;
        };

        return counter;
    }

    async function registerFailingProbe(error: Error) {
        dataSource = createDataSource();
        await dataSource.initialize();

        const counter = instrument(dataSource, error);

        setDataSource(dataSource);

        return counter;
    }

    it('should report a missing database when the probe raises 3D000', async () => {
        const counter = await registerFailingProbe(
            Object.assign(new Error('database "x" does not exist'), { code: '3D000' }),
        );

        await expect(checkDatabase()).resolves.toEqual({
            exists: false,
            schema: false,
            migrationsPending: [],
        });
        expect(counter.release).toBe(1);
        expect(dataSource?.isInitialized).toBe(true);
    });

    it('should rethrow any other probe error and release the runner', async () => {
        const error = new Error('boom');
        const counter = await registerFailingProbe(error);

        await expect(checkDatabase()).rejects.toBe(error);
        expect(counter.release).toBe(1);
        expect(dataSource?.isInitialized).toBe(true);
    });

    it('should destroy an owned data source when the check throws after initialize', async () => {
        const destroy = vi.spyOn(DataSource.prototype, 'destroy');

        await expect(checkDatabase({
            options: {
                ...createDataSourceOptions(),
                migrations: [MigrationWithoutTimestamp],
            },
        })).rejects.toThrow('Migration class name should have a JavaScript timestamp appended');
        expect(destroy).toHaveBeenCalledTimes(1);
    });

    it('should destroy an owned data source when releasing the runner fails', async () => {
        const destroy = vi.spyOn(DataSource.prototype, 'destroy');
        const { createQueryRunner } = DataSource.prototype;

        vi.spyOn(DataSource.prototype, 'createQueryRunner').mockImplementation(function create(this: DataSource, mode) {
            const queryRunner = createQueryRunner.call(this, mode);

            queryRunner.release = async () => {
                throw new Error('release failed');
            };

            return queryRunner;
        });

        await expect(checkDatabase({ options: createDataSourceOptions() })).rejects.toThrow('release failed');
        expect(destroy).toHaveBeenCalledTimes(1);
    });

    it('should report an existing database without its tables on plain options', async () => {
        // a fresh in-memory database exists, but none of the entity tables do
        const result = await checkDatabase({ options: createDataSourceOptions() });

        expect(result).toEqual({
            exists: true,
            schema: false,
            migrationsPending: [],
        });
    });

    it('should report a missing better-sqlite3 file without creating it', async () => {
        fs.mkdirSync(path.dirname(databasePath), { recursive: true });

        await expect(checkDatabase({ options: createFileDataSourceOptions() })).resolves.toEqual({
            exists: false,
            schema: false,
            migrationsPending: [],
        });
        expect(fs.existsSync(databasePath)).toBe(false);
    });

    it('should not drop the schema on options with dropSchema', async () => {
        await seedFile();

        await checkDatabase({ options: createFileDataSourceOptions({ dropSchema: true }) });

        expect(await readKeptRows()).toEqual([{ id: 1 }]);
    });

    describe('passed data source', () => {
        it('should take precedence over options and stay initialized', async () => {
            dataSource = createDataSource();
            await dataSource.initialize();
            await dataSource.synchronize();

            const counter = instrument(dataSource);

            // the options branch would reject on this migration
            const result = await checkDatabase({
                dataSource,
                options: {
                    ...createDataSourceOptions(),
                    migrations: [MigrationWithoutTimestamp],
                },
            });

            expect(result).toEqual({
                exists: true,
                schema: true,
                migrationsPending: [],
            });
            expect(counter.createQueryRunner).toBeGreaterThanOrEqual(1);
            expect(dataSource.isInitialized).toBe(true);
        });

        it('should not destroy it with dataSourceCleanup', async () => {
            dataSource = createDataSource();
            await dataSource.initialize();

            const counter = instrument(dataSource);

            await checkDatabase({ dataSource, dataSourceCleanup: true });

            expect(counter.createQueryRunner).toBeGreaterThanOrEqual(1);
            expect(dataSource.isInitialized).toBe(true);
        });

        it('should check an uninitialized one on a copy', async () => {
            dataSource = createDataSource({
                ...createDataSourceOptions(),
                synchronize: false,
            });

            const counter = instrument(dataSource);

            const result = await checkDatabase({ dataSource });

            expect(result).toEqual({
                exists: true,
                schema: false,
                migrationsPending: [],
            });
            expect(counter.createQueryRunner).toBe(0);
            expect(dataSource.isInitialized).toBe(false);
        });

        it('should not synchronize an uninitialized one', async () => {
            createEmptyFile();

            dataSource = createDataSource(createFileDataSourceOptions({ synchronize: true }));

            const result = await checkDatabase({ dataSource });

            expect(result).toEqual({
                exists: true,
                schema: false,
                migrationsPending: [],
            });
            expect(dataSource.isInitialized).toBe(false);
            // synchronize would have created the entity tables in the file
            expect(await readTableNames()).toEqual([]);
        });

        it('should not drop the schema of an uninitialized one', async () => {
            await seedFile();

            dataSource = createDataSource(createFileDataSourceOptions({ dropSchema: true }));

            await checkDatabase({ dataSource });

            expect(dataSource.isInitialized).toBe(false);
            expect(await readKeptRows()).toEqual([{ id: 1 }]);
        });

        it('should rethrow a probe error without destroying it', async () => {
            dataSource = createDataSource();
            await dataSource.initialize();

            const error = new Error('boom');
            const counter = instrument(dataSource, error);

            await expect(checkDatabase({ dataSource })).rejects.toBe(error);
            expect(counter.release).toBe(1);
            expect(dataSource.isInitialized).toBe(true);
        });
    });

    describe('registered data source', () => {
        it('should not initialize an uninitialized one', async () => {
            createEmptyFile();

            dataSource = createDataSource(createFileDataSourceOptions({ synchronize: true }));
            setDataSource(dataSource);

            const result = await checkDatabase();

            expect(result).toEqual({
                exists: true,
                schema: false,
                migrationsPending: [],
            });
            expect(dataSource.isInitialized).toBe(false);
            expect(await readTableNames()).toEqual([]);
        });

        it('should use an initialized one as is', async () => {
            dataSource = createDataSource({
                ...createDataSourceOptions(),
                synchronize: true,
            });
            await dataSource.initialize();

            const counter = instrument(dataSource);

            setDataSource(dataSource);

            const result = await checkDatabase();

            // a copy would be a fresh in-memory database without tables
            expect(result.schema).toBe(true);
            expect(counter.createQueryRunner).toBeGreaterThanOrEqual(1);
            expect(dataSource.isInitialized).toBe(true);
        });
    });

    describe('with a baseline migration', () => {
        const LEGACY = [CreateWidget1700000000001, AddWidgetColor1700000000002];
        const CURRENT = [Baseline1700000000003, AddWidgetSize1700000000004];

        const names = (items: { name: string }[]) => items.map((item) => item.name);

        function migrationOptions(migrations: MigrationsInput) : DataSourceOptions {
            return {
                type: 'better-sqlite3', 
                database: databasePath, 
                migrations, 
            };
        }

        async function runFile(migrations: MigrationsInput) {
            fs.mkdirSync(path.dirname(databasePath), { recursive: true });

            const runner = new DataSource(migrationOptions(migrations));

            await runner.initialize();

            try {
                await runner.runMigrations();
            } finally {
                await runner.destroy();
            }
        }

        it('should list the baseline on a fresh database', async () => {
            createEmptyFile();

            const result = await checkDatabase({ options: migrationOptions(CURRENT) });

            expect(result.schema).toBe(false);
            expect(names(result.migrationsPending)).toEqual(['Baseline1700000000003', 'AddWidgetSize1700000000004']);
        });

        it('should not list a baseline the runner adopts', async () => {
            await runFile(LEGACY);

            const result = await checkDatabase({ options: migrationOptions(CURRENT) });

            expect(result.schema).toBe(false);
            expect(names(result.migrationsPending)).toEqual(['AddWidgetSize1700000000004']);
        });

        it('should list a missing legacy migration before the pending ones', async () => {
            await runFile([CreateWidget1700000000001]);

            const result = await checkDatabase({ options: migrationOptions(CURRENT) });

            expect(names(result.migrationsPending)).toEqual(['AddWidgetColor1700000000002', 'AddWidgetSize1700000000004']);
        });

        it('should report a schema out of date while only the baseline marker is missing', async () => {
            await runFile(LEGACY);

            const result = await checkDatabase({ options: migrationOptions([Baseline1700000000003]) });

            expect(result).toEqual({
                exists: true,
                schema: false,
                migrationsPending: [],
            });
        });

        it('should report an up-to-date schema once the baseline is recorded', async () => {
            await runFile([Baseline1700000000003, AddWidgetSize1700000000004]);

            const result = await checkDatabase({ options: migrationOptions(CURRENT) });

            expect(result).toEqual({
                exists: true,
                schema: true,
                migrationsPending: [],
            });
        });

        it('should not count a table listed in ignoreTables', async () => {
            fs.mkdirSync(path.dirname(databasePath), { recursive: true });

            await inspectFile(async (inspector) => {
                await inspector.query('CREATE TABLE foreign_table (id integer)');
            });

            await expect(checkDatabase({ options: migrationOptions(CURRENT) }))
                .rejects.toBeInstanceOf(MigrationPlanError);

            const result = await checkDatabase({
                options: migrationOptions(CURRENT),
                ignoreTables: ['foreign_table'],
            });

            expect(names(result.migrationsPending)).toEqual(['Baseline1700000000003', 'AddWidgetSize1700000000004']);
        });

        it('should answer hasDatabase where checkDatabase refuses', async () => {
            await runFile(LEGACY);

            class NoLegacyBaseline1700000000003 extends MigrationBaseline {
                async up(): Promise<void> {
                    // noop
                }
            }

            const options = migrationOptions([NoLegacyBaseline1700000000003]);

            await expect(checkDatabase({ options })).rejects.toBeInstanceOf(MigrationPlanError);
            await expect(hasDatabase({ options })).resolves.toBe(true);
        });

        it('should throw the refusal of the runner', async () => {
            await runFile(LEGACY);

            class NoLegacyBaseline1700000000003 extends MigrationBaseline {
                async up(): Promise<void> {
                    // noop
                }
            }

            await expect(checkDatabase({ options: migrationOptions([NoLegacyBaseline1700000000003]) }))
                .rejects.toBeInstanceOf(MigrationPlanError);
        });
    });

    describe('hasDatabase', () => {
        it('should report an existing database', async () => {
            await expect(hasDatabase({ options: createDataSourceOptions() })).resolves.toBe(true);
        });

        it('should report a database it can not connect to as missing', async () => {
            const options = {
                type: 'better-sqlite3',
                // below a file: neither the directory nor the database can be created
                database: path.join(import.meta.filename, 'db.sqlite'),
            } as DataSourceOptions;

            await expect(hasDatabase({ options })).resolves.toBe(false);
        });

        it('should report a missing database when the probe raises 3D000', async () => {
            const counter = await registerFailingProbe(
                Object.assign(new Error('database "x" does not exist'), { code: '3D000' }),
            );

            await expect(hasDatabase()).resolves.toBe(false);
            expect(counter.release).toBe(1);
            expect(dataSource?.isInitialized).toBe(true);
        });

        it('should report an initialized data source which can not reach its database as missing', async () => {
            // initialize() is skipped for it, the probe is the only connection check
            const counter = await registerFailingProbe(
                Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), { code: 'ECONNREFUSED' }),
            );

            await expect(hasDatabase()).resolves.toBe(false);
            expect(counter.release).toBe(1);
            expect(dataSource?.isInitialized).toBe(true);
        });

        it('should not create a missing better-sqlite3 file', async () => {
            fs.mkdirSync(path.dirname(databasePath), { recursive: true });

            await expect(hasDatabase({ options: createFileDataSourceOptions() })).resolves.toBe(false);
            expect(fs.existsSync(databasePath)).toBe(false);
        });

        it('should report an existing better-sqlite3 file', async () => {
            await seedFile();

            await expect(hasDatabase({ options: createFileDataSourceOptions() })).resolves.toBe(true);
        });

        it('should not initialize a registered uninitialized data source', async () => {
            fs.mkdirSync(path.dirname(databasePath), { recursive: true });

            await seedFile();

            dataSource = createDataSource(createFileDataSourceOptions({ synchronize: true }));
            setDataSource(dataSource);

            await expect(hasDatabase()).resolves.toBe(true);
            expect(dataSource.isInitialized).toBe(false);
            expect(await readTableNames()).toEqual(['keep']);
        });

        it('should not plan migrations', async () => {
            const options = {
                ...createDataSourceOptions(),
                migrations: [MigrationWithoutTimestamp],
            };

            // checkDatabase rejects on this migration, see above
            await expect(hasDatabase({ options })).resolves.toBe(true);
        });
    });
});
