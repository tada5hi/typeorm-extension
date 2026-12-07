import { DataSource } from 'typeorm';
import {
    afterAll,
    describe,
    expect,
    it,
} from 'vitest';
import type { SchemaSnapshot, SchemaSnapshotOptions } from '../../../src';
import {
    SchemaSnapshotError,
    assertSchemaSnapshotsEqual,
    compareSchemaSnapshots,
    getSchemaSnapshot,
} from '../../../src';
import type { IntegrationDriver } from '../../data/typeorm/integration';
import { GadgetBaseline1710000000003 } from '../../data/typeorm/migration-baseline/snapshot/baseline';
import { GadgetBaselineWithoutIndex1710000000003 } from '../../data/typeorm/migration-baseline/snapshot/baseline-without-index';
import {
    GADGET_CHAIN,
    snapshotGadgetAdoption,
    snapshotGadgetChain,
    snapshotGadgetInstall,
} from '../../data/typeorm/migration-baseline/snapshot/recipe';
import { GADGET_LABEL_INDEX, GADGET_TABLE } from '../../data/typeorm/migration-baseline/snapshot/schema';
import {
    createIntegrationDataSourceOptions,
    supportsSchemaSnapshot,
    useIntegrationDriver,
} from '../../data/typeorm/integration';
import { SNAPSHOT_PROBES } from '../../data/typeorm/snapshot-probes';
import { COCKROACHDB_UNREAD_TRIGGERS, cockroachSchemaScript } from '../../data/typeorm/snapshot-probes/cockroachdb';
import { mssqlComment, mssqlSchemaScript } from '../../data/typeorm/snapshot-probes/mssql';
import { mysqlSchemaScript } from '../../data/typeorm/snapshot-probes/mysql';
import { oracleSchemaScript } from '../../data/typeorm/snapshot-probes/oracle';
import { POSTGRES_UNREAD_OBJECTS, postgresSchemaScript } from '../../data/typeorm/snapshot-probes/postgres';

const driver = useIntegrationDriver();

const SCOPE = 'snapshot_probe';

/**
 * An empty schema (mysql, mariadb, mssql: database; oracle: user) for one probe script: `drop`
 * runs tolerantly and `create` after it, both as the configured user; the script then runs
 * with `options` on one query runner, after `session`, and the snapshot reads through it.
 */
type ProbeScope = {
    drop: string[],
    create: string[],
    options: Record<string, unknown>,
    session: string[],
};

function postgresScope(schema: string): ProbeScope {
    return {
        // the database level objects some probes create go with it
        drop: [
            `DROP SCHEMA IF EXISTS ${schema} CASCADE`,
            'DROP ACCESS METHOD IF EXISTS snapshot_heap',
            'DROP FOREIGN DATA WRAPPER IF EXISTS snapshot_fdw CASCADE',
        ],
        create: [`CREATE SCHEMA ${schema}`],
        options: { schema },
        session: [`SET search_path TO ${schema}`],
    };
}

const POSTGRES_SCOPE = postgresScope(SCOPE);

function cockroachScope(schema: string): ProbeScope {
    return {
        ...postgresScope(schema),
        // v24.3's declarative schema changer fails to drop a schema holding a trigger
        drop: [`SET use_declarative_schema_changer = 'off'; DROP SCHEMA IF EXISTS ${schema} CASCADE`],
    };
}

const COCKROACH_SCOPE = cockroachScope(SCOPE);

function mysqlScope(database: string): ProbeScope {
    return {
        // a probe references a table in another database
        drop: [`DROP DATABASE IF EXISTS ${database}`, `DROP DATABASE IF EXISTS ${database}_ext`],
        create: [`CREATE DATABASE ${database}`],
        options: {},
        session: [`USE ${database}`],
    };
}

const MYSQL_SCOPE = mysqlScope(SCOPE);

/**
 * A mssql database (a query runner keeps no session outside a transaction: the data source
 * connects to it), read in `schema` (`dbo` unless named, else created), with the server's
 * default collation unless one is named.
 */
function mssqlScope(schema?: string, collation?: string): ProbeScope {
    return {
        drop: [`DROP DATABASE IF EXISTS ${SCOPE}`],
        create: [
            `CREATE DATABASE ${SCOPE}${collation ? ` COLLATE ${collation}` : ''}`,
            ...(schema ? [`EXEC ${SCOPE}.sys.sp_executesql N'CREATE SCHEMA ${schema}'`] : []),
        ],
        options: { database: SCOPE, ...(schema ? { schema } : {}) },
        session: [],
    };
}

const MSSQL_SCOPE = mssqlScope();

/**
 * An oracle user (the snapshot reads the objects of the session user), with `create` run by
 * the configured user after it exists.
 */
function oracleScope(user: string, create: string[] = []): ProbeScope {
    return {
        drop: [`DROP USER ${user} CASCADE`],
        create: [
            `CREATE USER ${user} IDENTIFIED BY "Snapshot1" QUOTA UNLIMITED ON users`,
            'GRANT CREATE SESSION, CREATE TABLE, CREATE VIEW, CREATE SEQUENCE, CREATE PROCEDURE, CREATE TRIGGER, CREATE TYPE, ' +
            `CREATE MATERIALIZED VIEW TO ${user}`,
            ...create,
        ],
        options: { username: user, password: 'Snapshot1' },
        session: [],
    };
}

const ORACLE_SCOPE = oracleScope(SCOPE);

