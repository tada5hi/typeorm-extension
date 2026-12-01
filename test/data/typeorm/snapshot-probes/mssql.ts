import type { SchemaSnapshotObjectKind } from '../../../../src';
import type { SnapshotProbe } from './types';

/**
 * An `MS_Description` on an object of `schema` (`level1`, e.g. `['TABLE', 't']`) or on one of
 * its columns, indexes, constraints or triggers (`level2`, e.g. `['COLUMN', 'a']`).
 */
export function mssqlComment(schema: string, value: string, level1: [string, string], level2?: [string, string]): string {
    const literal = (text: string) => `N'${text.replaceAll('\'', '\'\'')}'`;
    const levels = [['SCHEMA', schema], level1, ...(level2 ? [level2] : [])]
        .map(([type, name], i) => `@level${i}type = ${literal(type)}, @level${i}name = ${literal(name)}`);

    return `EXEC sp_addextendedproperty @name = N'MS_Description', @value = ${literal(value)}, ${levels.join(', ')}`;
}

/**
 * One of each object kind the mssql reader reads, in `schema`. Every name is qualified with it,
 * so the same script run in two schemas differs only in the qualifiers the reader has to strip.
 */
export function mssqlSchemaScript(schema = 'dbo'): string[] {
    const q = `${schema}.`;

    return [
        `CREATE TYPE ${q}code FROM nvarchar(10) NOT NULL`,
        `CREATE SEQUENCE ${q}counter AS bigint START WITH 10 INCREMENT BY 5`,
        `CREATE FUNCTION ${q}plus(@x int) RETURNS int WITH SCHEMABINDING AS BEGIN RETURN @x + 1 END`,
        `CREATE TABLE ${q}role (id int IDENTITY(1, 1) CONSTRAINT role_pk PRIMARY KEY, name nvarchar(20) NOT NULL UNIQUE, code ${q}code)`,
        `CREATE TABLE ${q}[user] (id int NOT NULL PRIMARY KEY NONCLUSTERED, role_id int REFERENCES ${q}role (id) ON DELETE CASCADE, ` +
        `name varchar(20) COLLATE Latin1_General_BIN DEFAULT 'x', n bigint CONSTRAINT user_n DEFAULT (NEXT VALUE FOR ${q}counter), ` +
        `v AS (id + 1) PERSISTED, w AS (${q}plus(id)), g uniqueidentifier ROWGUIDCOL DEFAULT NEWID(), CHECK (id > 0), CONSTRAINT user_name_check CHECK (name <> ''))`,
        `CREATE INDEX user_name ON ${q}[user] (name DESC, n) INCLUDE (role_id) WHERE name IS NOT NULL`,
        `CREATE TABLE ${q}doc (id int PRIMARY KEY, s datetime2 GENERATED ALWAYS AS ROW START HIDDEN, ` +
        'e datetime2 GENERATED ALWAYS AS ROW END HIDDEN, PERIOD FOR SYSTEM_TIME (s, e)) ' +
        `WITH (SYSTEM_VERSIONING = ON (HISTORY_TABLE = ${q}doc_history))`,
        `CREATE VIEW ${q}names AS SELECT name FROM ${q}role WHERE id > 1 AND name <> N'it''s  x'`,
        `CREATE TRIGGER ${q}user_touch ON ${q}[user] AFTER INSERT AS SET NOCOUNT ON`,
        `CREATE PROCEDURE ${q}clear AS DELETE FROM ${q}[user] WHERE id > 0`,
        mssqlComment(schema, 'roles', ['TABLE', 'role']),
        mssqlComment(schema, 'the name', ['TABLE', 'role'], ['COLUMN', 'name']),
        mssqlComment(schema, 'adds one', ['FUNCTION', 'plus']),
    ];
}

function differ(name: string, kind: SchemaSnapshotObjectKind, a: string[], b: string[]): SnapshotProbe {
    return {
        name,
        a,
        b,
        equal: false,
        kind,
    };
}

function column(name: string, a: string, b: string): SnapshotProbe {
    return differ(name, 'column', [`CREATE TABLE t (id int PRIMARY KEY, ${a})`], [`CREATE TABLE t (id int PRIMARY KEY, ${b})`]);
}

