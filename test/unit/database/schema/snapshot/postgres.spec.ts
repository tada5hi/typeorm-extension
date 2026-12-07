import type { QueryRunner } from 'typeorm';
import { describe, expect, it } from 'vitest';
import { SchemaSnapshotError } from '../../../../../src';
import { readPostgresSnapshot } from '../../../../../src/database/schema/snapshot/postgres/module';
import { POSTGRES_VERSION_STATEMENT, buildPostgresStatements } from '../../../../../src/database/schema/snapshot/postgres/statements';
import { READERS } from '../../../../../src/database/schema/snapshot/readers';

type PostgresStatements = ReturnType<typeof buildPostgresStatements>;

type Rows = Partial<Record<keyof PostgresStatements, Record<string, unknown>[]>>;

const IDENTITY = 'AS integer INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1 NO CYCLE';
const SEQUENCE = 'AS bigint INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1 NO CYCLE';

/**
 * A query runner answering each catalogue statement with recorded rows, and refusing a
 * statement it does not know or one bound to another schema.
 */
function createQueryRunner(rows: Rows, version = 180001): QueryRunner {
    const statements = buildPostgresStatements('app', version);

    return {
        connection: { options: { type: 'postgres' } },
        async query(query: string, parameters: unknown[] = []) {
            if (query === POSTGRES_VERSION_STATEMENT.query) {
                return [{ version }];
            }

            const key = (Object.keys(statements) as (keyof PostgresStatements)[])
                .find((name) => statements[name].query === query);

            if (!key) {
                throw new Error(`unexpected statement: ${query}`);
            }

            expect(parameters).toEqual(statements[key].parameters);

            return rows[key] ?? [];
        },
    } as unknown as QueryRunner;
}

type Row = Record<string, unknown>;

function relation(row: Row): Row {
    return {
        kind: 'r',
        persistence: 'p',
        accessMethod: null,
        ofType: null,
        options: null,
        partitionKey: null,
        parent: null,
        bound: null,
        inherits: null,
        rowSecurity: false,
        forceRowSecurity: false,
        replicaIdentity: 'd',
        replicaIndex: null,
        clusterOn: null,
        populated: true,
        view: null,
        ancestors: [],
        ...row,
    };
}

function column(table: string, name: string, type: string, row: Row = {}): Row {
    return {
        table,
        name,
        type,
        notNull: false,
        notNullOptions: null,
        expression: null,
        identity: '',
        generated: '',
        collation: null,
        local: true,
        sequence: null,
        ...row,
    };
}

function type(name: string, row: Row): Row {
    return {
        name,
        labels: null,
        base: null,
        collation: null,
        notNull: false,
        default: null,
        checks: null,
        attributes: null,
        range: null,
        ...row,
    };
}

/**
 * A row of a statement which reads `{ table, name, definition }` (and a state) as is.
 */
function named(table: string | null, name: string, definition: string, state?: string): Row {
    return {
        table,
        name,
        definition,
        ...(state ? { state } : {}),
    };
}

function object(kind: string, table: string | null, name: string, definition: string) {
    return {
        kind,
        table,
        name,
        definition,
    };
}

function read(rows: Rows, version?: number) {
    return readPostgresSnapshot({
        queryRunner: createQueryRunner(rows, version),
        schema: 'app',
        isExcluded: (table) => table === 'legacy',
    });
}