const SCOPES: Record<Exclude<IntegrationDriver, 'mongodb'>, ProbeScope> = {
    postgres: POSTGRES_SCOPE,
    cockroachdb: COCKROACH_SCOPE,
    mysql: MYSQL_SCOPE,
    mariadb: MYSQL_SCOPE,
    mssql: MSSQL_SCOPE,
    oracle: ORACLE_SCOPE,
};

async function admin(statements: string[], tolerant: boolean) {
    const dataSource = new DataSource(createIntegrationDataSourceOptions());

    await dataSource.initialize();

    try {
        for (const statement of statements) {
            try {
                await dataSource.query(statement);
            } catch (error) {
                if (!tolerant) {
                    throw error;
                }
            }
        }
    } finally {
        await dataSource.destroy();
    }
}

/**
 * Run a probe script in an empty scope and snapshot it.
 */
async function build(
    scope: ProbeScope,
    statements: string[],
    options: Omit<SchemaSnapshotOptions, 'queryRunner'> = {},
): Promise<SchemaSnapshot> {
    await admin(scope.drop, true);
    await admin(scope.create, false);

    const dataSource = new DataSource(createIntegrationDataSourceOptions([], scope.options));

    await dataSource.initialize();

    const queryRunner = dataSource.createQueryRunner();

    try {
        for (const statement of [...scope.session, ...statements]) {
            await queryRunner.query(statement);
        }

        return await getSchemaSnapshot(dataSource, { ...options, queryRunner });
    } finally {
        try {
            await queryRunner.release();
        } finally {
            await dataSource.destroy();
        }
    }
}

