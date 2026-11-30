import type { QueryRunner } from 'typeorm';
import { describe, expect, it } from 'vitest';
import { SchemaSnapshotError } from '../../../../../src';
import { readCockroachSnapshot } from '../../../../../src/database/schema/snapshot/cockroachdb/module';
import {
    buildCockroachStatements,
    buildCockroachTriggerStatements,
    quoteCockroachIdentifier,
} from '../../../../../src/database/schema/snapshot/cockroachdb/statements';
import type { CockroachStatements } from '../../../../../src/database/schema/snapshot/cockroachdb/types';
import { READERS } from '../../../../../src/database/schema/snapshot/readers';

type Row = Record<string, unknown>;

type Recorded = Partial<Record<keyof CockroachStatements, Row[]>> & {
    /**
     * The triggers of a table, each named as `SHOW TRIGGERS` prints it (quoted when it needs to be).
     */
    triggers?: Record<string, {
        name: string,
        enabled: boolean,
        statement: string
    }[]>,
    version?: boolean,
    /**
     * `SHOW TRIGGERS` fails for lack of a privilege on the table.
     */
    denied?: boolean,
    /**
     * The routines statement fails with this code (`42P01`: a cluster before procedure statements).
     */
    routinesError?: string,
};

/**
 * A query runner answering each catalogue statement with recorded rows (as cockroachdb v24.3
 * returned them), and refusing a statement it does not know or one bound to another schema.
 */
function createQueryRunner(recorded: Recorded, log: string[] = []): QueryRunner {
    const statements = buildCockroachStatements('app');

    return {
        connection: { options: { type: 'cockroachdb' } },
        async query(query: string, parameters: unknown[] = []) {
            log.push(query);

            const key = (Object.keys(statements) as (keyof CockroachStatements)[])
                .find((name) => statements[name].query === query);

            if (key) {
                expect(parameters).toEqual(statements[key].parameters);

                if (key === 'session') {
                    return [{
                        database: 'defaultdb',
                        triggers: recorded.version ?? true,
                        version: 'v24.3.8',
                    }];
                }

                if (key === 'routines' && recorded.routinesError) {
                    throw Object.assign(new Error('relation "crdb_internal.create_procedure_statements" does not exist'), { code: recorded.routinesError });
                }

                return recorded[key] ?? [];
            }

            for (const [table, triggers] of Object.entries(recorded.triggers ?? {})) {
                const trigger = buildCockroachTriggerStatements('app', table);

                if (query === trigger.list) {
                    if (recorded.denied) {
                        throw Object.assign(new Error('user plain has no privileges on relation t'), { code: '42501' });
                    }

                    return triggers.map(({ name, enabled }) => ({ name, enabled }));
                }

                // the server finds a trigger by an unquoted name only
                const found = triggers.find(({ name }) => /^[a-z_]\w*$/.test(name) && query === trigger.show(name));

                if (found) {
                    return [{ create_statement: found.statement }];
                }
            }

            if (query.startsWith('SELECT trigger_name')) {
                return [];
            }

            throw new Error(`unexpected statement: ${query}`);
        },
    } as unknown as QueryRunner;
}

function object(kind: string, table: string | null, name: string, definition: string) {
    return {
        kind,
        table,
        name,
        definition,
    };
}

function read(recorded: Recorded, log?: string[]) {
    return readCockroachSnapshot({
        queryRunner: createQueryRunner(recorded, log),
        schema: 'app',
        excluded: new Set(['legacy']),
    });
}