describe('database/schema/snapshot/postgres', () => {
    it('is the postgres reader', () => {
        expect(READERS.postgres).toBe(readPostgresSnapshot);
    });

    it('binds the schema to every statement of the schema', () => {
        const statements = buildPostgresStatements('a"b', 180001);

        for (const [name, statement] of Object.entries(statements)) {
            expect(statement.query).not.toContain('a"b');
            expect(statement.parameters).toEqual(name === 'extensions' ? [] : ['a"b']);
        }

        expect(POSTGRES_VERSION_STATEMENT.parameters).toEqual([]);
    });

    it('snapshots an empty schema', async () => {
        expect(await read({})).toEqual([]);
    });

    it('normalizes catalogue rows into objects', async () => {
        const plus = 'CREATE OR REPLACE FUNCTION app.plus(x integer)\n RETURNS integer\n LANGUAGE sql\n IMMUTABLE\nAS $function$ SELECT x + 1 $function$\n';
        const objects = await read({
            relations: [
                relation({
                    name: 'role',
                    rowSecurity: true,
                    forceRowSecurity: true,
                }),
                relation({
                    name: 'log',
                    kind: 'p',
                    partitionKey: 'RANGE (at)',
                    replicaIdentity: 'f',
                }),
                relation({
                    name: 'log_2026',
                    parent: 'log',
                    bound: 'FOR VALUES FROM (\'2026-01-01\') TO (\'2027-01-01\')',
                    ancestors: ['log'],
                }),
                relation({
                    name: 'scratch',
                    persistence: 'u',
                    accessMethod: 'heap2',
                    options: 'fillfactor=70',
                    inherits: 'role',
                    replicaIdentity: 'i',
                    replicaIndex: 'scratch_key',
                    clusterOn: 'scratch_key',
                }),
                relation({
                    name: 'typed',
                    ofType: 'pair',
                    replicaIdentity: 'n',
                }),
                relation({
                    name: 'names',
                    kind: 'v',
                    options: 'security_barrier=true',
                    view: ' SELECT name\n   FROM role;',
                }),
                relation({
                    name: 'counts',
                    kind: 'm',
                    populated: false,
                    clusterOn: 'counts_c',
                    view: ' SELECT count(*) AS c\n   FROM "user";',
                }),
                relation({ name: 'legacy' }),
                // a partition of an excluded table goes with it, at any depth
                relation({
                    name: 'legacy_2026',
                    parent: 'legacy',
                    ancestors: ['legacy'],
                }),
                relation({
                    name: 'legacy_2026_h1',
                    parent: 'legacy_2026',
                    ancestors: ['legacy_2026', 'legacy'],
                }),
            ],
            columns: [
                column('role', 'id', 'integer', {
                    notNull: true,
                    identity: 'a',
                    sequence: IDENTITY,
                }),
                column('role', 'name', 'character varying(20)', { notNull: true, collation: 'pg_catalog."C"' }),
                column('user', 'id', 'integer', {
                    notNull: true,
                    notNullOptions: 'NOT VALID NO INHERIT',
                    expression: 'nextval(\'user_id_seq\'::regclass)',
                }),
                column('user', 'n', 'bigint', { identity: 'd', sequence: SEQUENCE }),
                column('user', 'v', 'integer', { expression: 'plus(id)', generated: 's' }),
                column('user', 'w', 'integer', { expression: '(id + 1)', generated: 'v' }),
                column('log_2026', 'at', 'date', { notNull: true, local: false }),
                column('legacy', 'id', 'integer'),
                column('legacy_2026_h1', 'id', 'integer', { local: false }),
            ],
            constraints: [
                named('role', 'role_pkey', 'PRIMARY KEY (id)'),
                named('user', 'user_role_id_fkey', 'FOREIGN KEY (role_id) REFERENCES legacy(id) ON DELETE CASCADE'),
                named('legacy', 'legacy_pkey', 'PRIMARY KEY (id)'),
                named('legacy_2026', 'legacy_2026_pkey', 'PRIMARY KEY (id)'),
            ],
            indexes: [
                named('user', 'user_s', 'CREATE INDEX user_s ON app."user" USING btree (lower((s)::text)) WHERE (s = \'b\'::status)'),
                named('legacy', 'legacy_n', 'CREATE INDEX legacy_n ON app.legacy USING btree (n)'),
            ],
            triggers: [
                named('user', 'user_touch', 'CREATE TRIGGER user_touch BEFORE UPDATE ON "user" FOR EACH ROW EXECUTE FUNCTION touch()', 'O'),
                named('user', 'user_audit', 'CREATE TRIGGER user_audit AFTER INSERT ON "user" FOR EACH ROW EXECUTE FUNCTION touch()', 'D'),
                named('legacy', 'legacy_bump', 'CREATE TRIGGER legacy_bump BEFORE INSERT ON legacy FOR EACH ROW EXECUTE FUNCTION touch()', 'O'),
            ],
            rules: [
                named('role', 'role_insert', 'CREATE RULE role_insert AS\n    ON INSERT TO role DO INSTEAD NOTHING;', 'A'),
                named('legacy', 'legacy_insert', 'CREATE RULE legacy_insert AS\n    ON INSERT TO legacy DO INSTEAD NOTHING;', 'O'),
            ],
            policies: [
                named('role', 'role_read', 'AS PERMISSIVE FOR SELECT TO PUBLIC USING ((id > 0))'),
                named('legacy', 'legacy_read', 'AS PERMISSIVE FOR ALL TO PUBLIC USING (true)'),
            ],
            routines: [named(null, 'plus(x integer)', plus)],
            sequences: [
                {
                    name: 'counter',
                    definition: `UNLOGGED ${SEQUENCE}`,
                    owner: null,
                },
                {
                    name: 'user_id_seq',
                    definition: `${IDENTITY} OWNED BY "user".id`,
                    owner: 'user',
                },
                {
                    name: 'legacy_id_seq',
                    definition: `${IDENTITY} OWNED BY legacy.id`,
                    owner: 'legacy',
                },
            ],
            types: [
                type('status', { type: 'e', labels: '\'a\', \'b\'' }),
                type('positive', {
                    type: 'd',
                    base: 'text',
                    collation: 'pg_catalog."C"',
                    notNull: true,
                    default: '\'x\'::text',
                    checks: 'CONSTRAINT positive_check CHECK ((VALUE <> \'\'::text))',
                }),
                type('pair', { type: 'c', attributes: 'x integer, y text COLLATE pg_catalog."C"' }),
                type('span', { type: 'r', range: 'SUBTYPE = integer, SUBTYPE_OPCLASS = pg_catalog.int4_ops' }),
            ],
            collations: [named(null, 'nocase', '{"collprovider": "i", "collisdeterministic": false}')],
            extensions: [named(null, 'citext', '')],
            comments: [
                named('role', 'table', 'roles'),
                named('role', 'column.name', 'the name'),
                named(null, 'routine.plus(x integer)', 'adds one'),
                named('legacy', 'table', 'old'),
                // a serial sequence's comment belongs to its owner
                named('legacy', 'sequence.legacy_id_seq', 'ids'),
                named('legacy_2026', 'table', 'this year'),
            ],
        });

        expect(objects).toEqual([
            object('table', null, 'role', 'ROW LEVEL SECURITY FORCE ROW LEVEL SECURITY'),
            object('table', null, 'log', 'PARTITION BY RANGE (at) REPLICA IDENTITY FULL'),
            object('table', null, 'log_2026', 'PARTITION OF log FOR VALUES FROM (\'2026-01-01\') TO (\'2027-01-01\')'),
            object('table', null, 'scratch', 'UNLOGGED INHERITS (role) USING heap2 WITH (fillfactor=70) REPLICA IDENTITY USING INDEX scratch_key CLUSTER ON scratch_key'),
            object('table', null, 'typed', 'OF pair REPLICA IDENTITY NOTHING'),
            object('view', null, 'names', 'VIEW WITH (security_barrier=true) AS SELECT name\n   FROM role;'),
            object('view', null, 'counts', 'MATERIALIZED VIEW AS SELECT count(*) AS c\n   FROM "user"; WITH NO DATA CLUSTER ON counts_c'),
            object('column', 'role', 'id', `integer NOT NULL GENERATED ALWAYS AS IDENTITY (${IDENTITY})`),
            object('column', 'role', 'name', 'character varying(20) NOT NULL COLLATE pg_catalog."C"'),
            object('column', 'user', 'id', 'integer NOT NULL NOT VALID NO INHERIT DEFAULT nextval(\'user_id_seq\'::regclass)'),
            object('column', 'user', 'n', `bigint GENERATED BY DEFAULT AS IDENTITY (${SEQUENCE})`),
            object('column', 'user', 'v', 'integer GENERATED ALWAYS AS (plus(id)) STORED'),
            object('column', 'user', 'w', 'integer GENERATED ALWAYS AS ((id + 1)) VIRTUAL'),
            object('column', 'log_2026', 'at', 'date NOT NULL INHERITED'),
            object('constraint', 'role', 'role_pkey', 'PRIMARY KEY (id)'),
            // a foreign key to an excluded table stays with its own table
            object('constraint', 'user', 'user_role_id_fkey', 'FOREIGN KEY (role_id) REFERENCES legacy(id) ON DELETE CASCADE'),
            object('index', 'user', 'user_s', 'CREATE INDEX user_s ON app."user" USING btree (lower((s)::text)) WHERE (s = \'b\'::status)'),
            object('trigger', 'user', 'user_touch', 'CREATE TRIGGER user_touch BEFORE UPDATE ON "user" FOR EACH ROW EXECUTE FUNCTION touch()'),
            object('trigger', 'user', 'user_audit', 'CREATE TRIGGER user_audit AFTER INSERT ON "user" FOR EACH ROW EXECUTE FUNCTION touch() DISABLE'),
            object('rule', 'role', 'role_insert', 'CREATE RULE role_insert AS\n    ON INSERT TO role DO INSTEAD NOTHING; ENABLE ALWAYS'),
            object('policy', 'role', 'role_read', 'AS PERMISSIVE FOR SELECT TO PUBLIC USING ((id > 0))'),
            object('routine', null, 'plus(x integer)', plus),
            object('sequence', null, 'counter', `UNLOGGED ${SEQUENCE}`),
            object('sequence', null, 'user_id_seq', `${IDENTITY} OWNED BY "user".id`),
            object('type', null, 'status', 'ENUM (\'a\', \'b\')'),
            object('type', null, 'positive', 'DOMAIN text COLLATE pg_catalog."C" DEFAULT \'x\'::text NOT NULL CONSTRAINT positive_check CHECK ((VALUE <> \'\'::text))'),
            object('type', null, 'pair', 'COMPOSITE (x integer, y text COLLATE pg_catalog."C")'),
            object('type', null, 'span', 'RANGE (SUBTYPE = integer, SUBTYPE_OPCLASS = pg_catalog.int4_ops)'),
            object('collation', null, 'nocase', '{"collprovider": "i", "collisdeterministic": false}'),
            object('extension', null, 'citext', ''),
            object('comment', 'role', 'table', 'roles'),
            object('comment', 'role', 'column.name', 'the name'),
            object('comment', null, 'routine.plus(x integer)', 'adds one'),
        ]);
    });

    it('refuses a schema holding an object of a kind it does not read', async () => {
        const reading = read({ unread: [{ kind: 'operator class', name: 'c' }, { kind: 'operator family', name: 'c' }] });

        await expect(reading).rejects.toThrow(SchemaSnapshotError);
        await expect(reading).rejects.toThrow('operator class c, operator family c');
    });

    it('checks for a user-defined base type, but not an automatic array type', () => {
        const { query } = buildPostgresStatements('app', 180001).unread;

        expect(query).toContain('SELECT \'base type\' AS "kind", typname::text AS "name" FROM pg_type o WHERE typnamespace = ');
        expect(query).toContain('typtype = \'b\' AND NOT EXISTS (SELECT 1 FROM pg_type el WHERE el.typarray = o.oid)');
    });

    it('refuses an index which is not valid or not ready, but not one of an excluded table', async () => {
        const { query } = buildPostgresStatements('app', 180001).invalidIndexes;
        const invalid = (table: string) => ({
            kind: 'invalid index',
            name: `${table}_a`,
            table,
        });

        expect(query).toContain('NOT (x.indisvalid AND x.indisready)');
        await expect(read({ invalidIndexes: [invalid('t')] })).rejects.toThrow('invalid index t_a');
        // legacy is excluded, log_2026 a partition of it
        await expect(read({
            relations: [relation({ name: 'log_2026', ancestors: ['legacy'] })],
            invalidIndexes: [invalid('legacy'), invalid('log_2026')],
        })).resolves.toEqual([]);
    });

    it('reads the multirange type of a range on postgres 14 or later', () => {
        expect(buildPostgresStatements('app', 140000).types.query).toContain('\'MULTIRANGE_TYPE_NAME = \' || format_type(r.rngmultitypid, NULL)');
        // postgres 13 has neither multiranges nor the column
        expect(buildPostgresStatements('app', 130000).types.query).not.toContain('rngmultitypid');
    });

    it('owns the comment of a serial or identity sequence by its table', () => {
        const { query } = buildPostgresStatements('app', 180001).comments;

        expect(query).toContain('d.deptype IN (\'a\', \'i\')');
        // a sequence definition goes with the owner of a serial only: an identity's is its column's
        expect(buildPostgresStatements('app', 180001).sequences.query).toContain('d.deptype IN (\'a\'))');
    });

    it('refuses a server older than postgres 12', async () => {
        await expect(read({}, 110000)).rejects.toThrow(SchemaSnapshotError);
        await expect(read({}, 110000)).rejects.toThrow(/postgres 12/);
    });

    it('refuses a generated column kind it does not know', async () => {
        await expect(read({ columns: [column('t', 'a', 'integer', { expression: '1', generated: 'x' })] })).rejects.toThrow(SchemaSnapshotError);
    });
});