const T = 'CREATE TABLE t (a int NOT NULL, b int, c int)';
const P = 'CREATE TABLE p (id int PRIMARY KEY, k int NOT NULL)';
const EXT = ['CREATE SCHEMA ext', 'CREATE TABLE ext.p (id int PRIMARY KEY)'];
const TEMPORAL = 'CREATE TABLE doc (id int PRIMARY KEY, s datetime2 GENERATED ALWAYS AS ROW START, ' +
    'e datetime2 GENERATED ALWAYS AS ROW END, PERIOD FOR SYSTEM_TIME (s, e))';
const TRACKED = ['ALTER DATABASE CURRENT SET CHANGE_TRACKING = ON', 'CREATE TABLE t (a int PRIMARY KEY)'];
const SYSTEM_NAMED = [
    'CREATE TABLE p (id int PRIMARY KEY, u int UNIQUE, d int DEFAULT 1 CHECK (d > 0), e int CHECK (e > 0), x int REFERENCES p (id))',
    'CREATE TABLE q (id int PRIMARY KEY, p_id int FOREIGN KEY REFERENCES p (id), CHECK (id > p_id))',
];

/**
 * A comment on each constraint of table `q`, under the name the server generated: `value`
 * reads the comment (`o`: the constraint's `sys.objects` row, `k`: its
 * `sys.check_constraints` row, if any).
 */
function commentConstraints(value: string): string {
    return 'DECLARE @t sysname, @k sysname, @c nvarchar(20); DECLARE k CURSOR FOR SELECT OBJECT_NAME(o.parent_object_id), o.name, ' +
        `${value} FROM sys.objects o LEFT JOIN sys.check_constraints k ON k.object_id = o.object_id ` +
        'WHERE o.type IN (\'PK\', \'UQ\', \'F\', \'C\', \'D\') AND o.parent_object_id = OBJECT_ID(\'q\'); ' +
        'OPEN k; FETCH k INTO @t, @k, @c; WHILE @@FETCH_STATUS = 0 BEGIN EXEC sp_addextendedproperty @name = N\'MS_Description\', ' +
        '@value = @c, @level0type = N\'SCHEMA\', @level0name = N\'dbo\', @level1type = N\'TABLE\', @level1name = @t, ' +
        '@level2type = N\'CONSTRAINT\', @level2name = @k; FETCH k INTO @t, @k, @c; END; CLOSE k; DEALLOCATE k';
}

const TWO_CHECKS = 'CREATE TABLE q (a int CHECK (a > 0), b int CHECK (b > 0))';
/**
 * A table with 45 columns of 100 characters each, all included in an index: the list is longer
 * than 4000 characters.
 */
const LONG_NAMES = Array.from({ length: 45 }, (_, i) => `c${String(i).padStart(2, '0')}${'x'.repeat(97)}`);
const LONG_INDEX = [
    `CREATE TABLE t (id int PRIMARY KEY, ${LONG_NAMES.map((name) => `${name} int`).join(', ')})`,
    `CREATE INDEX t_all ON t (id) INCLUDE (${LONG_NAMES.join(', ')})`,
];
const COLUMN_SET = 'CREATE TABLE t (id int PRIMARY KEY, a int SPARSE NULL, cs xml COLUMN_SET FOR ALL_SPARSE_COLUMNS)';
const DBO_NAME = 'CREATE TABLE t ([a dbo.b] int, CONSTRAINT c CHECK ([a dbo.b] > 0))';
const ODD = [
    'CREATE TABLE [a]]b] ([Col 1] int CONSTRAINT [Chk "1"] CHECK ([Col 1] > 0), [b.c] nvarchar(5), [ü ñ] int CONSTRAINT [d]]f] DEFAULT 1)',
    'CREATE INDEX [Idx.1] ON [a]]b] ([b.c]) INCLUDE ([ü ñ])',
    'CREATE VIEW [v ]]1] AS SELECT [b.c] AS [x.y] FROM [a]]b]',
    mssqlComment('dbo', 'odd', ['TABLE', 'a]b'], ['COLUMN', 'b.c']),
];

