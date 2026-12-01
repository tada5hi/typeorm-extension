import type { QueryRunner } from 'typeorm';
import { describe, expect, it } from 'vitest';
import { SchemaSnapshotError } from '../../../../../src';
import { readMssqlSnapshot } from '../../../../../src/database/schema/snapshot/mssql/module';
import { MSSQL_VERSION_STATEMENT, buildMssqlStatements } from '../../../../../src/database/schema/snapshot/mssql/statements';
import { READERS } from '../../../../../src/database/schema/snapshot/readers';

type Row = Record<string, unknown>;

type Statements = ReturnType<typeof buildMssqlStatements>;

type Recorded = Partial<Record<keyof Statements, Row[]>>;

/**
 * A query runner answering each catalogue statement with recorded rows (as SQL Server 2022
 * returned them), and refusing a statement it does not know or one not bound to the schema.
 */
function createQueryRunner(recorded: Recorded, version: number, log: string[]): QueryRunner {
    const statements = buildMssqlStatements('app', version);

    return {
        connection: { options: { type: 'mssql' } },
        async query(query: string, parameters: unknown[]) {
            log.push(query);

            if (query === MSSQL_VERSION_STATEMENT.query) {
                return [{ version }];
            }

            const key = (Object.keys(statements) as (keyof Statements)[]).find((name) => statements[name].query === query);

            if (!key || parameters?.[0] !== 'app') {
                throw new Error(`unexpected statement: ${query}`);
            }

            return recorded[key] ?? (key === 'visibility' ? [{ visible: 1 }] : []);
        },
    } as unknown as QueryRunner;
}

function read(recorded: Recorded, version = 16, log: string[] = []) {
    return readMssqlSnapshot({
        queryRunner: createQueryRunner(recorded, version, log),
        schema: 'app',
        isExcluded: (table) => table === 'legacy',
    });
}

function object(kind: string, table: string | null, name: string, definition: string) {
    return {
        kind,
        table,
        name,
        definition,
    };
}

function table(name: string, row: Row = {}): Row {
    return {
        name,
        temporal: 0,
        lockEscalation: 'TABLE',
        historySchema: null,
        historyName: null,
        historyGenerated: 0,
        changeTracking: null,
        retention: null,
        retentionUnit: null,
        period: null,
        ...row,
    };
}

function column(tableName: string, name: string, row: Row = {}): Row {
    return {
        table: tableName,
        name,
        type: 'int',
        alias: false,
        maxLength: 4,
        precision: 10,
        scale: 0,
        nullable: true,
        collation: null,
        seed: null,
        increment: null,
        identityNotForReplication: null,
        isComputed: false,
        computed: null,
        persisted: null,
        sparse: false,
        columnSet: false,
        filestream: false,
        rowguidcol: false,
        generatedAlways: 0,
        hidden: false,
        mask: null,
        default: null,
        defaultId: null,
        defaultName: null,
        unpadded: 0,
        encryption: null,
        xmlCollection: 0,
        rule: 0,
        boundDefault: 0,
        ...row,
    };
}

function index(tableName: string, name: string, row: Row = {}): Row {
    return {
        table: tableName,
        name,
        type: 'NONCLUSTERED',
        unique: false,
        constraint: null,
        systemNamed: null,
        constraintId: null,
        keys: '[a]',
        included: null,
        order: null,
        hasFilter: false,
        filter: null,
        ignoreDupKey: false,
        rowLocks: true,
        pageLocks: true,
        sequentialKey: false,
        disabled: false,
        ...row,
    };
}

function module(type: string, name: string, definition: string | null, row: Row = {}): Row {
    return {
        type,
        name,
        table: null,
        definition,
        ansiNulls: true,
        quotedIdentifier: true,
        disabled: null,
        order: null,
        ...row,
    };
}

function aliasType(name: string, row: Row = {}): Row {
    return {
        name,
        type: 'int',
        maxLength: 4,
        precision: 10,
        scale: 0,
        nullable: true,
        collation: null,
        rule: 0,
        boundDefault: 0,
        ...row,
    };
}