describe.runIf(supportsSchemaSnapshot(driver))(`src/database/schema/snapshot (${driver})`, () => {
    // the A/B/C recipe: A runs the legacy chain, B the baseline, C the chain and then adopts the baseline
    describe('baseline recipe', () => {
        // postgres and cockroachdb: a database of its own, whose default schema typeorm and raw DDL
        // agree on; mysql and mariadb: the data source connects to the probe database
        const scope = (): ProbeScope => {
            if (driver === 'postgres' || driver === 'cockroachdb') {
                return {
                    drop: [`DROP DATABASE IF EXISTS ${SCOPE} ${driver === 'postgres' ? 'WITH (FORCE)' : 'CASCADE'}`],
                    create: [`CREATE DATABASE ${SCOPE}`],
                    options: { database: SCOPE },
                    session: [],
                };
            }

            if (driver === 'mysql' || driver === 'mariadb') {
                return { ...MYSQL_SCOPE, options: { database: SCOPE } };
            }

            return SCOPES[driver as keyof typeof SCOPES];
        };

        async function reset() {
            await admin(scope().drop, true);
            await admin(scope().create, false);
        }

        async function open(migrations: any[]) {
            const dataSource = new DataSource(createIntegrationDataSourceOptions([], { ...scope().options, migrations }));

            await dataSource.initialize();

            return dataSource;
        }

        afterAll(async () => {
            if (driver) {
                await admin(scope().drop, true);
            }
        });

        it('chain and baseline produce equal snapshots', async () => {
            await reset();

            const expected = await snapshotGadgetChain(open);

            expect(expected.objects).toContainEqual(expect.objectContaining({ kind: 'table', name: GADGET_TABLE }));
            expect(expected.objects).toContainEqual(expect.objectContaining({ table: GADGET_TABLE, name: GADGET_LABEL_INDEX }));

            await reset();

            const actual = await snapshotGadgetInstall(open, GadgetBaseline1710000000003);

            expect(compareSchemaSnapshots(expected, actual)).toEqual([]);
            expect(() => assertSchemaSnapshotsEqual(expected, actual)).not.toThrow();
        }, 180_000);

        it('reports a hand-written index missing from the baseline', async () => {
            await reset();

            const expected = await snapshotGadgetChain(open);

            await reset();

            const actual = await snapshotGadgetInstall(open, GadgetBaselineWithoutIndex1710000000003);

            expect(compareSchemaSnapshots(expected, actual)).toEqual([{
                kind: 'index',
                table: GADGET_TABLE,
                name: GADGET_LABEL_INDEX,
                type: 'missing',
                expected: expect.any(String),
            }]);
        }, 180_000);

        it('adoption keeps the snapshot and adds one marker', async () => {
            await reset();

            const expected = await snapshotGadgetChain(open);

            await reset();

            const { snapshot, names } = await snapshotGadgetAdoption(open);

            expect(compareSchemaSnapshots(expected, snapshot)).toEqual([]);
            expect(names).toEqual([...GADGET_CHAIN.map((migration) => migration.name), GadgetBaseline1710000000003.name]);
        }, 180_000);
    });

    describe('probes', () => {
        // the body runs for a skipped suite too, without a driver
        const key = driver === 'mongodb' ? undefined : driver;
        const probes = key ? SNAPSHOT_PROBES[key] : [];

        afterAll(async () => {
            if (key && probes.length > 0) {
                await admin(SCOPES[key].drop, true);
            }
        });

        for (const probe of probes) {
            it(probe.name, async () => {
                const scope = SCOPES[key as keyof typeof SCOPES];
                const a = await build(scope, probe.a);
                const b = await build(scope, probe.b);
                const differences = compareSchemaSnapshots(a, b);

                if (probe.equal) {
                    expect(differences).toEqual([]);
                } else {
                    expect(differences.map((difference) => difference.kind)).toContain(probe.kind);
                }
            // oracle's DBMS_METADATA takes seconds for a materialized view and its table
            }, 180_000);
        }
    });

    describe.runIf(driver === 'postgres')('postgres', () => {
        const other = postgresScope(`${SCOPE}_b`);

        afterAll(async () => {
            await admin([...POSTGRES_SCOPE.drop, ...other.drop], true);
        });

        it('snapshots an empty schema', async () => {
            const snapshot = await build(POSTGRES_SCOPE, []);
            // extensions belong to the database (on a fresh one: none besides plpgsql)
            const dataSource = new DataSource(createIntegrationDataSourceOptions());

            await dataSource.initialize();

            try {
                const rows = await dataSource.query('SELECT extname FROM pg_extension WHERE extname <> \'plpgsql\' ORDER BY extname') as { extname: string }[];

                expect(snapshot).toEqual({
                    objects: rows.map((row) => ({
                        kind: 'extension',
                        table: null,
                        name: row.extname,
                        definition: '',
                    })),
                });
            } finally {
                await dataSource.destroy();
            }
        });

        it('identical DDL in two schemas', async () => {
            const a = await build(POSTGRES_SCOPE, postgresSchemaScript(`${SCOPE}.`));
            const b = await build(other, postgresSchemaScript(`${SCOPE}_b.`));

            expect(compareSchemaSnapshots(a, b)).toEqual([]);
            expect(a.objects.map((object) => object.kind)).toEqual(expect.arrayContaining([
                'column',
                'constraint',
                'index',
                'comment',
                'view',
                'trigger',
                'routine',
                'sequence',
                'type',
            ]));
        });

        it('ignoreTables drops dependents', async () => {
            const snapshot = await build(POSTGRES_SCOPE, [
                'CREATE FUNCTION bump() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$',
                'CREATE TABLE legacy (id serial PRIMARY KEY, n int CONSTRAINT legacy_n CHECK (n > 0))',
                'CREATE INDEX legacy_n_index ON legacy (n)',
                'CREATE TRIGGER legacy_bump BEFORE INSERT ON legacy FOR EACH ROW EXECUTE FUNCTION bump()',
                'COMMENT ON TABLE legacy IS \'old\'',
                'COMMENT ON COLUMN legacy.n IS \'n\'',
                'COMMENT ON SEQUENCE legacy_id_seq IS \'ids\'',
                'CREATE TABLE legacy_ident (id int GENERATED ALWAYS AS IDENTITY)',
                'COMMENT ON SEQUENCE legacy_ident_id_seq IS \'identity ids\'',
                'CREATE TABLE kept (legacy_id int CONSTRAINT kept_legacy REFERENCES legacy (id))',
                'CREATE TABLE history (at date NOT NULL CONSTRAINT history_at CHECK (at > \'2000-01-01\')) PARTITION BY RANGE (at)',
                'CREATE TABLE history_2026 PARTITION OF history FOR VALUES FROM (\'2026-01-01\') TO (\'2027-01-01\') PARTITION BY RANGE (at)',
                'CREATE TABLE history_2026_h1 PARTITION OF history_2026 FOR VALUES FROM (\'2026-01-01\') TO (\'2026-07-01\')',
                'CREATE INDEX history_at_index ON history (at)',
                'COMMENT ON TABLE history_2026 IS \'this year\'',
            ], { ignoreTables: ['legacy', 'legacy_ident', 'history'] });
            const ignored = (name: string | null) => !!name && (name.startsWith('legacy') || name.startsWith('history'));

            expect(snapshot.objects.filter((object) => ignored(object.table) || (object.table === null && ignored(object.name)))).toEqual([]);
            // the comment on an identity sequence goes with the sequence's table
            expect(snapshot.objects.filter((object) => object.kind === 'comment' && /ids/.test(object.definition))).toEqual([]);
            expect(snapshot.objects).toContainEqual({
                kind: 'constraint',
                table: 'kept',
                name: 'kept_legacy',
                definition: 'FOREIGN KEY (legacy_id) REFERENCES legacy(id)',
            });
            expect(snapshot.objects).toContainEqual(expect.objectContaining({ kind: 'routine', name: 'bump()' }));
        });

        it.each(POSTGRES_UNREAD_OBJECTS)('refuses a schema holding a $name', async ({ name, statements }) => {
            const read = build(POSTGRES_SCOPE, statements);

            await expect(read).rejects.toThrow(SchemaSnapshotError);
            await expect(read).rejects.toThrow(name);
        });

        it('refuses an invalid index of a kept table, not of an ignored one', async () => {
            const statements = [
                'CREATE TABLE p (a int) PARTITION BY RANGE (a)',
                'CREATE TABLE p1 PARTITION OF p FOR VALUES FROM (0) TO (10)',
                // an index on only the partitioned table stays invalid
                'CREATE INDEX p_a ON ONLY p (a)',
            ];

            expect((await build(POSTGRES_SCOPE, statements, { ignoreTables: ['p'] })).objects.filter((object) => object.table?.startsWith('p'))).toEqual([]);
            await expect(build(POSTGRES_SCOPE, statements)).rejects.toThrow('invalid index p_a');
        });

        it('leaves the session as it was', async () => {
            await admin(POSTGRES_SCOPE.drop, true);
            await admin(POSTGRES_SCOPE.create, false);

            const dataSource = new DataSource(createIntegrationDataSourceOptions([], POSTGRES_SCOPE.options));

            await dataSource.initialize();

            const queryRunner = dataSource.createQueryRunner();
            const read = async (sql: string) => Object.values((await queryRunner.query(sql))[0])[0];

            try {
                await queryRunner.query(`SET search_path TO public, ${SCOPE}`);
                await queryRunner.startTransaction();
                await queryRunner.query(`CREATE TABLE ${SCOPE}.pending (id int)`);

                const transaction = await read('SELECT txid_current()');
                const snapshot = await getSchemaSnapshot(dataSource, { queryRunner });

                expect(snapshot.objects).toContainEqual({
                    kind: 'column',
                    table: 'pending',
                    name: 'id',
                    definition: 'integer',
                });
                expect(await read('SHOW search_path')).toBe(`public, ${SCOPE}`);
                expect(queryRunner.isTransactionActive).toBe(true);
                // neither committed nor rolled back: the same transaction goes on
                expect(await read('SELECT txid_current()')).toBe(transaction);

                await queryRunner.rollbackTransaction();

                expect(await read(`SELECT to_regclass('${SCOPE}.pending')::text`)).toBeNull();
            } finally {
                try {
                    await queryRunner.release();
                } finally {
                    await dataSource.destroy();
                }
            }
        });
    });
    describe.runIf(driver === 'cockroachdb')('cockroachdb', () => {
        const other = cockroachScope(`${SCOPE}_b`);

        afterAll(async () => {
            await admin([...COCKROACH_SCOPE.drop, ...other.drop], true);
        });

        it('snapshots an empty schema', async () => {
            expect(await build(COCKROACH_SCOPE, [])).toEqual({ objects: [] });
        });

        it('identical DDL in two schemas', async () => {
            const a = await build(COCKROACH_SCOPE, cockroachSchemaScript(`${SCOPE}.`));
            const b = await build(other, cockroachSchemaScript(`${SCOPE}_b.`));

            expect(compareSchemaSnapshots(a, b)).toEqual([]);
            expect([...new Set(a.objects.map((object) => object.kind))].sort()).toEqual([
                'column',
                'comment',
                'constraint',
                'index',
                'routine',
                'sequence',
                'table',
                'trigger',
                'type',
                'view',
            ]);
            // no qualifier of the own database or schema is left, neither in a body nor in a literal
            expect(a.objects.filter((object) => object.kind !== 'comment' && /defaultdb|snapshot_probe/.test(object.definition))).toEqual([]);
        });

        it('ignoreTables drops dependents', async () => {
            const snapshot = await build(COCKROACH_SCOPE, [
                'CREATE FUNCTION bump() RETURNS TRIGGER LANGUAGE PLpgSQL AS $$ BEGIN RETURN NEW; END $$',
                'CREATE TABLE legacy (id INT PRIMARY KEY, n INT CONSTRAINT legacy_n CHECK (n > 0), m INT GENERATED ALWAYS AS IDENTITY)',
                'CREATE INDEX legacy_n_index ON legacy (n)',
                'CREATE TRIGGER legacy_bump BEFORE INSERT ON legacy FOR EACH ROW EXECUTE FUNCTION bump()',
                'CREATE SEQUENCE legacy_seq OWNED BY legacy.n',
                'COMMENT ON TABLE legacy IS \'old\'',
                'COMMENT ON COLUMN legacy.n IS \'n\'',
                'COMMENT ON INDEX legacy@legacy_n_index IS \'by n\'',
                'COMMENT ON CONSTRAINT legacy_n ON legacy IS \'positive\'',
                'CREATE TABLE kept (legacy_id INT CONSTRAINT kept_legacy REFERENCES legacy (id))',
            ], { ignoreTables: ['legacy'] });

            expect(snapshot.objects.filter((object) => object.table === 'legacy' || (object.table === null && object.name.startsWith('legacy')))).toEqual([]);
            expect(snapshot.objects).toContainEqual({
                kind: 'constraint',
                table: 'kept',
                name: 'kept_legacy',
                definition: 'CONSTRAINT kept_legacy FOREIGN KEY (legacy_id) REFERENCES legacy(id)',
            });
            expect(snapshot.objects).toContainEqual(expect.objectContaining({ kind: 'routine', name: 'bump()' }));
        });

        it.each(COCKROACHDB_UNREAD_TRIGGERS)('refuses a schema holding the trigger $name', async ({ name, statements }) => {
            const read = build(COCKROACH_SCOPE, statements);

            await expect(read).rejects.toThrow(SchemaSnapshotError);
            await expect(read).rejects.toThrow(`can not show the trigger ${name} on t`);
        });

        it('leaves the session as it was', async () => {
            await admin(COCKROACH_SCOPE.drop, true);
            await admin(COCKROACH_SCOPE.create, false);

            const dataSource = new DataSource(createIntegrationDataSourceOptions([], COCKROACH_SCOPE.options));

            await dataSource.initialize();

            const queryRunner = dataSource.createQueryRunner();
            const read = async (sql: string) => Object.values((await queryRunner.query(sql))[0])[0];

            try {
                await queryRunner.query(`SET search_path TO public, ${SCOPE}`);
                await queryRunner.startTransaction();
                await queryRunner.query(`CREATE TABLE ${SCOPE}.pending (id INT PRIMARY KEY)`);

                const snapshot = await getSchemaSnapshot(dataSource, { queryRunner });

                expect(snapshot.objects).toContainEqual({
                    kind: 'column',
                    table: 'pending',
                    name: 'id',
                    definition: 'INT8 NOT NULL',
                });
                expect(await read('SHOW search_path')).toBe(`public, ${SCOPE}`);
                expect(queryRunner.isTransactionActive).toBe(true);
                // neither committed nor rolled back: the table is there until the rollback
                expect(await read(`SELECT to_regclass('${SCOPE}.pending')::text`)).not.toBeNull();

                await queryRunner.rollbackTransaction();

                expect(await read(`SELECT to_regclass('${SCOPE}.pending')::text`)).toBeNull();
            } finally {
                try {
                    await queryRunner.release();
                } finally {
                    await dataSource.destroy();
                }
            }
        });
    });

    describe.runIf(driver === 'mysql' || driver === 'mariadb')('mysql and mariadb', () => {
        const other = mysqlScope(`${SCOPE}_b`);

        afterAll(async () => {
            await admin([...MYSQL_SCOPE.drop, ...other.drop], true);
        });

        it('snapshots an empty schema', async () => {
            expect(await build(MYSQL_SCOPE, [])).toEqual({ objects: [] });
        });

        // a database is the schema of mysql and mariadb
        it('identical DDL in two databases', async () => {
            const a = await build(MYSQL_SCOPE, mysqlSchemaScript(`${SCOPE}.`));
            const b = await build(other, mysqlSchemaScript(`${SCOPE}_b.`));

            expect(compareSchemaSnapshots(a, b)).toEqual([]);
            expect([...new Set(a.objects.map((object) => object.kind))].sort()).toEqual([
                'column',
                'constraint',
                'index',
                'routine',
                'table',
                'trigger',
                'view',
            ]);
            // no qualifier of the own database is left, neither in a body nor in a definition
            expect(a.objects.filter((object) => object.definition.includes(SCOPE))).toEqual([]);
        });

        it('ignoreTables drops dependents', async () => {
            const snapshot = await build(MYSQL_SCOPE, [
                'CREATE TABLE legacy (id INT AUTO_INCREMENT PRIMARY KEY, n INT COMMENT \'n\', CONSTRAINT legacy_n CHECK (n > 0), ' +
                'KEY legacy_n_index (n)) COMMENT \'old\'',
                'CREATE TRIGGER legacy_bump BEFORE INSERT ON legacy FOR EACH ROW SET NEW.n = 1',
                'CREATE TABLE kept (legacy_id INT, CONSTRAINT kept_legacy FOREIGN KEY (legacy_id) REFERENCES legacy (id))',
                'CREATE PROCEDURE touch() SELECT 1',
            ], { ignoreTables: ['legacy'] });

            expect(snapshot.objects.filter((object) => object.table === 'legacy' || (object.table === null && object.name.startsWith('legacy')))).toEqual([]);
            expect(snapshot.objects).toContainEqual({
                kind: 'constraint',
                table: 'kept',
                name: 'kept_legacy',
                definition: 'CONSTRAINT `kept_legacy` FOREIGN KEY (`legacy_id`) REFERENCES `legacy` (`id`)',
            });
            expect(snapshot.objects).toContainEqual(expect.objectContaining({ kind: 'routine', name: 'touch' }));
        });

        it('refuses a database holding an event', async () => {
            const read = build(MYSQL_SCOPE, ['CREATE EVENT nightly ON SCHEDULE EVERY 1 DAY DO SELECT 1']);

            await expect(read).rejects.toThrow(SchemaSnapshotError);
            await expect(read).rejects.toThrow('event nightly');
        });

        it.runIf(driver === 'mysql')('refuses a session hiding generated invisible primary keys', async () => {
            const read = build(MYSQL_SCOPE, [
                'SET SESSION sql_generate_invisible_primary_key = ON',
                'CREATE TABLE t (a INT)',
                'SET SESSION show_gipk_in_create_table_and_information_schema = OFF',
            ]);

            await expect(read).rejects.toThrow(SchemaSnapshotError);
            await expect(read).rejects.toThrow('show_gipk_in_create_table_and_information_schema');
        });

        it('refuses a temporary table shadowing a permanent one', async () => {
            const read = build(MYSQL_SCOPE, ['CREATE TABLE t (a INT)', 'CREATE TEMPORARY TABLE t (b INT)']);

            await expect(read).rejects.toThrow(SchemaSnapshotError);
            await expect(read).rejects.toThrow('a temporary table of the session shadows t');
        });

        it('refuses a routine created under ANSI_QUOTES', async () => {
            const read = build(MYSQL_SCOPE, [
                'CREATE TABLE t (a INT)',
                'SET SESSION sql_mode = CONCAT(@@SESSION.sql_mode, \',ANSI_QUOTES\')',
                'CREATE PROCEDURE p() SELECT a FROM "snapshot_probe"."t"',
                'SET SESSION sql_mode = DEFAULT',
            ]);

            await expect(read).rejects.toThrow(SchemaSnapshotError);
            await expect(read).rejects.toThrow('ANSI_QUOTES');
        });

        it('refuses a session quoting names with double quotes', async () => {
            const read = build(MYSQL_SCOPE, [
                'CREATE TABLE t (a INT)',
                'SET SESSION sql_mode = CONCAT(@@SESSION.sql_mode, \',ANSI_QUOTES\')',
            ]);

            await expect(read).rejects.toThrow(SchemaSnapshotError);
        });
    });

    describe.runIf(driver === 'mssql')('mssql', () => {
        afterAll(async () => {
            await admin(MSSQL_SCOPE.drop, true);
        });

        it('snapshots an empty schema', async () => {
            expect(await build(MSSQL_SCOPE, [])).toEqual({ objects: [] });
        });

        it('identical DDL in two schemas', async () => {
            const a = await build(mssqlScope('app'), mssqlSchemaScript('app'));
            const b = await build(mssqlScope('other'), mssqlSchemaScript('other'));

            expect(compareSchemaSnapshots(a, b)).toEqual([]);
            expect([...new Set(a.objects.map((object) => object.kind))].sort()).toEqual([
                'column',
                'comment',
                'constraint',
                'index',
                'routine',
                'sequence',
                'table',
                'trigger',
                'type',
                'view',
            ]);
            // no qualifier of the own schema is left
            expect(a.objects.filter((object) => object.kind !== 'comment' && /\bapp\b/.test(object.definition))).toEqual([]);
        });

        it('ignoreTables drops dependents', async () => {
            const snapshot = await build(MSSQL_SCOPE, [
                'CREATE TABLE legacy (id int IDENTITY PRIMARY KEY, n int CONSTRAINT legacy_n CHECK (n > 0) DEFAULT 1)',
                'CREATE INDEX legacy_n_index ON legacy (n)',
                'CREATE TRIGGER legacy_bump ON legacy AFTER INSERT AS SET NOCOUNT ON',
                mssqlComment('dbo', 'old', ['TABLE', 'legacy']),
                mssqlComment('dbo', 'n', ['TABLE', 'legacy'], ['COLUMN', 'n']),
                mssqlComment('dbo', 'bump', ['TABLE', 'legacy'], ['TRIGGER', 'legacy_bump']),
                mssqlComment('dbo', 'by n', ['TABLE', 'legacy'], ['INDEX', 'legacy_n_index']),
                'CREATE TABLE kept (legacy_id int CONSTRAINT kept_legacy REFERENCES legacy (id))',
                'CREATE PROCEDURE touch AS SELECT 1',
                // the history tables, named or not, go with their table
                'CREATE TABLE legacy_doc (id int PRIMARY KEY, s datetime2 GENERATED ALWAYS AS ROW START, e datetime2 GENERATED ALWAYS AS ROW END, ' +
                'PERIOD FOR SYSTEM_TIME (s, e)) WITH (SYSTEM_VERSIONING = ON (HISTORY_TABLE = dbo.legacy_doc_history))',
                'CREATE TABLE gone (id int PRIMARY KEY, s datetime2 GENERATED ALWAYS AS ROW START, e datetime2 GENERATED ALWAYS AS ROW END, ' +
                'PERIOD FOR SYSTEM_TIME (s, e)) WITH (SYSTEM_VERSIONING = ON)',
            ], { ignoreTables: ['legacy', 'legacy_doc', 'gone'] });
            const ignored = (name: string | null) => !!name && (name.startsWith('legacy') || name === 'gone' || name.includes('MSSQL_TemporalHistoryFor') || name.startsWith('#history'));

            expect(snapshot.objects.filter((object) => ignored(object.table) || (object.table === null && ignored(object.name)))).toEqual([]);
            expect(snapshot.objects).toContainEqual({
                kind: 'constraint',
                table: 'kept',
                name: 'kept_legacy',
                definition: 'FOREIGN KEY ([legacy_id]) REFERENCES [legacy] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION',
            });
            expect(snapshot.objects).toContainEqual(expect.objectContaining({ kind: 'routine', name: 'touch' }));
        });

        it('refuses a user who can not see every definition of the schema', async () => {
            const login = 'snapshot_reader';
            const password = 'Snapshot1!reader';
            const inScope = (sql: string) => `EXEC ${SCOPE}.sys.sp_executesql N'${sql.replaceAll('\'', '\'\'')}'`;
            const readAs = async () => {
                const dataSource = new DataSource(createIntegrationDataSourceOptions([], {
                    database: SCOPE,
                    username: login,
                    password,
                }));

                await dataSource.initialize();

                try {
                    return await getSchemaSnapshot(dataSource);
                } finally {
                    await dataSource.destroy();
                }
            };

            const owner = await build(MSSQL_SCOPE, [
                'CREATE TABLE t (a int, v AS (a + 1), CONSTRAINT t_a CHECK (a > 0))',
                'CREATE TABLE hidden (b int)',
            ]);

            try {
                await admin([`IF SUSER_ID('${login}') IS NOT NULL DROP LOGIN ${login}`, `CREATE LOGIN ${login} WITH PASSWORD = '${password}'`], false);
                await admin([inScope(`CREATE USER ${login} FOR LOGIN ${login}`), inScope(`GRANT SELECT ON dbo.t TO ${login}`)], false);

                // the catalogue shows t without its definitions and leaves out hidden
                await expect(readAs()).rejects.toThrow(SchemaSnapshotError);
                await expect(readAs()).rejects.toThrow('VIEW DEFINITION on the schema dbo');

                await admin([inScope(`GRANT VIEW DEFINITION ON SCHEMA::dbo TO ${login}`)], false);

                expect(compareSchemaSnapshots(owner, await readAs())).toEqual([]);
            } finally {
                await admin([...MSSQL_SCOPE.drop, `DROP LOGIN ${login}`], true);
            }
        });

        it('compares the collation of every column, also across database default collations', async () => {
            const a = await build(mssqlScope(undefined, 'Latin1_General_CS_AS'), ['CREATE TABLE t (a varchar(10))']);
            const b = await build(mssqlScope(undefined, 'SQL_Latin1_General_CP1_CI_AS'), ['CREATE TABLE t (a varchar(10))']);

            expect(compareSchemaSnapshots(a, b)).toEqual([{
                kind: 'column',
                table: 't',
                name: 'a',
                type: 'changed',
                expected: 'varchar(10) COLLATE Latin1_General_CS_AS NULL',
                actual: 'varchar(10) COLLATE SQL_Latin1_General_CP1_CI_AS NULL',
            }]);
        });

        it.each([
            {
                name: 'table type',
                message: 'table type rows',
                statements: ['CREATE TYPE rows AS TABLE (a int)'],
            },
            {
                name: 'stand-alone default',
                message: 'default object zero',
                statements: ['CREATE DEFAULT zero AS 0'],
            },
            {
                name: 'rule',
                message: 'rule positive',
                statements: ['CREATE RULE positive AS @v > 0'],
            },
            {
                name: 'xml schema collection',
                message: 'xml schema collection xs',
                statements: ['CREATE XML SCHEMA COLLECTION xs AS N\'<xsd:schema xmlns:xsd="http://www.w3.org/2001/XMLSchema"/>\''],
            },
            {
                name: 'partitioned table',
                message: 'partitioned table t',
                statements: [
                    'CREATE PARTITION FUNCTION pf (int) AS RANGE LEFT FOR VALUES (10)',
                    'CREATE PARTITION SCHEME ps AS PARTITION pf ALL TO ([PRIMARY])',
                    'CREATE TABLE t (a int) ON ps (a)',
                ],
            },
            {
                name: 'graph table',
                message: 'graph table n',
                statements: ['CREATE TABLE n (a int) AS NODE'],
            },
            {
                name: 'spatial index',
                message: 'spatial index t.s',
                statements: [
                    'CREATE TABLE t (id int PRIMARY KEY, g geometry)',
                    'CREATE SPATIAL INDEX s ON t (g) WITH (BOUNDING_BOX = (0, 0, 10, 10))',
                ],
            },
            {
                name: 'xml index',
                message: 'xml index t.x',
                statements: ['CREATE TABLE t (id int PRIMARY KEY, x xml)', 'CREATE PRIMARY XML INDEX x ON t (x)'],
            },
            {
                name: 'encrypted module',
                message: 'the text of secret is encrypted',
                statements: ['CREATE PROCEDURE secret WITH ENCRYPTION AS SELECT 1'],
            },
            {
                name: 'ledger table',
                message: 'a ledger column',
                statements: ['CREATE TABLE t (a int) WITH (LEDGER = ON (APPEND_ONLY = ON))'],
            },
            {
                name: 'column bound to a rule of another schema',
                message: 'the column t.a is bound to a rule',
                statements: [
                    'CREATE SCHEMA ext',
                    'CREATE TABLE t (a int)',
                    'CREATE RULE ext.positive AS @v > 0',
                    'EXEC sp_bindrule \'ext.positive\', \'t.a\'',
                ],
            },
        ])('refuses a schema holding a $name', async ({ message, statements }) => {
            const read = build(MSSQL_SCOPE, statements);

            await expect(read).rejects.toThrow(SchemaSnapshotError);
            await expect(read).rejects.toThrow(message);
        });
    });
    describe.runIf(driver === 'oracle')('oracle', () => {
        const other = oracleScope(`${SCOPE}_b`);
        const ext = `${SCOPE}_ext`;

        afterAll(async () => {
            await admin([...ORACLE_SCOPE.drop, ...other.drop, `DROP USER ${ext} CASCADE`], true);
        });

        it('snapshots an empty schema', async () => {
            expect(await build(ORACLE_SCOPE, [])).toEqual({ objects: [] });
        });

        it('identical DDL as two users', async () => {
            const a = await build(ORACLE_SCOPE, oracleSchemaScript(`${SCOPE}.`));
            const b = await build(other, oracleSchemaScript(`${SCOPE}_b.`));

            expect(compareSchemaSnapshots(a, b)).toEqual([]);
            expect([...new Set(a.objects.map((object) => object.kind))].sort()).toEqual([
                'column',
                'comment',
                'constraint',
                'index',
                'routine',
                'sequence',
                'table',
                'trigger',
                'type',
                'view',
            ]);
            // no qualifier of the own user is left, neither generated names nor object ids
            expect(a.objects.filter((object) => /snapshot_probe|SYS_|ISEQ\$\$/i.test(object.definition))).toEqual([]);
        });

        it('a materialized view without a comment as two users', async () => {
            // the server comments it with its owner's name
            const script = (q: string) => [
                `CREATE TABLE ${q}p (id NUMBER PRIMARY KEY, k NUMBER)`,
                `CREATE MATERIALIZED VIEW ${q}m AS SELECT id, k FROM ${q}p`,
                `CREATE INDEX ${q}m_k ON ${q}m (k)`,
            ];
            const a = await build(ORACLE_SCOPE, script(`${SCOPE}.`));
            const b = await build(other, script(`${SCOPE}_b.`));

            expect(compareSchemaSnapshots(a, b)).toEqual([]);
            expect(a.objects.filter((object) => /snapshot_probe|PCTFREE|SEGMENT CREATION/i.test(object.definition))).toEqual([]);
            expect(a.objects).toContainEqual(expect.objectContaining({ kind: 'view', name: 'M' }));
        }, 180_000);

        it('compares the owner of a foreign key target', async () => {
            const scope = oracleScope(SCOPE, [
                `CREATE USER ${ext} IDENTIFIED BY "Snapshot1" QUOTA UNLIMITED ON users`,
                `CREATE TABLE ${ext}.p (id NUMBER PRIMARY KEY)`,
                `GRANT REFERENCES ON ${ext}.p TO ${SCOPE}`,
            ]);

            await admin([`DROP USER ${ext} CASCADE`], true);

            const a = await build(scope, ['CREATE TABLE p (id NUMBER PRIMARY KEY)', `CREATE TABLE t (r NUMBER CONSTRAINT t_r REFERENCES ${ext}.p (id))`]);
            const b = await build(ORACLE_SCOPE, ['CREATE TABLE p (id NUMBER PRIMARY KEY)', 'CREATE TABLE t (r NUMBER CONSTRAINT t_r REFERENCES p (id))']);

            expect(compareSchemaSnapshots(a, b)).toEqual([{
                kind: 'constraint',
                table: 'T',
                name: 'T_R',
                type: 'changed',
                expected: `FOREIGN KEY ("R") REFERENCES "${ext.toUpperCase()}"."P" ("ID") ENABLE`,
                actual: 'FOREIGN KEY ("R") REFERENCES "P" ("ID") ENABLE',
            }]);
        });

        it('ignoreTables drops dependents', async () => {
            const snapshot = await build(ORACLE_SCOPE, [
                'CREATE TABLE legacy (id NUMBER GENERATED ALWAYS AS IDENTITY PRIMARY KEY, n NUMBER CONSTRAINT legacy_n CHECK (n > 0), c CLOB)',
                'CREATE INDEX legacy_n_index ON legacy (n)',
                'CREATE TRIGGER legacy_bump BEFORE INSERT ON legacy FOR EACH ROW BEGIN :NEW.n := 1; END;',
                'COMMENT ON TABLE legacy IS \'old\'',
                'COMMENT ON COLUMN legacy.n IS \'n\'',
                'CREATE TABLE kept (legacy_id NUMBER CONSTRAINT kept_legacy REFERENCES legacy (id))',
                'CREATE PROCEDURE touch AS BEGIN NULL; END;',
            ], { ignoreTables: ['LEGACY'] });

            expect(snapshot.objects.filter((object) => object.table === 'LEGACY' || (object.table === null && object.name.startsWith('LEGACY')))).toEqual([]);
            expect(snapshot.objects).toContainEqual({
                kind: 'constraint',
                table: 'KEPT',
                name: 'KEPT_LEGACY',
                definition: 'FOREIGN KEY ("LEGACY_ID") REFERENCES "LEGACY" ("ID") ENABLE',
            });
            expect(snapshot.objects).toContainEqual(expect.objectContaining({ kind: 'routine', name: 'TOUCH' }));
        });

        it('refuses a materialized view refreshed on a schedule', async () => {
            // its refresh job holds the next date, which the snapshot does not read (tomorrow: a job
            // running now would keep a session of the user open and block dropping it)
            const read = build(ORACLE_SCOPE, [
                'CREATE TABLE t (id NUMBER PRIMARY KEY)',
                'CREATE MATERIALIZED VIEW m REFRESH COMPLETE START WITH SYSDATE + 1 NEXT SYSDATE + 2 AS SELECT id FROM t',
            ]);

            await expect(read).rejects.toThrow(SchemaSnapshotError);
            await expect(read).rejects.toThrow('the snapshot does not read: job MV_RF$J_');
        }, 180_000);

        it('refuses a schema holding a materialized view log', async () => {
            const read = build(ORACLE_SCOPE, ['CREATE TABLE t (id NUMBER PRIMARY KEY)', 'CREATE MATERIALIZED VIEW LOG ON t']);

            await expect(read).rejects.toThrow(SchemaSnapshotError);
            await expect(read).rejects.toThrow('materialized view log MLOG$_T');
        });

        it('refuses a column named like a generated constraint name', async () => {
            const read = build(ORACLE_SCOPE, [
                'CREATE TABLE p (a NUMBER CHECK (a > 0))',
                'DECLARE n VARCHAR2(128); BEGIN SELECT constraint_name INTO n FROM user_constraints WHERE table_name = \'P\'; ' +
                'EXECUTE IMMEDIATE \'CREATE TABLE q ("\' || n || \'" NUMBER)\'; END;',
            ]);

            await expect(read).rejects.toThrow(SchemaSnapshotError);
            await expect(read).rejects.toThrow('generated by the server and given by the user');
        });

        it('leaves the session as it was', async () => {
            await admin(ORACLE_SCOPE.drop, true);
            await admin(ORACLE_SCOPE.create, false);

            const dataSource = new DataSource(createIntegrationDataSourceOptions([], ORACLE_SCOPE.options));

            await dataSource.initialize();

            const queryRunner = dataSource.createQueryRunner();
            // of a table without rows: the insert below changes the segment of t
            const ddl = async () => String(Object.values((await queryRunner.query('SELECT DBMS_METADATA.GET_DDL(\'TABLE\', \'U\') FROM dual'))[0])[0]);
            const count = async () => Number(Object.values((await queryRunner.query('SELECT COUNT(*) FROM t'))[0])[0]);

            try {
                await queryRunner.query('CREATE TABLE t (id NUMBER PRIMARY KEY)');
                await queryRunner.query('CREATE TABLE u (id NUMBER PRIMARY KEY)');

                const before = await ddl();

                await queryRunner.startTransaction();
                await queryRunner.query('INSERT INTO t (id) VALUES (1)');

                const snapshot = await getSchemaSnapshot(dataSource, { queryRunner });

                expect(snapshot.objects).toContainEqual({
                    kind: 'column',
                    table: 'T',
                    name: 'ID',
                    definition: 'NUMBER',
                });
                // the transforms are back to their defaults (with segment attributes and the tablespace)
                expect(before).toContain('TABLESPACE');
                expect(await ddl()).toBe(before);
                expect(queryRunner.isTransactionActive).toBe(true);
                // neither committed nor rolled back: the row is there until the rollback
                expect(await count()).toBe(1);

                await queryRunner.rollbackTransaction();

                expect(await count()).toBe(0);
            } finally {
                try {
                    await queryRunner.release();
                } finally {
                    await dataSource.destroy();
                }
            }
        });
    });
});
