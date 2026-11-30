import type { QueryRunner } from 'typeorm';
import { describe, expect, it } from 'vitest';
import { SchemaSnapshotError } from '../../../../../src';
import { readPostgresSnapshot } from '../../../../../src/database/schema/snapshot/postgres/module';
import { buildPostgresStatements } from '../../../../../src/database/schema/snapshot/postgres/statements';
import type { PostgresStatements } from '../../../../../src/database/schema/snapshot/postgres/types';
import { READERS } from '../../../../../src/database/schema/snapshot/readers';

type Rows = Partial<Record<keyof PostgresStatements, Record<string, unknown>[]>>;

const IDENTITY = 'AS integer INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1 NO CYCLE';
const SEQUENCE = 'AS bigint INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1 NO CYCLE';

/**
 * A query runner answering each catalogue statement with recorded rows, and refusing a
 * statement it does not know or one bound to another schema.
 */
function createQueryRunner(rows: Rows, version = 180001): QueryRunner {
    const statements = buildPostgresStatements('app');

    return {
        connection: { options: { type: 'postgres' } },
        async query(query: string, parameters: unknown[] = []) {
            const key = (Object.keys(statements) as (keyof PostgresStatements)[])
                .find((name) => statements[name].query === query);

            if (!key) {
                throw new Error(`unexpected statement: ${query}`);
            }

            expect(parameters).toEqual(statements[key].parameters);

            return key === 'version' ? [{ version }] : rows[key] ?? [];
        },
    } as unknown as QueryRunner;
}

function read(rows: Rows, version?: number) {
    return readPostgresSnapshot({
        queryRunner: createQueryRunner(rows, version),
        schema: 'app',
        excluded: new Set(['legacy']),
    });
}

