import fs from 'node:fs';
import path from 'node:path';
import type { DataSourceOptions, QueryRunner } from 'typeorm';
import { DataSource, EntitySchema } from 'typeorm';
import {
    afterEach,
    describe,
    expect,
    it,
    vi,
} from 'vitest';
import type { SchemaSnapshotObject } from '../../../../../src';
import {
    DriverError,
    SchemaSnapshotError,
    getSchemaSnapshot,
} from '../../../../../src';
import type { SnapshotReadContext, SnapshotReader } from '../../../../../src/database/schema/snapshot/types';
import { READERS } from '../../../../../src/database/schema/snapshot/readers';

const directory = path.join(import.meta.dirname, '..', '..', '..', '..', '..', 'writable', 'schema-snapshot');

const files: string[] = [];

function databaseFile(): string {
    fs.mkdirSync(directory, { recursive: true });

    const file = path.join(directory, `${Date.now()}-${Math.random().toString(36).slice(2)}.sql`);

    files.push(file);

    return file;
}

function optionsOf(database: string, extra: Partial<DataSourceOptions> = {}): DataSourceOptions {
    return {
        type: 'better-sqlite3',
        database,
        ...extra,
    } as DataSourceOptions;
}

/**
 * Register a reader for a driver (the driver readers come with their own tasks) and record its contexts.
 */
function register(type: DataSourceOptions['type'], read: SnapshotReader = async () => []): SnapshotReadContext[] {
    const contexts: SnapshotReadContext[] = [];

    READERS[type] = async (context) => {
        contexts.push(context);

        return read(context);
    };

    return contexts;
}

afterEach(() => {
    for (const type of Object.keys(READERS)) {
        delete READERS[type as DataSourceOptions['type']];
    }

    for (const file of files.splice(0)) {
        fs.rmSync(file, { force: true });
    }

    vi.restoreAllMocks();
});