const USER = [
    'CREATE TABLE app."user" (',
    '\tid INT8 NOT NULL DEFAULT unique_rowid(),',
    '\trole_id INT8 NULL,',
    '\ts app.status NULL DEFAULT \'a\':::app.status,',
    '\tv INT8 NULL AS (id + 1:::INT8) STORED,',
    '\thid INT8 NOT VISIBLE NULL,',
    '\tup INT8 NULL ON UPDATE 1:::INT8,',
    '\tn INT8 NULL DEFAULT nextval(\'app.counter\'::REGCLASS),',
    '\tcrdb_internal_n_shard_16 INT8 NOT VISIBLE NOT NULL AS (mod(fnv32(md5(crdb_internal.datums_to_bytes(n))), 16:::INT8)) VIRTUAL,',
    '\tindex INT8 NULL,',
    '\t"Odd ""x"" y" STRING NULL,',
    '\tCONSTRAINT user_pkey PRIMARY KEY (id ASC),',
    '\tCONSTRAINT user_role_id_fkey FOREIGN KEY (role_id) REFERENCES app.legacy(id) ON DELETE CASCADE,',
    '\tINDEX user_s (role_id ASC) STORING (s) WHERE s = \'b\':::app.status,',
    '\tINDEX hs (n ASC) USING HASH WITH (bucket_count=16),',
    '\tUNIQUE INDEX user_up_key (up ASC) NOT VISIBLE,',
    '\tFAMILY f1 (id, role_id),',
    '\tFAMILY f2 (s, v, hid, up, n, index, "Odd ""x"" y"),',
    '\tCONSTRAINT check_id CHECK (id > 0:::INT8) NOT VALID',
    ');',
    'COMMENT ON INDEX app."user"@user_s IS \'idx; not a statement\'',
].join('\n');

const USER_COLUMNS = ['id', 'role_id', 's', 'v', 'hid', 'up', 'n', 'crdb_internal_n_shard_16', 'index', 'Odd "x" y'];

const LOG = [
    'CREATE TABLE app.log (',
    '\ta INT8 NULL,',
    '\trowid INT8 NOT VISIBLE NOT NULL DEFAULT unique_rowid(),',
    '\trowid_1 INT8 NOT VISIBLE NOT NULL DEFAULT unique_rowid(),',
    '\tCONSTRAINT log_pkey PRIMARY KEY (rowid_1 ASC)',
    ') WITH (ttl = \'on\', ttl_expire_after = \'3 days\':::INTERVAL)',
].join('\n');

const FUNCTION = 'CREATE FUNCTION app.plus(x INT8)\n\tRETURNS INT8\n\tLANGUAGE SQL\n\tAS $$\n\tSELECT x + count(*) FROM defaultdb.app.log;\n$$';

function columns(table: string, names: string[]): Row[] {
    return names.map((name) => ({ table, name }));
}