describe('database/schema/snapshot/postgres', () => {
    it('is the postgres reader', () => {
        expect(READERS.postgres).toBe(readPostgresSnapshot);
    });

    it('binds the schema to every statement of the schema', () => {
        const statements = buildPostgresStatements('a"b');

        for (const [name, statement] of Object.entries(statements)) {
            expect(statement.query).not.toContain('a"b');
            expect(statement.parameters).toEqual(name === 'version' || name === 'extensions' ? [] : ['a"b']);
        }
    });

    it('snapshots an empty schema', async () => {
        expect(await read({})).toEqual([]);
    });

    it('normalizes catalogue rows into objects', async () => {
        const objects = await read({
            relations: [
                {
                    name: 'role', 
                    kind: 'r', 
                    persistence: 'p', 
                    options: null, 
                    partitionKey: null, 
                    parent: null, 
                    bound: null, 
                    inherits: null, 
                    view: null, 
                },
                {
                    name: 'log', 
                    kind: 'p', 
                    persistence: 'p', 
                    options: null, 
                    partitionKey: 'RANGE (at)', 
                    parent: null, 
                    bound: null, 
                    inherits: null, 
                    view: null, 
                },
                {
                    name: 'log_2026',
                    kind: 'r',
                    persistence: 'p',
                    options: null,
                    partitionKey: null,
                    parent: 'log',
                    bound: 'FOR VALUES FROM (\'2026-01-01\') TO (\'2027-01-01\')',
                    inherits: null,
                    view: null,
                },
                {
                    name: 'scratch', 
                    kind: 'r', 
                    persistence: 'u', 
                    options: 'fillfactor=70', 
                    partitionKey: null, 
                    parent: null, 
                    bound: null, 
                    inherits: 'role', 
                    view: null, 
                },
                {
                    name: 'names', 
                    kind: 'v', 
                    persistence: 'p', 
                    options: 'security_barrier=true', 
                    partitionKey: null, 
                    parent: null, 
                    bound: null, 
                    inherits: null, 
                    view: ' SELECT name\n   FROM role;', 
                },
                {
                    name: 'counts', 
                    kind: 'm', 
                    persistence: 'p', 
                    options: null, 
                    partitionKey: null, 
                    parent: null, 
                    bound: null, 
                    inherits: null, 
                    view: ' SELECT count(*) AS c\n   FROM "user";', 
                },
                {
                    name: 'legacy', 
                    kind: 'r', 
                    persistence: 'p', 
                    options: null, 
                    partitionKey: null, 
                    parent: null, 
                    bound: null, 
                    inherits: null, 
                    view: null, 
                },
            ],
            columns: [
                {
                    table: 'role', 
                    name: 'id', 
                    type: 'integer', 
                    notNull: true, 
                    expression: null, 
                    identity: 'a', 
                    generated: '', 
                    collation: null, 
                    sequence: IDENTITY, 
                },
                {
                    table: 'role', 
                    name: 'name', 
                    type: 'character varying(20)', 
                    notNull: true, 
                    expression: null, 
                    identity: '', 
                    generated: '', 
                    collation: 'pg_catalog."C"', 
                    sequence: null, 
                },
                {
                    table: 'user', 
                    name: 'id', 
                    type: 'integer', 
                    notNull: true, 
                    expression: 'nextval(\'user_id_seq\'::regclass)', 
                    identity: '', 
                    generated: '', 
                    collation: null, 
                    sequence: null, 
                },
                {
                    table: 'user', 
                    name: 'n', 
                    type: 'bigint', 
                    notNull: false, 
                    expression: null, 
                    identity: 'd', 
                    generated: '', 
                    collation: null, 
                    sequence: SEQUENCE, 
                },
                {
                    table: 'user', 
                    name: 'v', 
                    type: 'integer', 
                    notNull: false, 
                    expression: 'plus(id)', 
                    identity: '', 
                    generated: 's', 
                    collation: null, 
                    sequence: null, 
                },
                {
                    table: 'user', 
                    name: 'w', 
                    type: 'integer', 
                    notNull: false, 
                    expression: '(id + 1)', 
                    identity: '', 
                    generated: 'v', 
                    collation: null, 
                    sequence: null, 
                },
                {
                    table: 'legacy', 
                    name: 'id', 
                    type: 'integer', 
                    notNull: true, 
                    expression: null, 
                    identity: '', 
                    generated: '', 
                    collation: null, 
                    sequence: null, 
                },
            ],
            constraints: [
                {
                    table: 'role', 
                    name: 'role_pkey', 
                    definition: 'PRIMARY KEY (id)', 
                },
                {
                    table: 'user', 
                    name: 'user_role_id_fkey', 
                    definition: 'FOREIGN KEY (role_id) REFERENCES legacy(id) ON DELETE CASCADE', 
                },
                {
                    table: 'legacy', 
                    name: 'legacy_pkey', 
                    definition: 'PRIMARY KEY (id)', 
                },
            ],
            indexes: [
                {
                    table: 'user', 
                    name: 'user_s', 
                    definition: 'CREATE INDEX user_s ON app."user" USING btree (lower((s)::text)) WHERE (s = \'b\'::status)', 
                },
                {
                    table: 'legacy', 
                    name: 'legacy_n', 
                    definition: 'CREATE INDEX legacy_n ON app.legacy USING btree (n)', 
                },
            ],
            triggers: [
                {
                    table: 'user', 
                    name: 'user_touch', 
                    definition: 'CREATE TRIGGER user_touch BEFORE UPDATE ON "user" FOR EACH ROW EXECUTE FUNCTION touch()', 
                    enabled: 'O', 
                },
                {
                    table: 'user', 
                    name: 'user_audit', 
                    definition: 'CREATE TRIGGER user_audit AFTER INSERT ON "user" FOR EACH ROW EXECUTE FUNCTION touch()', 
                    enabled: 'D', 
                },
                {
                    table: 'legacy', 
                    name: 'legacy_bump', 
                    definition: 'CREATE TRIGGER legacy_bump BEFORE INSERT ON legacy FOR EACH ROW EXECUTE FUNCTION touch()', 
                    enabled: 'O', 
                },
            ],
            routines: [
                {
                    name: 'plus(x integer)',
                    definition: 'CREATE OR REPLACE FUNCTION app.plus(x integer)\n RETURNS integer\n LANGUAGE sql\n IMMUTABLE\nAS $function$ SELECT x + 1 $function$\n',
                },
            ],
            sequences: [
                {
                    name: 'counter', 
                    options: SEQUENCE.replace('INCREMENT BY 1', 'INCREMENT BY 5'), 
                    owner: null, 
                    ownerTable: null, 
                },
                {
                    name: 'user_id_seq', 
                    options: IDENTITY, 
                    owner: '"user".id', 
                    ownerTable: 'user', 
                },
                {
                    name: 'legacy_id_seq', 
                    options: IDENTITY, 
                    owner: 'legacy.id', 
                    ownerTable: 'legacy', 
                },
            ],
            types: [
                {
                    name: 'status', 
                    type: 'e', 
                    labels: '\'a\', \'b\'', 
                    base: null, 
                    notNull: false, 
                    default: null, 
                    checks: null, 
                    attributes: null, 
                    subtype: null, 
                },
                {
                    name: 'positive',
                    type: 'd',
                    labels: null,
                    base: 'integer',
                    notNull: true,
                    default: '1',
                    checks: 'CONSTRAINT positive_check CHECK ((VALUE > 0))',
                    attributes: null,
                    subtype: null,
                },
                {
                    name: 'pair', 
                    type: 'c', 
                    labels: null, 
                    base: null, 
                    notNull: false, 
                    default: null, 
                    checks: null, 
                    attributes: 'x integer, y text', 
                    subtype: null, 
                },
                {
                    name: 'span', 
                    type: 'r', 
                    labels: null, 
                    base: null, 
                    notNull: false, 
                    default: null, 
                    checks: null, 
                    attributes: null, 
                    subtype: 'integer', 
                },
            ],
            extensions: [{ name: 'citext' }],
            comments: [
                {
                    table: 'role', 
                    name: 'table', 
                    definition: 'roles', 
                },
                {
                    table: 'role', 
                    name: 'column.name', 
                    definition: 'the name', 
                },
                {
                    table: null, 
                    name: 'routine.plus(x integer)', 
                    definition: 'adds one', 
                },
                {
                    table: 'legacy', 
                    name: 'table', 
                    definition: 'old', 
                },
            ],
        });

        expect(objects).toEqual([
            {
                kind: 'table', 
                table: null, 
                name: 'role', 
                definition: '', 
            },
            {
                kind: 'table', 
                table: null, 
                name: 'log', 
                definition: 'PARTITION BY RANGE (at)', 
            },
            {
                kind: 'table', 
                table: null, 
                name: 'log_2026', 
                definition: 'PARTITION OF log FOR VALUES FROM (\'2026-01-01\') TO (\'2027-01-01\')', 
            },
            {
                kind: 'table', 
                table: null, 
                name: 'scratch', 
                definition: 'UNLOGGED WITH (fillfactor=70) INHERITS (role)', 
            },
            {
                kind: 'view', 
                table: null, 
                name: 'names', 
                definition: 'VIEW WITH (security_barrier=true) AS SELECT name\n   FROM role;', 
            },
            {
                kind: 'view', 
                table: null, 
                name: 'counts', 
                definition: 'MATERIALIZED VIEW AS SELECT count(*) AS c\n   FROM "user";', 
            },
            {
                kind: 'column', 
                table: 'role', 
                name: 'id', 
                definition: `integer NOT NULL GENERATED ALWAYS AS IDENTITY (${IDENTITY})`, 
            },
            {
                kind: 'column', 
                table: 'role', 
                name: 'name', 
                definition: 'character varying(20) NOT NULL COLLATE pg_catalog."C"', 
            },
            {
                kind: 'column', 
                table: 'user', 
                name: 'id', 
                definition: 'integer NOT NULL DEFAULT nextval(\'user_id_seq\'::regclass)', 
            },
            {
                kind: 'column', 
                table: 'user', 
                name: 'n', 
                definition: `bigint GENERATED BY DEFAULT AS IDENTITY (${SEQUENCE})`, 
            },
            {
                kind: 'column', 
                table: 'user', 
                name: 'v', 
                definition: 'integer GENERATED ALWAYS AS (plus(id)) STORED', 
            },
            {
                kind: 'column', 
                table: 'user', 
                name: 'w', 
                definition: 'integer GENERATED ALWAYS AS ((id + 1)) VIRTUAL', 
            },
            {
                kind: 'constraint', 
                table: 'role', 
                name: 'role_pkey', 
                definition: 'PRIMARY KEY (id)', 
            },
            // a foreign key to an excluded table stays with its own table
            {
                kind: 'constraint', 
                table: 'user', 
                name: 'user_role_id_fkey', 
                definition: 'FOREIGN KEY (role_id) REFERENCES legacy(id) ON DELETE CASCADE', 
            },
            {
                kind: 'index', 
                table: 'user', 
                name: 'user_s', 
                definition: 'CREATE INDEX user_s ON app."user" USING btree (lower((s)::text)) WHERE (s = \'b\'::status)', 
            },
            {
                kind: 'trigger', 
                table: 'user', 
                name: 'user_touch', 
                definition: 'CREATE TRIGGER user_touch BEFORE UPDATE ON "user" FOR EACH ROW EXECUTE FUNCTION touch()', 
            },
            {
                kind: 'trigger', 
                table: 'user', 
                name: 'user_audit', 
                definition: 'CREATE TRIGGER user_audit AFTER INSERT ON "user" FOR EACH ROW EXECUTE FUNCTION touch() DISABLE', 
            },
            {
                kind: 'routine',
                table: null,
                name: 'plus(x integer)',
                definition: 'CREATE OR REPLACE FUNCTION app.plus(x integer)\n RETURNS integer\n LANGUAGE sql\n IMMUTABLE\nAS $function$ SELECT x + 1 $function$\n',
            },
            {
                kind: 'sequence', 
                table: null, 
                name: 'counter', 
                definition: SEQUENCE.replace('INCREMENT BY 1', 'INCREMENT BY 5'), 
            },
            {
                kind: 'sequence', 
                table: null, 
                name: 'user_id_seq', 
                definition: `${IDENTITY} OWNED BY "user".id`, 
            },
            {
                kind: 'type', 
                table: null, 
                name: 'status', 
                definition: 'ENUM (\'a\', \'b\')', 
            },
            {
                kind: 'type', 
                table: null, 
                name: 'positive', 
                definition: 'DOMAIN integer DEFAULT 1 NOT NULL CONSTRAINT positive_check CHECK ((VALUE > 0))', 
            },
            {
                kind: 'type', 
                table: null, 
                name: 'pair', 
                definition: 'COMPOSITE (x integer, y text)', 
            },
            {
                kind: 'type', 
                table: null, 
                name: 'span', 
                definition: 'RANGE (SUBTYPE = integer)', 
            },
            {
                kind: 'extension', 
                table: null, 
                name: 'citext', 
                definition: '', 
            },
            {
                kind: 'comment', 
                table: 'role', 
                name: 'table', 
                definition: 'roles', 
            },
            {
                kind: 'comment', 
                table: 'role', 
                name: 'column.name', 
                definition: 'the name', 
            },
            {
                kind: 'comment', 
                table: null, 
                name: 'routine.plus(x integer)', 
                definition: 'adds one', 
            },
        ]);
    });

    it('refuses a server older than postgres 12', async () => {
        await expect(read({}, 110000)).rejects.toThrow(SchemaSnapshotError);
        await expect(read({}, 110000)).rejects.toThrow(/postgres 12/);
    });

    it('refuses a generated column kind it does not know', async () => {
        await expect(read({
            columns: [{
                table: 't', 
                name: 'a', 
                type: 'integer', 
                notNull: false, 
                expression: '1', 
                identity: '', 
                generated: 'x', 
                collation: null, 
                sequence: null, 
            }], 
        })).rejects.toThrow(SchemaSnapshotError);
    });
});