export const MSSQL_PROBES: SnapshotProbe[] = [
    {
        name: 'identical DDL twice',
        a: mssqlSchemaScript(),
        b: mssqlSchemaScript(),
        equal: true,
    },
    {
        name: 'system-named constraints built twice',
        a: SYSTEM_NAMED,
        b: SYSTEM_NAMED,
        equal: true,
    },
    {
        name: 'comments on system-named constraints, object ids shifted',
        a: [...SYSTEM_NAMED, commentConstraints('CONCAT(N\'on \', o.type)')],
        b: ['CREATE TABLE z (a int CHECK (a > 0))', 'DROP TABLE z', ...SYSTEM_NAMED, commentConstraints('CONCAT(N\'on \', o.type)')],
        equal: true,
    },
    // the same two comments, on the other check each
    differ(
        'comments on system-named checks swapped',
        'comment',
        [TWO_CHECKS, commentConstraints('CASE WHEN k.definition LIKE N\'%[[]a]%\' THEN N\'on a\' ELSE N\'on b\' END')],
        [TWO_CHECKS, commentConstraints('CASE WHEN k.definition LIKE N\'%[[]a]%\' THEN N\'on b\' ELSE N\'on a\' END')],
    ),
    {
        name: 'an index including many long column names',
        a: LONG_INDEX,
        b: LONG_INDEX,
        equal: true,
    },
    {
        name: 'column order swapped',
        a: ['CREATE TABLE t (a int, b nvarchar(5))'],
        b: ['CREATE TABLE t (b nvarchar(5), a int)'],
        equal: true,
    },
    {
        name: 'odd names',
        a: ODD,
        b: ODD,
        equal: true,
    },
    differ('odd names: a comment on another column', 'comment', [...ODD.slice(0, 3), mssqlComment('dbo', 'odd', ['TABLE', 'a]b'], ['COLUMN', 'Col 1'])], ODD),
    differ('system-named check expression', 'constraint', ['CREATE TABLE t (a int CHECK (a > 0))'], ['CREATE TABLE t (a int CHECK (a > 1))']),
    differ('system-named default', 'column', ['CREATE TABLE t (a int DEFAULT 1)'], ['CREATE TABLE t (a int DEFAULT 2)']),
    differ('system-named checks swapped between columns', 'constraint', ['CREATE TABLE t (a int CHECK (a > 0), b int CHECK (b > 1))'], [
        'CREATE TABLE t (a int CHECK (a > 1), b int CHECK (b > 0))',
    ]),
    differ('system-named foreign key target column', 'constraint', ['CREATE TABLE p (id int PRIMARY KEY, k int UNIQUE)', 'CREATE TABLE t (a int REFERENCES p (id))'], [
        'CREATE TABLE p (id int PRIMARY KEY, k int UNIQUE)',
        'CREATE TABLE t (a int REFERENCES p (k))',
    ]),
    differ('unique constraint DESC', 'constraint', ['CREATE TABLE t (a int, b int, CONSTRAINT u UNIQUE (a, b DESC))'], ['CREATE TABLE t (a int, b int, CONSTRAINT u UNIQUE (a, b))']),
    {
        name: 'column set built twice',
        a: [COLUMN_SET],
        b: [COLUMN_SET],
        equal: true,
    },
    {
        name: 'a bracketed name holding the own schema',
        a: [DBO_NAME],
        b: [DBO_NAME],
        equal: true,
    },
    // a literal is no qualifier, also when it names the own schema
    differ('own schema inside a literal', 'constraint', ['CREATE TABLE t ([it\'s] varchar(20), CONSTRAINT c CHECK ([it\'s] <> \'dbo.x\'))'], [
        'CREATE TABLE t ([it\'s] varchar(20), CONSTRAINT c CHECK ([it\'s] <> \'x\'))',
    ]),
    column('column type', 'a int', 'a bigint'),
    column('column length', 'a nvarchar(10)', 'a nvarchar(20)'),
    column('column length max', 'a varchar(8000)', 'a varchar(max)'),
    column('column precision', 'a decimal(10, 2)', 'a decimal(12, 2)'),
    column('column scale', 'a decimal(10, 2)', 'a decimal(10, 3)'),
    column('column fractional seconds', 'a datetime2(3)', 'a datetime2(7)'),
    column('column nullability', 'a int NOT NULL', 'a int NULL'),
    column('column collation', 'a varchar(10) COLLATE Latin1_General_BIN', 'a varchar(10)'),
    column('identity seed', 'a int IDENTITY(1, 1)', 'a int IDENTITY(10, 1)'),
    column('identity increment', 'a int IDENTITY(1, 1)', 'a int IDENTITY(1, 2)'),
    column('computed expression', 'a AS (id + 1)', 'a AS (id + 2)'),
    column('computed PERSISTED', 'a AS (id + 1) PERSISTED', 'a AS (id + 1)'),
    column('computed PERSISTED NOT NULL', 'a AS (id + 1) PERSISTED NOT NULL', 'a AS (id + 1) PERSISTED'),
    column('identity vs none', 'a int IDENTITY(1, 1)', 'a int NOT NULL'),
    column('sparse', 'a int SPARSE NULL', 'a int NULL'),
    column('masked', 'a varchar(10) MASKED WITH (FUNCTION = \'default()\')', 'a varchar(10)'),
    column('mask function', 'a varchar(10) MASKED WITH (FUNCTION = \'default()\')', 'a varchar(10) MASKED WITH (FUNCTION = \'email()\')'),
    column('rowguidcol', 'a uniqueidentifier ROWGUIDCOL', 'a uniqueidentifier'),
    column('default', 'a int CONSTRAINT t_a DEFAULT 1', 'a int CONSTRAINT t_a DEFAULT 2'),
    column('default constraint name', 'a int CONSTRAINT t_a DEFAULT 1', 'a int CONSTRAINT t_b DEFAULT 1'),
    column('user-named vs system-named default', 'a int CONSTRAINT t_a DEFAULT 1', 'a int DEFAULT 1'),
    differ('key order', 'index', [T, 'CREATE INDEX i ON t (a, b)'], [T, 'CREATE INDEX i ON t (b, a)']),
    differ('key DESC', 'index', [T, 'CREATE INDEX i ON t (a DESC)'], [T, 'CREATE INDEX i ON t (a)']),
    differ('primary key order', 'constraint', ['CREATE TABLE t (a int NOT NULL, b int NOT NULL, CONSTRAINT t_pk PRIMARY KEY (a, b))'], [
        'CREATE TABLE t (a int NOT NULL, b int NOT NULL, CONSTRAINT t_pk PRIMARY KEY (b, a))',
    ]),
    differ('clustered', 'index', [T, 'CREATE CLUSTERED INDEX i ON t (a)'], [T, 'CREATE NONCLUSTERED INDEX i ON t (a)']),
    differ('clustered primary key', 'constraint', ['CREATE TABLE t (a int CONSTRAINT t_pk PRIMARY KEY NONCLUSTERED)'], ['CREATE TABLE t (a int CONSTRAINT t_pk PRIMARY KEY)']),
    differ('unique index', 'index', [T, 'CREATE UNIQUE INDEX i ON t (a)'], [T, 'CREATE INDEX i ON t (a)']),
    differ('filtered index', 'index', [T, 'CREATE INDEX i ON t (a) WHERE b > 0'], [T, 'CREATE INDEX i ON t (a)']),
    differ('index filter', 'index', [T, 'CREATE INDEX i ON t (a) WHERE b > 0'], [T, 'CREATE INDEX i ON t (a) WHERE b > 1']),
    differ('INCLUDE set', 'index', [T, 'CREATE INDEX i ON t (a) INCLUDE (b)'], [T, 'CREATE INDEX i ON t (a) INCLUDE (b, c)']),
    {
        name: 'INCLUDE order does not count',
        a: [T, 'CREATE INDEX i ON t (a) INCLUDE (b, c)'],
        b: [T, 'CREATE INDEX i ON t (a) INCLUDE (c, b)'],
        equal: true,
    },
    differ('IGNORE_DUP_KEY', 'index', [T, 'CREATE UNIQUE INDEX i ON t (a) WITH (IGNORE_DUP_KEY = ON)'], [T, 'CREATE UNIQUE INDEX i ON t (a)']),
    differ('columnstore', 'index', [T, 'CREATE NONCLUSTERED COLUMNSTORE INDEX i ON t (a, b)'], [T, 'CREATE NONCLUSTERED COLUMNSTORE INDEX i ON t (a)']),
    differ('columnstore vs rowstore', 'index', [T, 'CREATE NONCLUSTERED COLUMNSTORE INDEX i ON t (a, b)'], [T, 'CREATE NONCLUSTERED INDEX i ON t (a, b)']),
    {
        name: 'columnstore built twice',
        a: [T, 'CREATE NONCLUSTERED COLUMNSTORE INDEX i ON t (b, a)'],
        b: [T, 'CREATE NONCLUSTERED COLUMNSTORE INDEX i ON t (b, a)'],
        equal: true,
    },
    differ('columnstore order', 'index', [T, 'CREATE CLUSTERED COLUMNSTORE INDEX i ON t ORDER (a)'], [T, 'CREATE CLUSTERED COLUMNSTORE INDEX i ON t ORDER (b)']),
    differ('check expression', 'constraint', [T, 'ALTER TABLE t ADD CONSTRAINT c CHECK (a > 0)'], [T, 'ALTER TABLE t ADD CONSTRAINT c CHECK (a > 1)']),
    differ('check NOCHECK', 'constraint', [T, 'ALTER TABLE t WITH NOCHECK ADD CONSTRAINT c CHECK (a > 0)'], [T, 'ALTER TABLE t ADD CONSTRAINT c CHECK (a > 0)']),
    differ('check disabled', 'constraint', [T, 'ALTER TABLE t ADD CONSTRAINT c CHECK (a > 0)', 'ALTER TABLE t NOCHECK CONSTRAINT c'], [
        T,
        'ALTER TABLE t ADD CONSTRAINT c CHECK (a > 0)',
    ]),
    differ('foreign key target schema', 'constraint', [...EXT, 'CREATE TABLE p (id int PRIMARY KEY)', 'CREATE TABLE t (a int CONSTRAINT f REFERENCES ext.p (id))'], [
        ...EXT,
        'CREATE TABLE p (id int PRIMARY KEY)',
        'CREATE TABLE t (a int CONSTRAINT f REFERENCES p (id))',
    ]),
    differ('foreign key columns', 'constraint', [P, 'CREATE TABLE t (a int, b int, CONSTRAINT f FOREIGN KEY (a) REFERENCES p (id))'], [
        P,
        'CREATE TABLE t (a int, b int, CONSTRAINT f FOREIGN KEY (b) REFERENCES p (id))',
    ]),
    differ('foreign key delete action', 'constraint', [P, 'CREATE TABLE t (a int CONSTRAINT f REFERENCES p (id) ON DELETE CASCADE)'], [
        P,
        'CREATE TABLE t (a int CONSTRAINT f REFERENCES p (id))',
    ]),
    differ('foreign key update action', 'constraint', [P, 'CREATE TABLE t (a int CONSTRAINT f REFERENCES p (id) ON UPDATE SET NULL)'], [
        P,
        'CREATE TABLE t (a int CONSTRAINT f REFERENCES p (id))',
    ]),
    differ('foreign key NOT FOR REPLICATION', 'constraint', [P, 'CREATE TABLE t (a int CONSTRAINT f REFERENCES p (id) NOT FOR REPLICATION)'], [
        P,
        'CREATE TABLE t (a int CONSTRAINT f REFERENCES p (id))',
    ]),
    differ('foreign key NOCHECK', 'constraint', [P, 'CREATE TABLE t (a int)', 'ALTER TABLE t WITH NOCHECK ADD CONSTRAINT f FOREIGN KEY (a) REFERENCES p (id)'], [
        P,
        'CREATE TABLE t (a int)',
        'ALTER TABLE t ADD CONSTRAINT f FOREIGN KEY (a) REFERENCES p (id)',
    ]),
    differ('temporal table', 'table', [`${TEMPORAL} WITH (SYSTEM_VERSIONING = ON (HISTORY_TABLE = dbo.doc_history))`], [TEMPORAL]),
    differ('temporal history table', 'table', [`${TEMPORAL} WITH (SYSTEM_VERSIONING = ON (HISTORY_TABLE = dbo.doc_history))`], [
        `${TEMPORAL} WITH (SYSTEM_VERSIONING = ON (HISTORY_TABLE = dbo.doc_archive))`,
    ]),
    differ('hidden period column', 'column', [TEMPORAL.replace('ROW START', 'ROW START HIDDEN')], [TEMPORAL]),
    // the server keeps the columns of a view which is not schema-bound as they were at its creation
    differ('view columns: a column added after a SELECT * view', 'column', [T, 'CREATE VIEW v AS SELECT * FROM t', 'ALTER TABLE t ADD d int'], [
        'CREATE TABLE t (a int NOT NULL, b int, c int, d int)',
        'CREATE VIEW v AS SELECT * FROM t',
    ]),
    differ('view columns: a column type changed after the view', 'column', [T, 'CREATE VIEW v AS SELECT b FROM t', 'ALTER TABLE t ALTER COLUMN b bigint'], [
        'CREATE TABLE t (a int NOT NULL, b bigint, c int)',
        'CREATE VIEW v AS SELECT b FROM t',
    ]),
    {
        name: 'temporal history named by the server, object ids shifted',
        a: ['CREATE TABLE z (a int)', 'DROP TABLE z', `${TEMPORAL} WITH (SYSTEM_VERSIONING = ON)`],
        b: [`${TEMPORAL} WITH (SYSTEM_VERSIONING = ON)`],
        equal: true,
    },
    // the server adds a suffix when its name is taken: a table of that name exists while it names
    {
        name: 'temporal history named by the server with a suffix',
        a: [
            TEMPORAL,
            'DECLARE @n nvarchar(200) = CONCAT(N\'dbo.MSSQL_TemporalHistoryFor_\', OBJECT_ID(N\'doc\')); ' +
            'EXEC (N\'CREATE TABLE \' + @n + N\' (x int)\'); ALTER TABLE doc SET (SYSTEM_VERSIONING = ON); EXEC (N\'DROP TABLE \' + @n)',
        ],
        b: [`${TEMPORAL} WITH (SYSTEM_VERSIONING = ON)`],
        equal: true,
    },
    // the stand-in of a server-named history table is no name a user can give
    differ('temporal history named by the server or the user', 'table', [`${TEMPORAL} WITH (SYSTEM_VERSIONING = ON)`], [
        `${TEMPORAL} WITH (SYSTEM_VERSIONING = ON (HISTORY_TABLE = dbo.MSSQL_TemporalHistoryFor_doc))`,
    ]),
    differ('ANSI_PADDING OFF', 'column', ['SET ANSI_PADDING OFF; CREATE TABLE t (a varchar(10)); SET ANSI_PADDING ON'], ['CREATE TABLE t (a varchar(10))']),
    differ('change tracking', 'table', [...TRACKED, 'ALTER TABLE t ENABLE CHANGE_TRACKING'], TRACKED),
    differ('change tracking of updated columns', 'table', [...TRACKED, 'ALTER TABLE t ENABLE CHANGE_TRACKING WITH (TRACK_COLUMNS_UPDATED = ON)'], [
        ...TRACKED,
        'ALTER TABLE t ENABLE CHANGE_TRACKING',
    ]),
    differ('view body', 'view', [T, 'CREATE VIEW v AS SELECT a FROM t'], [T, 'CREATE VIEW v AS SELECT b AS a FROM t']),
    differ('trigger', 'trigger', [T, 'CREATE TRIGGER g ON t AFTER INSERT AS SET NOCOUNT ON'], [T]),
    differ('trigger body', 'trigger', [T, 'CREATE TRIGGER g ON t AFTER INSERT AS SET NOCOUNT ON'], [T, 'CREATE TRIGGER g ON t AFTER UPDATE AS SET NOCOUNT ON']),
    differ('trigger disabled', 'trigger', [T, 'CREATE TRIGGER g ON t AFTER INSERT AS SET NOCOUNT ON', 'DISABLE TRIGGER g ON t'], [
        T,
        'CREATE TRIGGER g ON t AFTER INSERT AS SET NOCOUNT ON',
    ]),
    differ('trigger order', 'trigger', [T, 'CREATE TRIGGER g ON t AFTER INSERT AS SET NOCOUNT ON', 'EXEC sp_settriggerorder @triggername = \'g\', @order = \'First\', @stmttype = \'INSERT\''], [
        T,
        'CREATE TRIGGER g ON t AFTER INSERT AS SET NOCOUNT ON',
    ]),
    // an alias named like the schema: dbo.x reads t.x in one view and u.x in the other
    differ('view alias named like the schema', 'view', [
        'CREATE TABLE t (id int, x int)',
        'CREATE TABLE u (x int)',
        'CREATE VIEW v AS SELECT dbo.id FROM dbo.t AS dbo WHERE EXISTS (SELECT 1 FROM dbo.u AS u WHERE dbo.x = 1)',
    ], [
        'CREATE TABLE t (id int, x int)',
        'CREATE TABLE u (x int)',
        'CREATE VIEW v AS SELECT dbo.id FROM dbo.t AS dbo WHERE EXISTS (SELECT 1 FROM dbo.u AS u WHERE x = 1)',
    ]),
    differ('view whitespace inside a literal', 'view', [T, 'CREATE VIEW v AS SELECT N\'a  b\' AS x FROM t'], [T, 'CREATE VIEW v AS SELECT N\'a b\' AS x FROM t']),
    {
        name: 'view whitespace outside literals does not count',
        a: [T, 'CREATE VIEW v AS SELECT N\'a  b\' AS x\n  FROM t'],
        b: [T, 'CREATE VIEW v   AS SELECT N\'a  b\' AS x FROM t'],
        equal: true,
    },
    differ('procedure', 'routine', ['CREATE PROCEDURE r AS SELECT 1'], ['CREATE PROCEDURE r AS SELECT 2']),
    differ('function', 'routine', ['CREATE FUNCTION f() RETURNS int AS BEGIN RETURN 1 END'], ['CREATE FUNCTION f() RETURNS int AS BEGIN RETURN 2 END']),
    differ('sequence', 'sequence', ['CREATE SEQUENCE s START WITH 1 INCREMENT BY 1'], ['CREATE SEQUENCE s START WITH 1 INCREMENT BY 2']),
    differ('sequence cache', 'sequence', ['CREATE SEQUENCE s CACHE 10'], ['CREATE SEQUENCE s NO CACHE']),
    {
        name: 'sequence current value does not count',
        a: ['CREATE SEQUENCE s', 'SELECT NEXT VALUE FOR s'],
        b: ['CREATE SEQUENCE s'],
        equal: true,
    },
    differ('alias type', 'type', ['CREATE TYPE code FROM nvarchar(10)'], ['CREATE TYPE code FROM nvarchar(20)']),
    differ('alias type nullability', 'type', ['CREATE TYPE code FROM int NOT NULL'], ['CREATE TYPE code FROM int']),
    differ('MS_Description', 'comment', [T, mssqlComment('dbo', 'a', ['TABLE', 't'])], [T, mssqlComment('dbo', 'b', ['TABLE', 't'])]),
    differ('MS_Description on a column', 'comment', [T, mssqlComment('dbo', 'a', ['TABLE', 't'], ['COLUMN', 'a'])], [T]),
    differ('MS_Description on an index', 'comment', [T, 'CREATE INDEX i ON t (a)', mssqlComment('dbo', 'a', ['TABLE', 't'], ['INDEX', 'i'])], [
        T,
        'CREATE INDEX i ON t (a)',
    ]),
    differ('MS_Description on a trigger', 'comment', [T, 'CREATE TRIGGER g ON t AFTER INSERT AS SET NOCOUNT ON', mssqlComment('dbo', 'a', ['TABLE', 't'], ['TRIGGER', 'g'])], [
        T,
        'CREATE TRIGGER g ON t AFTER INSERT AS SET NOCOUNT ON',
    ]),
    differ('MS_Description on a parameter', 'comment', ['CREATE PROCEDURE r @p int AS SELECT @p', mssqlComment('dbo', 'a', ['PROCEDURE', 'r'], ['PARAMETER', '@p'])], [
        'CREATE PROCEDURE r @p int AS SELECT @p',
    ]),
    differ('MS_Description on an alias type', 'comment', ['CREATE TYPE code FROM int', mssqlComment('dbo', 'a', ['TYPE', 'code'])], ['CREATE TYPE code FROM int']),
];