describe('database/schema/snapshot/cockroachdb', () => {
    it('is the cockroachdb reader', () => {
        expect(READERS.cockroachdb).toBe(readCockroachSnapshot);
    });

    it('binds the schema to every statement of the schema', () => {
        const statements = buildCockroachStatements('a"b');

        for (const [name, statement] of Object.entries(statements)) {
            expect(statement.query).not.toContain('a"b');
            expect(statement.parameters).toEqual(name === 'session' || name === 'unread' ? [] : ['a"b']);
        }
    });

    it('quotes the names of a trigger statement', () => {
        expect(quoteCockroachIdentifier('a"b')).toBe('"a""b"');
        expect(buildCockroachTriggerStatements('app', 'My "T"').list).toBe('SELECT trigger_name AS "name", enabled AS "enabled" FROM [SHOW TRIGGERS FROM "app"."My ""T"""]');
        expect(buildCockroachTriggerStatements('app', 't').show('t"r')).toBe('SHOW CREATE TRIGGER "t""r" ON "app"."t"');
    });

    it('snapshots an empty schema', async () => {
        expect(await read({})).toEqual([]);
    });

    it('normalizes catalogue rows into objects', async () => {
        const objects = await read({
            relations: [
                {
                    type: 'table',
                    name: 'user',
                    statement: USER,
                },
                {
                    type: 'table',
                    name: 'log',
                    statement: LOG,
                },
                {
                    type: 'table',
                    name: 'legacy',
                    statement: 'CREATE TABLE app.legacy (\n\tid INT8 NOT NULL,\n\tCONSTRAINT legacy_pkey PRIMARY KEY (id ASC)\n)',
                },
                {
                    type: 'view',
                    name: 'names',
                    statement: 'CREATE VIEW app.names (\n\tname\n) AS SELECT name FROM defaultdb.app."role"',
                },
                {
                    type: 'sequence',
                    name: 'counter',
                    statement: 'CREATE SEQUENCE app.counter MINVALUE 1 MAXVALUE 9223372036854775807 INCREMENT 5 START 1',
                },
                {
                    type: 'sequence',
                    name: 'log_seq',
                    statement: 'CREATE SEQUENCE app.log_seq MINVALUE 1 MAXVALUE 9223372036854775807 INCREMENT 1 START 1',
                },
                {
                    type: 'sequence',
                    name: 'legacy_seq',
                    statement: 'CREATE SEQUENCE app.legacy_seq MINVALUE 1 MAXVALUE 9223372036854775807 INCREMENT 1 START 1',
                },
            ],
            columns: [
                ...columns('user', USER_COLUMNS),
                ...columns('log', ['a', 'rowid', 'rowid_1']),
                ...columns('legacy', ['id']),
                ...columns('names', ['name']),
            ],
            owners: [
                {
                    name: 'log_seq',
                    table: 'log',
                    owner: 'app.log.a',
                },
                {
                    name: 'legacy_seq',
                    table: 'legacy',
                    owner: 'app.legacy.id',
                },
            ],
            types: [{ name: 'status', statement: 'CREATE TYPE app.status AS ENUM (\'a\', \'b\')' }],
            routines: [
                { name: 'plus', statement: FUNCTION },
                { name: 'pr', statement: 'CREATE PROCEDURE app.pr(x INT8, y STRING)\n\tLANGUAGE SQL\n\tAS $$\n\tSELECT 1;\n$$' },
            ],
            comments: [
                {
                    table: 'user',
                    name: 'index.user_s',
                    definition: 'idx; not a statement',
                },
                {
                    table: 'legacy',
                    name: 'table',
                    definition: 'old',
                },
                {
                    table: null,
                    name: 'type.status',
                    definition: 'states',
                },
            ],
            triggers: {
                user: [
                    {
                        name: 'tr',
                        enabled: true,
                        statement: 'CREATE TRIGGER tr BEFORE INSERT ON defaultdb.app."user" FOR EACH ROW EXECUTE FUNCTION defaultdb.app.tf()',
                    },
                    {
                        name: 'off',
                        enabled: false,
                        statement: 'CREATE TRIGGER off AFTER INSERT ON defaultdb.app."user" FOR EACH ROW EXECUTE FUNCTION defaultdb.app.tf()',
                    },
                ],
                legacy: [{
                    name: 'gone',
                    enabled: true,
                    statement: 'CREATE TRIGGER gone BEFORE INSERT ON defaultdb.app.legacy FOR EACH ROW EXECUTE FUNCTION defaultdb.app.tf()',
                }],
            },
        });

        expect(objects).toEqual([
            object('table', null, 'user', 'FAMILY f1 (id, role_id), FAMILY f2 (s, v, hid, up, n, index, "Odd ""x"" y")'),
            object('column', 'user', 'id', 'INT8 NOT NULL DEFAULT unique_rowid()'),
            object('column', 'user', 'role_id', 'INT8 NULL'),
            object('column', 'user', 's', 'app.status NULL DEFAULT \'a\':::app.status'),
            object('column', 'user', 'v', 'INT8 NULL AS (id + 1:::INT8) STORED'),
            object('column', 'user', 'hid', 'INT8 NOT VISIBLE NULL'),
            object('column', 'user', 'up', 'INT8 NULL ON UPDATE 1:::INT8'),
            // the own schema in a sequence name is stripped by the frame, inside the literal by the reader
            object('column', 'user', 'n', 'INT8 NULL DEFAULT nextval(\'counter\'::REGCLASS)'),
            object('column', 'user', 'crdb_internal_n_shard_16', 'INT8 NOT VISIBLE NOT NULL AS (mod(fnv32(md5(crdb_internal.datums_to_bytes(n))), 16:::INT8)) VIRTUAL'),
            object('column', 'user', 'index', 'INT8 NULL'),
            object('column', 'user', 'Odd "x" y', 'STRING NULL'),
            object('constraint', 'user', 'user_pkey', 'CONSTRAINT user_pkey PRIMARY KEY (id ASC)'),
            // a foreign key to an excluded table stays with its own table
            object('constraint', 'user', 'user_role_id_fkey', 'CONSTRAINT user_role_id_fkey FOREIGN KEY (role_id) REFERENCES app.legacy(id) ON DELETE CASCADE'),
            object('index', 'user', 'user_s', 'INDEX user_s (role_id ASC) STORING (s) WHERE s = \'b\':::app.status'),
            object('index', 'user', 'hs', 'INDEX hs (n ASC) USING HASH WITH (bucket_count=16)'),
            object('index', 'user', 'user_up_key', 'UNIQUE INDEX user_up_key (up ASC) NOT VISIBLE'),
            object('constraint', 'user', 'check_id', 'CONSTRAINT check_id CHECK (id > 0:::INT8) NOT VALID'),
            // the implicit primary key column and its primary key are left out, whatever its name
            object('table', null, 'log', 'WITH (ttl = \'on\', ttl_expire_after = \'3 days\':::INTERVAL), IMPLICIT KEY rowid_1'),
            object('column', 'log', 'a', 'INT8 NULL'),
            object('column', 'log', 'rowid', 'INT8 NOT VISIBLE NOT NULL DEFAULT unique_rowid()'),
            object('view', null, 'names', 'CREATE VIEW app.names (\n\tname\n) AS SELECT name FROM app."role"'),
            object('sequence', null, 'counter', 'CREATE SEQUENCE app.counter MINVALUE 1 MAXVALUE 9223372036854775807 INCREMENT 5 START 1'),
            object('sequence', null, 'log_seq', 'CREATE SEQUENCE app.log_seq MINVALUE 1 MAXVALUE 9223372036854775807 INCREMENT 1 START 1 OWNED BY app.log.a'),
            object('type', null, 'status', 'CREATE TYPE app.status AS ENUM (\'a\', \'b\')'),
            // inside a body the reader strips the own database and schema itself
            object('routine', null, 'plus(x INT8)', 'CREATE FUNCTION app.plus(x INT8)\n\tRETURNS INT8\n\tLANGUAGE SQL\n\tAS $$\n\tSELECT x + count(*) FROM log;\n$$'),
            object('routine', null, 'pr(x INT8, y STRING)', 'CREATE PROCEDURE app.pr(x INT8, y STRING)\n\tLANGUAGE SQL\n\tAS $$\n\tSELECT 1;\n$$'),
            object('comment', 'user', 'index.user_s', 'idx; not a statement'),
            object('comment', null, 'type.status', 'states'),
            object('trigger', 'user', 'tr', 'CREATE TRIGGER tr BEFORE INSERT ON app."user" FOR EACH ROW EXECUTE FUNCTION app.tf()'),
            object('trigger', 'user', 'off', 'CREATE TRIGGER off AFTER INSERT ON app."user" FOR EACH ROW EXECUTE FUNCTION app.tf() DISABLE'),
        ]);
    });

    it('keeps a hidden unique_rowid() column which is not the sole primary key column', async () => {
        const statement = 'CREATE TABLE app.t (\n\ta INT8 NOT NULL,\n\trowid INT8 NOT VISIBLE NOT NULL DEFAULT unique_rowid(),\n' +
            '\tCONSTRAINT t_pkey PRIMARY KEY (a ASC, rowid ASC)\n)';
        const objects = await read({
            relations: [{
                type: 'table',
                name: 't',
                statement,
            }],
            columns: columns('t', ['a', 'rowid']),
        });

        expect(objects).toContainEqual(object('column', 't', 'rowid', 'INT8 NOT VISIBLE NOT NULL DEFAULT unique_rowid()'));
        expect(objects).toContainEqual(object('constraint', 't', 't_pkey', 'CONSTRAINT t_pkey PRIMARY KEY (a ASC, rowid ASC)'));
    });

    it('refuses a table whose columns it can not tell apart', async () => {
        const reading = read({
            relations: [{
                type: 'table',
                name: 't',
                statement: 'CREATE TABLE app.t (\n\ta INT8 NULL\n)',
            }],
            columns: columns('t', ['a', 'b']),
        });

        await expect(reading).rejects.toThrow(SchemaSnapshotError);
        await expect(reading).rejects.toThrow(/columns of t/);
    });

    it('refuses a table element it does not know', async () => {
        const reading = read({
            relations: [{
                type: 'table',
                name: 't',
                statement: 'CREATE TABLE app.t (\n\ta INT8 NULL,\n\tVECTOR THING x (a)\n)',
            }],
            columns: columns('t', ['a']),
        });

        await expect(reading).rejects.toThrow(SchemaSnapshotError);
    });

    it('refuses a statement appended to a definition which is not a comment', async () => {
        const reading = read({
            relations: [{
                type: 'table',
                name: 't',
                statement: 'CREATE TABLE app.t (\n\ta INT8 NULL\n);\nCREATE POLICY p ON app.t USING (true)',
            }],
            columns: columns('t', ['a']),
        });

        await expect(reading).rejects.toThrow(SchemaSnapshotError);
        await expect(reading).rejects.toThrow(/CREATE POLICY/);
    });

    it('refuses a descriptor of a kind it does not read', async () => {
        await expect(read({
            relations: [{
                type: 'policy',
                name: 'p',
                statement: 'CREATE POLICY p ON app.t',
            }],
        })).rejects.toThrow(SchemaSnapshotError);
    });

    it('refuses a schema holding an object of a kind it does not read', async () => {
        const reading = read({ unread: [{ kind: 'comment', name: 'pg_proc 100132' }] });

        await expect(reading).rejects.toThrow(SchemaSnapshotError);
        await expect(reading).rejects.toThrow('comment pg_proc 100132');
    });

    it('refuses a trigger whose name the server can not show', async () => {
        for (const name of ['"Upper"', '"a b"', '"q""x"']) {
            const reading = read({
                relations: [{
                    type: 'table',
                    name: 't',
                    statement: 'CREATE TABLE app.t (\n\ta INT8 NULL\n)',
                }],
                columns: columns('t', ['a']),
                triggers: {
                    t: [{
                        name,
                        enabled: true,
                        statement: '',
                    }],
                },
            });

            await expect(reading).rejects.toThrow(SchemaSnapshotError);
            await expect(reading).rejects.toThrow(`cockroachdb v24.3.8 can not show the trigger ${name} on t`);
        }
    });

    it('refuses a cluster before procedure statements, but no other error', async () => {
        const older = read({ routinesError: '42P01' });

        await expect(older).rejects.toThrow(SchemaSnapshotError);
        await expect(older).rejects.toThrow('cockroachdb v24.3.8 lacks a catalogue table');
        await expect(read({ routinesError: '57014' })).rejects.not.toThrow(SchemaSnapshotError);
    });

    it('refuses triggers it has no privilege to read', async () => {
        const reading = read({
            relations: [{
                type: 'table',
                name: 't',
                statement: 'CREATE TABLE app.t (\n\ta INT8 NULL\n)',
            }],
            columns: columns('t', ['a']),
            triggers: { t: [] },
            denied: true,
        });

        await expect(reading).rejects.toThrow(SchemaSnapshotError);
        await expect(reading).rejects.toThrow(/privilege/);
    });

    it('adds the name of a renamed implicit key column to the table', async () => {
        const statement = 'CREATE TABLE app.t (\n\ta INT8 NULL,\n\tx INT8 NOT VISIBLE NOT NULL DEFAULT unique_rowid(),\n' +
            '\tCONSTRAINT t_pkey PRIMARY KEY (x ASC)\n)';
        const objects = await read({
            relations: [{
                type: 'table',
                name: 't',
                statement,
            }],
            columns: columns('t', ['a', 'x']),
        });

        expect(objects).toEqual([
            object('table', null, 't', 'IMPLICIT KEY x'),
            object('column', 't', 'a', 'INT8 NULL'),
        ]);
    });

    it('reads no triggers from a server without them', async () => {
        const log: string[] = [];

        await read({
            version: false,
            relations: [{
                type: 'table',
                name: 't',
                statement: 'CREATE TABLE app.t (\n\ta INT8 NULL\n)',
            }],
            columns: columns('t', ['a']),
        }, log);

        expect(log.some((query) => query.includes('TRIGGER'))).toBe(false);
    });
});