const DATETIME2 = {
    type: 'datetime2',
    maxLength: 8,
    precision: 27,
    scale: 7,
    nullable: false,
};

describe('database/schema/snapshot/mssql', () => {
    it('is the mssql reader', () => {
        expect(READERS.mssql).toBe(readMssqlSnapshot);
    });

    it('binds the schema to every statement', () => {
        for (const statement of Object.values(buildMssqlStatements('a]b\'c', 16))) {
            expect(statement.query).not.toContain('a]b');
            expect(statement.parameters).toEqual(['a]b\'c']);
        }

        expect(MSSQL_VERSION_STATEMENT.parameters).toEqual([]);
    });

    it('reads the catalogue columns of the server version only', () => {
        expect(buildMssqlStatements('app', 16).indexes.query).toContain('column_store_order_ordinal');
        expect(buildMssqlStatements('app', 15).indexes.query).not.toContain('column_store_order_ordinal');
        expect(buildMssqlStatements('app', 15).indexes.query).toContain('optimize_for_sequential_key');
        expect(buildMssqlStatements('app', 14).indexes.query).not.toContain('optimize_for_sequential_key');
    });

    it('refuses a server older than SQL Server 2017', async () => {
        const log: string[] = [];
        const snapshot = read({}, 13, log);

        await expect(snapshot).rejects.toThrow(SchemaSnapshotError);
        await expect(snapshot).rejects.toThrow('SQL Server 2017');
        expect(log).toEqual([MSSQL_VERSION_STATEMENT.query]);
    });

    it('snapshots an empty schema', async () => {
        expect(await read({})).toEqual([]);
    });

    it('reads tables with system versioning, change tracking and lock escalation', async () => {
        expect(await read({
            tables: [
                table('doc', {
                    temporal: 2,
                    historyName: 'doc_history',
                    retention: 6,
                    retentionUnit: 'MONTH',
                    period: '[s], [e]',
                }),
                table('doc_history', { temporal: 1 }),
                table('archive', {
                    temporal: 2,
                    historySchema: 'other',
                    historyName: 'a]h',
                    retention: -1,
                    changeTracking: true,
                    lockEscalation: 'AUTO',
                }),
                table('plain', { changeTracking: false }),
            ],
        })).toEqual([
            object(
                'table',
                null,
                'doc',
                'PERIOD FOR SYSTEM_TIME ([s], [e]) SYSTEM_VERSIONING = ON (HISTORY_TABLE = [doc_history], HISTORY_RETENTION_PERIOD = 6 MONTH)',
            ),
            object('table', null, 'doc_history', ''),
            object(
                'table',
                null,
                'archive',
                'SYSTEM_VERSIONING = ON (HISTORY_TABLE = [other].[a]]h], HISTORY_RETENTION_PERIOD = INFINITE) ' +
                'CHANGE_TRACKING = ON (TRACK_COLUMNS_UPDATED = ON) LOCK_ESCALATION = AUTO',
            ),
            object('table', null, 'plain', 'CHANGE_TRACKING = ON (TRACK_COLUMNS_UPDATED = OFF)'),
        ]);
    });

    it('names a history table the server named after its table', async () => {
        const generated = 'MSSQL_TemporalHistoryFor_1141579105';

        expect(await read({
            tables: [
                table('doc', {
                    temporal: 2,
                    historyName: generated,
                    historyGenerated: 1,
                    retention: -1,
                }),
                table(generated, { temporal: 1 }),
                table(generated.replace('1141579105', '7')),
            ],
            columns: [column(generated, 'id'), column('t', generated)],
            indexes: [index(generated, `ix_${generated}`, { type: 'CLUSTERED', keys: '[e], [s]' })],
            comments: [{
                table: generated,
                name: `index.ix_${generated}`,
                definition: 'archive',
            }],
        })).toEqual([
            object('table', null, 'doc', 'SYSTEM_VERSIONING = ON (HISTORY_TABLE = [#history(doc)], HISTORY_RETENTION_PERIOD = INFINITE)'),
            object('table', null, '#history(doc)', ''),
            // a name like the generated one elsewhere stays as it is
            object('table', null, generated.replace('1141579105', '7'), ''),
            object('column', '#history(doc)', 'id', 'int NULL'),
            object('column', 't', generated, 'int NULL'),
            object('index', '#history(doc)', 'ix_#history(doc)', 'CLUSTERED INDEX ([e], [s])'),
            object('comment', '#history(doc)', 'index.ix_#history(doc)', 'archive'),
        ]);
    });

    it('reads columns of tables and views', async () => {
        expect(await read({
            columns: [
                column('doc', 's', {
                    ...DATETIME2,
                    generatedAlways: 1,
                    hidden: true,
                }),
                column('doc', 'e', { ...DATETIME2, generatedAlways: 2 }),
                column('t', 'id', {
                    nullable: false,
                    seed: '10',
                    increment: '5',
                    identityNotForReplication: true,
                }),
                column('t', 'name', {
                    type: 'nvarchar',
                    maxLength: 40,
                    collation: 'Latin1_General_BIN',
                    default: '(N\'x\')',
                }),
                column('t', 'body', {
                    type: 'varchar',
                    maxLength: -1,
                    collation: 'SQL_Latin1_General_CP1_CI_AS',
                    unpadded: 1,
                    mask: 'default()',
                }),
                column('t', 'price', {
                    type: 'decimal',
                    maxLength: 9,
                    precision: 10,
                    scale: 2,
                    nullable: false,
                    defaultName: '[t_price]',
                    default: '((0))',
                }),
                column('t', 'code', {
                    type: '[other].[code]',
                    alias: true,
                    maxLength: 20,
                }),
                column('t', 'v', { computed: '([id]+(1))', persisted: true }),
                column('t', 'g', {
                    type: 'uniqueidentifier',
                    maxLength: 16,
                    rowguidcol: true,
                }),
                column('t', 'sp', { sparse: true }),
                column('t', 'cs', {
                    type: 'xml',
                    maxLength: -1,
                    columnSet: true,
                }),
                column('t', 'at', {
                    type: 'time',
                    maxLength: 5,
                    scale: 3,
                }),
                column('t', 'bin', { type: 'binary', maxLength: 16 }),
                column('names', 'name', { type: 'nvarchar', maxLength: 40 }),
            ],
        })).toEqual([
            object('column', 'doc', 's', 'datetime2(7) GENERATED ALWAYS AS ROW START HIDDEN NOT NULL'),
            object('column', 'doc', 'e', 'datetime2(7) GENERATED ALWAYS AS ROW END NOT NULL'),
            object('column', 't', 'id', 'int IDENTITY(10, 5) NOT FOR REPLICATION NOT NULL'),
            object('column', 't', 'name', 'nvarchar(20) COLLATE Latin1_General_BIN NULL DEFAULT (N\'x\')'),
            object('column', 't', 'body', 'varchar(max) COLLATE SQL_Latin1_General_CP1_CI_AS ANSI_PADDING OFF MASKED WITH (FUNCTION = default()) NULL'),
            object('column', 't', 'price', 'decimal(10, 2) NOT NULL CONSTRAINT [t_price] DEFAULT ((0))'),
            object('column', 't', 'code', '[other].[code] NULL'),
            object('column', 't', 'v', 'int AS ([id]+(1)) PERSISTED NULL'),
            object('column', 't', 'g', 'uniqueidentifier ROWGUIDCOL NULL'),
            object('column', 't', 'sp', 'int SPARSE NULL'),
            object('column', 't', 'cs', 'xml COLUMN_SET FOR ALL_SPARSE_COLUMNS NULL'),
            object('column', 't', 'at', 'time(3) NULL'),
            object('column', 't', 'bin', 'binary(16) NULL'),
            object('column', 'names', 'name', 'nvarchar(20) NULL'),
        ]);
    });

    it('reads check constraints and foreign keys, named # when the server named them', async () => {
        expect(await read({
            constraints: [
                {
                    table: 't',
                    name: null,
                    definition: 'CHECK (([id]>(0)))',
                },
                {
                    table: 't',
                    name: 't_role',
                    definition: 'FOREIGN KEY ([role_id]) REFERENCES [role] ([id]) ON DELETE CASCADE ON UPDATE NO ACTION',
                },
            ],
        })).toEqual([
            object('constraint', 't', '#', 'CHECK (([id]>(0)))'),
            object('constraint', 't', 't_role', 'FOREIGN KEY ([role_id]) REFERENCES [role] ([id]) ON DELETE CASCADE ON UPDATE NO ACTION'),
        ]);
    });

    it('reads key constraints and indexes', async () => {
        expect(await read({
            indexes: [
                index('t', 'PK__t__3213E83F36062480', {
                    type: 'CLUSTERED',
                    unique: true,
                    constraint: 'PK',
                    systemNamed: true,
                    keys: '[id] DESC',
                }),
                index('t', 't_name', {
                    unique: true,
                    constraint: 'UQ',
                    systemNamed: false,
                    keys: '[name]',
                    ignoreDupKey: true,
                }),
                index('t', 't_filtered', {
                    keys: '[name], [id] DESC',
                    included: '[body], [code]',
                    filter: '([name] IS NOT NULL)',
                    pageLocks: false,
                    sequentialKey: true,
                    disabled: true,
                }),
                index('t', 't_cs', {
                    type: 'CLUSTERED COLUMNSTORE',
                    keys: null,
                    included: '[id], [name]',
                    order: '[name]',
                    rowLocks: false,
                    pageLocks: false,
                }),
            ],
        })).toEqual([
            object('constraint', 't', '#', 'PRIMARY KEY CLUSTERED ([id] DESC)'),
            object('constraint', 't', 't_name', 'UNIQUE NONCLUSTERED ([name]) IGNORE_DUP_KEY = ON'),
            object(
                'index',
                't',
                't_filtered',
                'NONCLUSTERED INDEX ([name], [id] DESC) INCLUDE ([body], [code]) WHERE ([name] IS NOT NULL) ' +
                'ALLOW_PAGE_LOCKS = OFF OPTIMIZE_FOR_SEQUENTIAL_KEY = ON DISABLED',
            ),
            object('index', 't', 't_cs', 'CLUSTERED COLUMNSTORE INDEX ([id], [name]) ORDER ([name]) ALLOW_ROW_LOCKS = OFF ALLOW_PAGE_LOCKS = OFF'),
        ]);
    });

    it('reads views, triggers and routines by their text', async () => {
        expect(await read({
            modules: [
                module('V', 'names', 'CREATE VIEW names\r\n  AS SELECT name  FROM t WHERE name <> N\'a  b\';\r\n'),
                module('TR', 't_touch', 'CREATE TRIGGER t_touch ON t\n  AFTER INSERT AS SET NOCOUNT ON', {
                    table: 't',
                    disabled: true,
                    order: 'INSERT FIRST',
                }),
                module('P', 'clear', 'CREATE PROCEDURE clear AS DELETE FROM t', { ansiNulls: false, quotedIdentifier: false }),
                module('FN', 'plus', 'CREATE FUNCTION plus(@x int) RETURNS int AS BEGIN RETURN @x + 1 END'),
            ],
        })).toEqual([
            object('view', null, 'names', 'CREATE VIEW names AS SELECT name FROM t WHERE name <> N\'a  b\';'),
            object('trigger', 't', 't_touch', 'CREATE TRIGGER t_touch ON t AFTER INSERT AS SET NOCOUNT ON DISABLED INSERT FIRST'),
            object('routine', null, 'clear', 'CREATE PROCEDURE clear AS DELETE FROM t ANSI_NULLS OFF QUOTED_IDENTIFIER OFF'),
            object('routine', null, 'plus', 'CREATE FUNCTION plus(@x int) RETURNS int AS BEGIN RETURN @x + 1 END'),
        ]);
    });

    it('reads sequences and alias types', async () => {
        expect(await read({
            sequences: [{ name: 'counter', definition: 'AS bigint START WITH 10 INCREMENT BY 5 MINVALUE 1 MAXVALUE 100 NO CYCLE CACHE 10' }],
            types: [
                aliasType('code', {
                    type: 'nvarchar',
                    maxLength: 20,
                    collation: 'Latin1_General_BIN',
                    nullable: false,
                }),
                aliasType('amount', {
                    type: 'numeric',
                    maxLength: 9,
                    precision: 12,
                    scale: 4,
                }),
            ],
        })).toEqual([
            object('sequence', null, 'counter', 'AS bigint START WITH 10 INCREMENT BY 5 MINVALUE 1 MAXVALUE 100 NO CYCLE CACHE 10'),
            object('type', null, 'code', 'nvarchar(10) COLLATE Latin1_General_BIN NOT NULL'),
            object('type', null, 'amount', 'numeric(12, 4)'),
        ]);
    });

    it('reads comments as they are', async () => {
        const comments = [
            {
                table: 't',
                name: 'table',
                definition: 'things',
            },
            {
                table: 't',
                name: 'column.name',
                definition: 'the name',
            },
            {
                table: null,
                name: 'routine.[plus].parameter.@x',
                definition: 'the input',
            },
        ];

        expect(await read({ comments })).toEqual(comments.map((row) => object('comment', row.table, row.name, row.definition)));
    });

    it('leaves out what belongs to an excluded table, its history table too', async () => {
        expect(await read({
            tables: [
                table('legacy', {
                    temporal: 2,
                    historyName: 'legacy_archive',
                    retention: -1,
                }),
                table('legacy_archive', { temporal: 1 }),
                table('kept'),
            ],
            columns: [column('legacy', 'id'), column('legacy_archive', 'id')],
            constraints: [
                {
                    table: 'kept',
                    name: 'kept_legacy',
                    definition: 'FOREIGN KEY ([legacy_id]) REFERENCES [legacy] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION',
                },
                {
                    table: 'legacy',
                    name: 'legacy_n',
                    definition: 'CHECK (([n]>(0)))',
                },
            ],
            indexes: [index('legacy', 'legacy_n_index'), index('legacy_archive', 'ix_legacy_archive')],
            modules: [
                module('V', 'legacy', 'CREATE VIEW legacy AS SELECT 1 AS x'),
                module('TR', 'legacy_bump', 'CREATE TRIGGER legacy_bump ON legacy AFTER INSERT AS SET NOCOUNT ON', { table: 'legacy' }),
                // a routine is no table: one named like an excluded table stays
                module('P', 'legacy', 'CREATE PROCEDURE legacy AS SELECT 1'),
            ],
            comments: [
                {
                    table: 'legacy',
                    name: 'column.id',
                    definition: 'gone',
                },
                {
                    table: 'legacy',
                    name: 'trigger.legacy_bump',
                    definition: 'gone',
                },
            ],
        })).toEqual([
            object('table', null, 'kept', ''),
            // a foreign key of a kept table to an excluded one stays
            object('constraint', 'kept', 'kept_legacy', 'FOREIGN KEY ([legacy_id]) REFERENCES [legacy] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION'),
            object('routine', null, 'legacy', 'CREATE PROCEDURE legacy AS SELECT 1'),
        ]);
    });

    it('refuses a schema holding objects it does not read', async () => {
        const log: string[] = [];
        const snapshot = read({
            unread: [
                { kind: 'synonym', name: 'alias' },
                { kind: 'partitioned table', name: 'log' },
            ],
        }, 16, log);

        await expect(snapshot).rejects.toThrow(SchemaSnapshotError);
        await expect(snapshot).rejects.toThrow('synonym alias, partitioned table log');
        // nothing is read after the refusal
        expect(log).toHaveLength(3);
    });

    it.each([0, null])('refuses a user without VIEW DEFINITION on the schema (%s), before reading', async (visible) => {
        const log: string[] = [];
        const snapshot = read({ visibility: [{ visible }] }, 16, log);

        await expect(snapshot).rejects.toThrow(SchemaSnapshotError);
        await expect(snapshot).rejects.toThrow('VIEW DEFINITION on the schema app');
        expect(log).toEqual([MSSQL_VERSION_STATEMENT.query, buildMssqlStatements('app', 16).visibility.query]);
    });

    it.each([
        ['a computed column', { columns: [column('t', 'a', { isComputed: true, computed: null })] }, 'the column t.a'],
        ['a default', { columns: [column('t', 'a', { defaultId: 7, default: null })] }, 'the column t.a'],
        ['a check constraint', {
            constraints: [{
                table: 't',
                name: 't_a',
                id: 7,
                hidden: 1,
                definition: 'CHECK ()',
            }],
        }, 'a check constraint of t'],
        ['a filtered index', { indexes: [index('t', 't_a', { hasFilter: true, filter: null })] }, 'the index t.t_a'],
        ['a module', { modules: [module('V', 'v', null)] }, 'the text of v'],
    ])('refuses %s whose definition is hidden', async (_, recorded, what) => {
        const snapshot = read(recorded as Recorded);

        await expect(snapshot).rejects.toThrow(SchemaSnapshotError);
        await expect(snapshot).rejects.toThrow(what);
    });

    it('keys a comment on a constraint the server named by its definition', async () => {
        const comment = (name: string, constraintId: number, definition: string) => ({
            table: 't',
            name,
            definition,
            constraintId,
        });
        const objects = await read({
            columns: [column('t', 'd', { defaultId: 13, default: '((1))' })],
            constraints: [
                {
                    table: 't',
                    name: null,
                    id: 11,
                    hidden: 0,
                    definition: 'CHECK (([d]>(0)))',
                },
                {
                    table: 't',
                    name: 't_e',
                    id: 14,
                    hidden: 0,
                    definition: 'CHECK (([e]>(0)))',
                },
            ],
            indexes: [index('t', 'PK__t__3213E83F36062480', {
                type: 'CLUSTERED',
                unique: true,
                constraint: 'PK',
                systemNamed: true,
                constraintId: 12,
                keys: '[id]',
            })],
            comments: [
                comment('constraint.CK__t__d__5EBF139D', 11, 'positive'),
                comment('constraint.PK__t__3213E83F36062480', 12, 'the key'),
                comment('constraint.DF__t__d__5DCAEF64', 13, 'one'),
                comment('constraint.t_e', 14, 'named'),
            ],
        });

        expect(objects.filter((object) => object.kind === 'comment')).toEqual([
            object('comment', 't', 'constraint.# CHECK (([d]>(0)))', 'positive'),
            object('comment', 't', 'constraint.# PRIMARY KEY CLUSTERED ([id])', 'the key'),
            object('comment', 't', 'constraint.# DEFAULT ((1)) FOR [d]', 'one'),
            // a name the user gave is kept
            object('comment', 't', 'constraint.t_e', 'named'),
        ]);
    });

    it('aggregates column lists unbounded and knows a suffixed history table name', () => {
        const statements = buildMssqlStatements('app', 16);

        expect(statements.indexes.query).toContain('STRING_AGG(CAST(QUOTENAME(c.name) + ');
        expect(statements.indexes.query).not.toContain('STRING_AGG(QUOTENAME');
        expect(statements.constraints.query).not.toContain('STRING_AGG(QUOTENAME');
        expect(statements.tables.query).toContain('h.name LIKE CONCAT(\'MSSQL[_]TemporalHistoryFor[_]\', t.object_id, \'[_]%\')');
    });

    it('refuses an encrypted module', async () => {
        await expect(read({ modules: [module('P', 'secret', null)] })).rejects.toThrow('the text of secret is encrypted');
    });

    it.each([
        ['an encrypted column', { encryption: 1 }],
        ['a typed xml column', { type: 'xml', xmlCollection: 65536 }],
        ['a ledger column', { generatedAlways: 5 }],
        ['a column bound to a rule', { rule: 1234 }],
        ['a column bound to a default object', { boundDefault: 1 }],
    ])('refuses %s', async (_, row) => {
        await expect(read({ columns: [column('t', 'a', row)] })).rejects.toThrow(SchemaSnapshotError);
    });

    it('refuses an alias type bound to a rule', async () => {
        const snapshot = read({ types: [aliasType('code', { rule: 1234 })] });

        await expect(snapshot).rejects.toThrow('the alias type code is bound to a rule or default object');
    });
});
