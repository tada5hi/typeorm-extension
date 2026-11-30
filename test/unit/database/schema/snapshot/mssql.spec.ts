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

            return recorded[key] ?? [];
        },
    } as unknown as QueryRunner;
}

function read(recorded: Recorded, version = 16, log: string[] = []) {
    return readMssqlSnapshot({
        queryRunner: createQueryRunner(recorded, version, log),
        schema: 'app',
        excluded: new Set(['legacy']),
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
        history: null,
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
        defaultName: null,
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
        keys: '[a]',
        included: null,
        order: null,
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

    it('normalizes catalogue rows into objects', async () => {
        const objects = await read({
            tables: [
                table('doc', {
                    temporal: 2,
                    history: '[doc_history]',
                    retention: 6,
                    retentionUnit: 'MONTH',
                    period: '[s], [e]',
                }),
                table('doc_history', { temporal: 1 }),
                table('archive', {
                    temporal: 2,
                    history: '[other].[archive_history]',
                    retention: -1,
                    lockEscalation: 'AUTO',
                }),
            ],
            columns: [
                column('doc', 'id', { nullable: false }),
                column('doc', 's', {
                    type: 'datetime2',
                    maxLength: 8,
                    precision: 27,
                    scale: 7,
                    nullable: false,
                    generatedAlways: 1,
                    hidden: true,
                }),
                column('doc', 'e', {
                    type: 'datetime2',
                    maxLength: 8,
                    precision: 27,
                    scale: 7,
                    nullable: false,
                    generatedAlways: 2,
                }),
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
                    filestream: false,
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
                column('legacy', 'id'),
            ],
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
                index('legacy', 'legacy_n_index'),
            ],
            modules: [
                module('V', 'names', 'CREATE VIEW names\r\n  AS SELECT name  FROM t WHERE name <> N\'a  b\';\r\n'),
                module('V', 'legacy', 'CREATE VIEW legacy AS SELECT 1 AS x'),
                module('TR', 't_touch', 'CREATE TRIGGER t_touch ON t\n  AFTER INSERT AS SET NOCOUNT ON', {
                    table: 't',
                    disabled: true,
                    order: 'INSERT FIRST',
                }),
                module('TR', 'legacy_bump', 'CREATE TRIGGER legacy_bump ON legacy AFTER INSERT AS SET NOCOUNT ON', {
                    table: 'legacy',
                    disabled: false,
                }),
                module('P', 'clear', 'CREATE PROCEDURE clear AS DELETE FROM t', { ansiNulls: false, quotedIdentifier: false }),
                module('FN', 'plus', 'CREATE FUNCTION plus(@x int) RETURNS int AS BEGIN RETURN @x + 1 END'),
            ],
            sequences: [
                { name: 'counter', definition: 'AS bigint START WITH 10 INCREMENT BY 5 MINVALUE 1 MAXVALUE 100 NO CYCLE CACHE 10' },
            ],
            types: [
                {
                    name: 'code',
                    type: 'nvarchar',
                    maxLength: 20,
                    precision: 0,
                    scale: 0,
                    nullable: false,
                    rule: 0,
                    boundDefault: 0,
                },
                {
                    name: 'amount',
                    type: 'numeric',
                    maxLength: 9,
                    precision: 12,
                    scale: 4,
                    nullable: true,
                    rule: 0,
                    boundDefault: 0,
                },
            ],
            comments: [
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
                    table: 't',
                    name: 'index.t_filtered',
                    definition: 'by name',
                },
                {
                    table: null,
                    name: 'routine.[plus].parameter.@x',
                    definition: 'the input',
                },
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
        });

        expect(objects).toEqual([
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
                'SYSTEM_VERSIONING = ON (HISTORY_TABLE = [other].[archive_history], HISTORY_RETENTION_PERIOD = INFINITE) LOCK_ESCALATION = AUTO',
            ),
            object('column', 'doc', 'id', 'int NOT NULL'),
            object('column', 'doc', 's', 'datetime2(7) GENERATED ALWAYS AS ROW START HIDDEN NOT NULL'),
            object('column', 'doc', 'e', 'datetime2(7) GENERATED ALWAYS AS ROW END NOT NULL'),
            object('column', 't', 'id', 'int IDENTITY(10, 5) NOT FOR REPLICATION NOT NULL'),
            object('column', 't', 'name', 'nvarchar(20) COLLATE Latin1_General_BIN NULL DEFAULT (N\'x\')'),
            object('column', 't', 'body', 'varchar(max) MASKED WITH (FUNCTION = default()) NULL'),
            object('column', 't', 'price', 'decimal(10, 2) NOT NULL CONSTRAINT [t_price] DEFAULT ((0))'),
            object('column', 't', 'code', '[other].[code] NULL'),
            object('column', 't', 'v', 'int AS ([id]+(1)) PERSISTED NULL'),
            object('column', 't', 'g', 'uniqueidentifier ROWGUIDCOL NULL'),
            object('column', 't', 'sp', 'int SPARSE NULL'),
            object('column', 't', 'cs', 'xml COLUMN_SET FOR ALL_SPARSE_COLUMNS NULL'),
            object('column', 't', 'at', 'time(3) NULL'),
            object('column', 't', 'bin', 'binary(16) NULL'),
            object('constraint', 't', '#', 'CHECK (([id]>(0)))'),
            object('constraint', 't', 't_role', 'FOREIGN KEY ([role_id]) REFERENCES [role] ([id]) ON DELETE CASCADE ON UPDATE NO ACTION'),
            // a foreign key of a kept table to an excluded one stays
            object('constraint', 'kept', 'kept_legacy', 'FOREIGN KEY ([legacy_id]) REFERENCES [legacy] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION'),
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
            object('view', null, 'names', 'CREATE VIEW names AS SELECT name FROM t WHERE name <> N\'a  b\';'),
            object('trigger', 't', 't_touch', 'CREATE TRIGGER t_touch ON t AFTER INSERT AS SET NOCOUNT ON DISABLED INSERT FIRST'),
            object('routine', null, 'clear', 'CREATE PROCEDURE clear AS DELETE FROM t ANSI_NULLS OFF QUOTED_IDENTIFIER OFF'),
            object('routine', null, 'plus', 'CREATE FUNCTION plus(@x int) RETURNS int AS BEGIN RETURN @x + 1 END'),
            object('sequence', null, 'counter', 'AS bigint START WITH 10 INCREMENT BY 5 MINVALUE 1 MAXVALUE 100 NO CYCLE CACHE 10'),
            object('type', null, 'code', 'nvarchar(10) NOT NULL'),
            object('type', null, 'amount', 'numeric(12, 4)'),
            object('comment', 't', 'table', 'things'),
            object('comment', 't', 'column.name', 'the name'),
            object('comment', 't', 'index.t_filtered', 'by name'),
            object('comment', null, 'routine.[plus].parameter.@x', 'the input'),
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
        expect(log).toHaveLength(2);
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
        const snapshot = read({
            types: [{
                name: 'code',
                type: 'int',
                maxLength: 4,
                precision: 10,
                scale: 0,
                nullable: true,
                rule: 1234,
                boundDefault: 0,
            }],
        });

        await expect(snapshot).rejects.toThrow('the alias type code is bound to a rule or default object');
    });
});