describe('database/schema/snapshot', () => {
    it('refuses an unsupported driver with DriverError', async () => {
        await expect(getSchemaSnapshot({ type: 'mongodb' } as DataSourceOptions)).rejects.toThrow(DriverError);
        await expect(getSchemaSnapshot({ type: 'mongodb' } as DataSourceOptions))
            .rejects.toThrow('The driver mongodb is not supported yet.');

        // refused before connecting: sql.js would open its in-memory database
        const initialize = vi.spyOn(DataSource.prototype, 'initialize');

        await expect(getSchemaSnapshot({ type: 'sqljs' } as DataSourceOptions)).rejects.toThrow('The driver sqljs is not supported yet.');
        await expect(getSchemaSnapshot({ type: 'sap' } as DataSourceOptions)).rejects.toThrow(DriverError);
        expect(initialize).not.toHaveBeenCalled();
    });

    it('hands the reader the schema and the excluded tables', async () => {
        const contexts = register('better-sqlite3');

        await getSchemaSnapshot(optionsOf(databaseFile()), { ignoreTables: ['legacy'] });
        await getSchemaSnapshot(optionsOf(databaseFile(), { migrationsTableName: 'm', metadataTableName: 'meta' }));

        const names = ['legacy', 'LEGACY', 'migrations', 'typeorm_metadata', 'm', 'meta', 'other'];

        expect(contexts.map(({ schema, isExcluded }) => ({ schema, excluded: names.filter(isExcluded) }))).toEqual([
            // sqlite compares names case-insensitively
            { schema: 'main', excluded: ['legacy', 'LEGACY', 'migrations', 'typeorm_metadata'] },
            { schema: 'main', excluded: ['m', 'meta'] },
        ]);
    });

    it('sorts the objects by kind, then table, then name, and leaves sqlite text as written', async () => {
        const objects: SchemaSnapshotObject[] = [
            {
                kind: 'view',
                table: null,
                name: 'v',
                definition: 'SELECT main.x FROM t',
            },
            {
                kind: 'column',
                table: 'u',
                name: 'a',
                definition: 'integer',
            },
            {
                kind: 'column',
                table: 't',
                name: 'b',
                definition: 'integer',
            },
            {
                kind: 'table',
                table: null,
                name: 't',
                definition: '',
            },
            {
                kind: 'column',
                table: 't',
                name: 'a',
                definition: 'integer',
            },
        ];

        register('better-sqlite3', async () => objects);

        const snapshot = await getSchemaSnapshot(optionsOf(databaseFile()));

        expect(snapshot.objects.map((object) => `${object.kind}:${object.table}:${object.name}`)).toEqual([
            'column:t:a',
            'column:t:b',
            'column:u:a',
            'table:null:t',
            'view:null:v',
        ]);
        expect(snapshot.objects[4].definition).toBe('SELECT main.x FROM t');
    });

    it('snapshots an empty schema', async () => {
        register('better-sqlite3');

        expect(await getSchemaSnapshot(optionsOf(databaseFile()))).toEqual({ objects: [] });
    });

    it('strips the own qualifier and pins the search path on postgres', async () => {
        const statements: string[] = [];
        const queryRunner = {
            connection: { options: { type: 'postgres', schema: 'app' } },
            async query(sql: string) {
                statements.push(sql);

                return sql === 'SHOW search_path' ? [{ search_path: 'public' }] : [];
            },
        } as unknown as QueryRunner;
        const dataSource = new DataSource({ type: 'postgres', schema: 'app' });

        Object.defineProperty(dataSource, 'isInitialized', { value: true });

        const contexts = register('postgres', async () => {
            expect(statements).toHaveLength(2);

            return [
                {
                    kind: 'routine',
                    table: null,
                    name: 'f(integer)',
                    definition: 'CREATE FUNCTION app.f(a integer) RETURNS integer AS $$ SELECT app.g(a) $$',
                },
                {
                    kind: 'index',
                    table: 't',
                    name: 'i',
                    definition: 'CREATE INDEX i ON app.t USING btree (other.h(a), \'app.x\')',
                },
            ];
        });

        const snapshot = await getSchemaSnapshot(dataSource, { queryRunner });

        expect(contexts[0].schema).toBe('app');
        expect(snapshot.objects.map((object) => object.definition)).toEqual([
            'CREATE INDEX i ON t USING btree (other.h(a), \'app.x\')',
            'CREATE FUNCTION f(a integer) RETURNS integer AS $$ SELECT app.g(a) $$',
        ]);
        // read, pinned and restored
        expect(statements).toEqual([
            'SHOW search_path',
            'SELECT set_config(\'search_path\', quote_ident($1), false)',
            'SELECT set_config(\'search_path\', $1, false)',
        ]);
    });

    it('reads the current schema once and pins it without a configured one', async () => {
        const statements: [string, unknown[] | undefined][] = [];
        const queryRunner = {
            connection: { options: { type: 'postgres' } },
            async query(sql: string, parameters?: unknown[]) {
                statements.push([sql, parameters]);

                if (sql === 'SHOW search_path') {
                    return [{ search_path: 'public' }];
                }

                return sql.startsWith('SELECT current_schema()') ? [{ schema: 'other' }] : [];
            },
        } as unknown as QueryRunner;
        const dataSource = new DataSource({ type: 'postgres' });

        Object.defineProperty(dataSource, 'isInitialized', { value: true });

        const contexts = register('postgres');

        await getSchemaSnapshot(dataSource, { queryRunner });

        expect(contexts[0].schema).toBe('other');
        expect(statements).toEqual([
            ['SELECT current_schema() AS "schema"', undefined],
            ['SHOW search_path', undefined],
            ['SELECT set_config(\'search_path\', quote_ident($1), false)', ['other']],
            ['SELECT set_config(\'search_path\', $1, false)', ['public']],
        ]);
    });

    it('refuses a postgres session without a current schema before pinning', async () => {
        const statements: string[] = [];
        const queryRunner = {
            connection: { options: { type: 'postgres' } },
            async query(sql: string) {
                statements.push(sql);

                return [{ schema: null }];
            },
        } as unknown as QueryRunner;
        const dataSource = new DataSource({ type: 'postgres' });

        Object.defineProperty(dataSource, 'isInitialized', { value: true });
        register('postgres');

        await expect(getSchemaSnapshot(dataSource, { queryRunner })).rejects.toThrow('has no current schema');
        expect(statements).toEqual(['SELECT current_schema() AS "schema"']);
    });

    it('refuses overlapping reads on one postgres runner and restores the path once', async () => {
        const { promise: paused, resolve: resume } = Promise.withResolvers<void>();
        const runnerOf = (statements: [string, unknown[] | undefined][]) => ({
            connection: { options: { type: 'postgres', schema: 'app' } },
            async query(sql: string, parameters?: unknown[]) {
                statements.push([sql, parameters]);

                return sql === 'SHOW search_path' ? [{ search_path: 'public' }] : [];
            },
        } as unknown as QueryRunner);
        const statements: [string, unknown[] | undefined][] = [];
        const queryRunner = runnerOf(statements);
        const dataSource = new DataSource({ type: 'postgres', schema: 'app' });

        Object.defineProperty(dataSource, 'isInitialized', { value: true });

        let reads = 0;

        register('postgres', async () => {
            reads++;

            if (reads === 1) {
                await paused;
            }

            return [];
        });

        const first = getSchemaSnapshot(dataSource, { queryRunner });

        await expect(getSchemaSnapshot(dataSource, { queryRunner })).rejects.toThrow(SchemaSnapshotError);
        // another runner is not blocked
        expect(await getSchemaSnapshot(dataSource, { queryRunner: runnerOf([]) })).toEqual({ objects: [] });

        resume();

        expect(await first).toEqual({ objects: [] });
        // the path is restored once, to the value before the pin
        expect(statements.filter(([sql]) => sql === 'SELECT set_config(\'search_path\', $1, false)'))
            .toEqual([['SELECT set_config(\'search_path\', $1, false)', ['public']]]);
    });

    it('frees the runner after a failing read', async () => {
        const queryRunner = {
            connection: { options: { type: 'postgres', schema: 'app' } },
            async query(sql: string) {
                return sql === 'SHOW search_path' ? [{ search_path: 'public' }] : [];
            },
        } as unknown as QueryRunner;
        const dataSource = new DataSource({ type: 'postgres', schema: 'app' });

        Object.defineProperty(dataSource, 'isInitialized', { value: true });

        let reads = 0;

        register('postgres', async () => {
            reads++;

            if (reads === 1) {
                throw new Error('read failed');
            }

            return [];
        });

        await expect(getSchemaSnapshot(dataSource, { queryRunner })).rejects.toThrow('read failed');
        expect(await getSchemaSnapshot(dataSource, { queryRunner })).toEqual({ objects: [] });
    });

    it('leaves the text of a comment as written', async () => {
        const queryRunner = {
            connection: { options: { type: 'postgres', schema: 'app' } },
            async query(sql: string) {
                return sql === 'SHOW search_path' ? [{ search_path: 'public' }] : [];
            },
        } as unknown as QueryRunner;
        const dataSource = new DataSource({ type: 'postgres', schema: 'app' });

        Object.defineProperty(dataSource, 'isInitialized', { value: true });

        register('postgres', async () => [{
            kind: 'comment',
            table: 't',
            name: 'table',
            definition: 'see app.t',
        }]);

        const snapshot = await getSchemaSnapshot(dataSource, { queryRunner });

        expect(snapshot.objects[0].definition).toBe('see app.t');
    });

    it('uses a given query runner without releasing it', async () => {
        const contexts = register('better-sqlite3');
        const dataSource = new DataSource(optionsOf(databaseFile()));

        await dataSource.initialize();

        const queryRunner = dataSource.createQueryRunner();

        try {
            await getSchemaSnapshot(dataSource, { queryRunner });

            expect(contexts[0].queryRunner).toBe(queryRunner);
            expect(queryRunner.isReleased).toBe(false);
            expect(dataSource.isInitialized).toBe(true);
        } finally {
            await queryRunner.release();
            await dataSource.destroy();
        }
    });

    it('refuses overlapping reads on one query runner', async () => {
        const { promise: paused, resolve: resume } = Promise.withResolvers<void>();

        register('better-sqlite3', async () => {
            await paused;

            return [];
        });

        const dataSource = new DataSource(optionsOf(databaseFile()));

        await dataSource.initialize();

        const queryRunner = dataSource.createQueryRunner();

        try {
            const first = getSchemaSnapshot(dataSource, { queryRunner });

            await expect(getSchemaSnapshot(dataSource, { queryRunner })).rejects.toThrow(SchemaSnapshotError);
            await expect(getSchemaSnapshot(dataSource, { queryRunner })).rejects.toThrow('already reading');

            resume();

            expect(await first).toEqual({ objects: [] });
            // free again once the first read is done
            expect(await getSchemaSnapshot(dataSource, { queryRunner })).toEqual({ objects: [] });
        } finally {
            await queryRunner.release();
            await dataSource.destroy();
        }
    });

    it('notReadable when a reader throws it', async () => {
        register('better-sqlite3', async () => {
            throw SchemaSnapshotError.notReadable('trigger', 'the server lacks pg_trigger.tgparentid (version 12)');
        });

        const destroy = vi.spyOn(DataSource.prototype, 'destroy');
        const promise = getSchemaSnapshot(optionsOf(databaseFile()));

        await expect(promise).rejects.toThrow(SchemaSnapshotError);
        await expect(promise).rejects.toThrow('trigger');
        await expect(promise).rejects.toThrow('pg_trigger.tgparentid (version 12)');
        expect(destroy).toHaveBeenCalledTimes(1);
    });

    it('destroys an owned data source when releasing its query runner fails', async () => {
        register('better-sqlite3');

        const create = DataSource.prototype.createQueryRunner;
        const destroy = vi.spyOn(DataSource.prototype, 'destroy');

        vi.spyOn(DataSource.prototype, 'createQueryRunner').mockImplementation(function createQueryRunner(this: DataSource, ...args) {
            const runner = create.apply(this, args);
            const release = runner.release.bind(runner);

            runner.release = async () => {
                await release();

                throw new Error('release failed');
            };

            return runner;
        });

        await expect(getSchemaSnapshot(optionsOf(databaseFile()))).rejects.toThrow('release failed');
        expect(destroy).toHaveBeenCalledTimes(1);
    });

    it('keeps the read error when the cleanup fails too', async () => {
        register('better-sqlite3', async () => {
            throw SchemaSnapshotError.notReadable('view', 'the read failed');
        });

        const create = DataSource.prototype.createQueryRunner;
        const { destroy } = DataSource.prototype;

        vi.spyOn(DataSource.prototype, 'createQueryRunner').mockImplementation(function createQueryRunner(this: DataSource, ...args) {
            const runner = create.apply(this, args);
            const release = runner.release.bind(runner);

            runner.release = async () => {
                await release();

                throw new Error('release failed');
            };

            return runner;
        });

        const destroyed = vi.spyOn(DataSource.prototype, 'destroy').mockImplementation(async function failingDestroy(this: DataSource) {
            await destroy.call(this);

            throw new Error('destroy failed');
        });

        await expect(getSchemaSnapshot(optionsOf(databaseFile()))).rejects.toThrow('the read failed');
        expect(destroyed).toHaveBeenCalledTimes(1);
    });

    it('is read-only', async () => {
        register('better-sqlite3');

        const database = databaseFile();

        await getSchemaSnapshot(optionsOf(database, {
            synchronize: true,
            migrationsRun: true,
            entities: [new EntitySchema({ name: 'gadget', columns: { id: { type: Number, primary: true } } })],
        }));

        const check = new DataSource(optionsOf(database));

        await check.initialize();

        const rows = await check.query('SELECT name FROM sqlite_master WHERE type = \'table\'');

        await check.destroy();

        expect(rows).toEqual([]);
    });
});
