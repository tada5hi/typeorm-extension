import type { SchemaSnapshotObjectKind } from '../../../../src';
import type { SnapshotProbe } from './types';

/**
 * One of each object kind the mysql / mariadb reader reads. `qualifier` (`app.`, or empty)
 * qualifies every name, so the same script run in two databases differs only in the
 * qualifiers the reader has to strip.
 */
export function mysqlSchemaScript(qualifier = ''): string[] {
    const q = qualifier;

    return [
        `CREATE TABLE ${q}role (id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY, name VARCHAR(20) NOT NULL UNIQUE COMMENT 'the name') COMMENT 'roles'`,
        `CREATE TABLE ${q}user (id INT NOT NULL AUTO_INCREMENT, role_id INT UNSIGNED, name VARCHAR(20) CHARACTER SET latin1 DEFAULT 'x', ` +
        'at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, n INT DEFAULT (1 + 1), v INT AS (n + 1) VIRTUAL, ' +
        'h INT INVISIBLE, bio TEXT, PRIMARY KEY (id), KEY user_name (name(5)), FULLTEXT KEY user_bio (bio), ' +
        `CONSTRAINT user_role FOREIGN KEY (role_id) REFERENCES ${q}role (id) ON DELETE CASCADE, CONSTRAINT user_n CHECK (n > 0))`,
        `CREATE VIEW ${q}names AS SELECT name FROM ${q}role WHERE id > 1`,
        `CREATE TRIGGER ${q}user_touch BEFORE INSERT ON ${q}user FOR EACH ROW SET NEW.n = (SELECT COUNT(*) FROM ${q}role)`,
        `CREATE PROCEDURE ${q}clear() DELETE FROM ${q}user WHERE id > 0`,
        `CREATE FUNCTION ${q}plus(x INT) RETURNS INT DETERMINISTIC RETURN x + 1`,
        `INSERT INTO ${q}role (name) VALUES ('a'), ('b')`,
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
    return differ(name, 'column', [`CREATE TABLE t (id INT PRIMARY KEY, ${a})`], [`CREATE TABLE t (id INT PRIMARY KEY, ${b})`]);
}

const T = 'CREATE TABLE t (a INT)';
const GENERATED = 'CREATE TABLE t (id INT PRIMARY KEY, a INT, v INT AS (a + 1) VIRTUAL, s INT AS (a * 2) STORED, ' +
    'd DATETIME DEFAULT CURRENT_TIMESTAMP, e INT DEFAULT (a + 1))';
const TEXT = 'CREATE TABLE t (a VARCHAR(20), h TEXT, g POINT NOT NULL)';
const PARENT = 'CREATE TABLE p (id INT PRIMARY KEY)';
const ODD = [
    'CREATE TABLE `My ``T`` x` (`Col 1` INT, `b.c` VARCHAR(5), `"q"` INT, CONSTRAINT `Chk ``1` CHECK (`Col 1` > 0), KEY `Idx.1` (`b.c`))',
    'CREATE TRIGGER `odd ``tr` BEFORE INSERT ON `My ``T`` x` FOR EACH ROW SET NEW.`Col 1` = 1',
    'CREATE VIEW `v ``1` AS SELECT `b.c` AS `x.y` FROM `My ``T`` x`',
    'CREATE PROCEDURE `p ``1`() SELECT \'a`b\'',
];
const TRIGGERS = [
    'CREATE TRIGGER t_one BEFORE INSERT ON t FOR EACH ROW SET NEW.a = 1',
    'CREATE TRIGGER t_two BEFORE INSERT ON t FOR EACH ROW SET NEW.a = 2',
];

/**
 * The probes mysql and mariadb share.
 */
export const MYSQL_COMMON_PROBES: SnapshotProbe[] = [
    {
        name: 'identical DDL twice',
        a: mysqlSchemaScript(),
        b: mysqlSchemaScript(),
        equal: true,
    },
    {
        name: 'column order swapped',
        a: ['CREATE TABLE t (a INT, b VARCHAR(5))'],
        b: ['CREATE TABLE t (b VARCHAR(5), a INT)'],
        equal: true,
    },
    {
        name: 'a column added later',
        a: ['CREATE TABLE t (a INT PRIMARY KEY, b INT)'],
        b: ['CREATE TABLE t (a INT PRIMARY KEY)', 'ALTER TABLE t ADD COLUMN b INT'],
        equal: true,
    },
    {
        // the counter is volatile
        name: 'AUTO_INCREMENT counter',
        a: ['CREATE TABLE t (a INT AUTO_INCREMENT PRIMARY KEY)', 'INSERT INTO t VALUES (), (), ()'],
        b: ['CREATE TABLE t (a INT AUTO_INCREMENT PRIMARY KEY)'],
        equal: true,
    },
    {
        name: 'odd names',
        a: ODD,
        b: ODD,
        equal: true,
    },
    {
        name: 'generated columns and expression defaults built twice',
        a: [GENERATED],
        b: [GENERATED],
        equal: true,
    },
    differ('odd names: a dot in a table name is no column', 'column', ['CREATE TABLE `a.b` (c INT)'], ['CREATE TABLE a (`b.c` INT)']),
    column('column type', 'a INT', 'a BIGINT'),
    column('column length', 'a VARCHAR(10)', 'a VARCHAR(20)'),
    column('column unsigned', 'a INT UNSIGNED', 'a INT'),
    column('column nullability', 'a INT NOT NULL', 'a INT'),
    column('column default', 'a INT DEFAULT 1', 'a INT DEFAULT 2'),
    column('column default expression', 'a INT DEFAULT (1 + 1)', 'a INT DEFAULT (1 + 2)'),
    column('ON UPDATE', 'a TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP', 'a TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP'),
    column('generated virtual vs stored', 'a INT, v INT AS (a + 1) VIRTUAL', 'a INT, v INT AS (a + 1) STORED'),
    column('generated expression', 'a INT, v INT AS (a + 1) VIRTUAL', 'a INT, v INT AS (a + 2) VIRTUAL'),
    column('invisible column', 'a INT INVISIBLE', 'a INT'),
    column('default expression vs generated', 'a INT, v INT DEFAULT (a + 1)', 'a INT, v INT AS (a + 1)'),
    column('column charset', 'a VARCHAR(5) CHARACTER SET latin1', 'a VARCHAR(5) CHARACTER SET utf8mb4'),
    column('column collation', 'a VARCHAR(5) COLLATE utf8mb4_bin', 'a VARCHAR(5) COLLATE utf8mb4_general_ci'),
    column('column comment', 'a INT COMMENT \'one\'', 'a INT COMMENT \'two\''),
    differ('table comment', 'table', ['CREATE TABLE t (a INT) COMMENT \'one\''], ['CREATE TABLE t (a INT) COMMENT \'two\'']),
    differ('engine', 'table', ['CREATE TABLE t (a INT) ENGINE=InnoDB'], ['CREATE TABLE t (a INT) ENGINE=MyISAM']),
    differ('row format', 'table', ['CREATE TABLE t (a INT) ROW_FORMAT=DYNAMIC'], ['CREATE TABLE t (a INT) ROW_FORMAT=COMPACT']),
    differ('table charset', 'table', ['CREATE TABLE t (a VARCHAR(5)) CHARACTER SET latin1'], ['CREATE TABLE t (a VARCHAR(5)) CHARACTER SET utf8mb4']),
    differ(
        'partitioning',
        'table',
        ['CREATE TABLE t (a INT) PARTITION BY RANGE (a) (PARTITION p0 VALUES LESS THAN (10), PARTITION p1 VALUES LESS THAN MAXVALUE)'],
        ['CREATE TABLE t (a INT) PARTITION BY RANGE (a) (PARTITION p0 VALUES LESS THAN (20), PARTITION p1 VALUES LESS THAN MAXVALUE)'],
    ),
    differ('primary key direction', 'constraint', ['CREATE TABLE t (a INT, PRIMARY KEY (a DESC))'], ['CREATE TABLE t (a INT, PRIMARY KEY (a))']),
    differ(
        'primary key order',
        'constraint',
        ['CREATE TABLE t (a INT, b INT, PRIMARY KEY (a, b))'],
        ['CREATE TABLE t (a INT, b INT, PRIMARY KEY (b, a))'],
    ),
    differ('unique index', 'index', [T, 'CREATE UNIQUE INDEX t_a ON t (a)'], [T, 'CREATE INDEX t_a ON t (a)']),
    differ('fulltext index', 'index', [TEXT, 'CREATE FULLTEXT INDEX t_h ON t (h)'], [TEXT]),
    differ('spatial index', 'index', [TEXT, 'CREATE SPATIAL INDEX t_g ON t (g)'], [TEXT]),
    differ('prefix index', 'index', [TEXT, 'CREATE INDEX t_a ON t (a(5))'], [TEXT, 'CREATE INDEX t_a ON t (a(6))']),
    differ(
        'foreign key target in another database',
        'constraint',
        [
            PARENT,
            'CREATE DATABASE snapshot_probe_ext',
            'CREATE TABLE snapshot_probe_ext.p (id INT PRIMARY KEY)',
            'CREATE TABLE t (r INT, CONSTRAINT t_r FOREIGN KEY (r) REFERENCES snapshot_probe_ext.p (id))',
        ],
        [PARENT, 'CREATE TABLE t (r INT, CONSTRAINT t_r FOREIGN KEY (r) REFERENCES p (id))'],
    ),
    differ(
        'foreign key action',
        'constraint',
        [PARENT, 'CREATE TABLE t (r INT, CONSTRAINT t_r FOREIGN KEY (r) REFERENCES p (id) ON DELETE CASCADE)'],
        [PARENT, 'CREATE TABLE t (r INT, CONSTRAINT t_r FOREIGN KEY (r) REFERENCES p (id))'],
    ),
    differ('check expression', 'constraint', ['CREATE TABLE t (a INT, CONSTRAINT t_a CHECK (a > 0))'], ['CREATE TABLE t (a INT, CONSTRAINT t_a CHECK (a > 1))']),
    // a literal is no qualifier, also when it names the own database
    differ(
        'own database inside a literal',
        'constraint',
        ['CREATE TABLE t (`it\'s` VARCHAR(20), CONSTRAINT t_a CHECK (`it\'s` <> \'snapshot_probe.x\'))'],
        ['CREATE TABLE t (`it\'s` VARCHAR(20), CONSTRAINT t_a CHECK (`it\'s` <> \'x\'))'],
    ),
    differ('view body', 'view', ['CREATE VIEW v AS SELECT 1 AS a'], ['CREATE VIEW v AS SELECT 2 AS a']),
    differ('view security', 'view', ['CREATE SQL SECURITY INVOKER VIEW v AS SELECT 1 AS a'], ['CREATE VIEW v AS SELECT 1 AS a']),
    differ(
        'trigger timing',
        'trigger',
        [T, 'CREATE TRIGGER t_a BEFORE INSERT ON t FOR EACH ROW SET @x = 1'],
        [T, 'CREATE TRIGGER t_a AFTER INSERT ON t FOR EACH ROW SET @x = 1'],
    ),
    differ('trigger order', 'trigger', [T, ...TRIGGERS], [T, ...[...TRIGGERS].reverse()]),
    differ('missing trigger', 'trigger', [T, TRIGGERS[0]], [T]),
    differ('procedure body', 'routine', ['CREATE PROCEDURE p() SELECT 1'], ['CREATE PROCEDURE p() SELECT 2']),
    differ('function body', 'routine', ['CREATE FUNCTION f() RETURNS INT DETERMINISTIC RETURN 1'], ['CREATE FUNCTION f() RETURNS INT DETERMINISTIC RETURN 2']),
    differ('procedure vs function', 'routine', ['CREATE PROCEDURE r() SELECT 1'], ['CREATE FUNCTION r() RETURNS INT DETERMINISTIC RETURN 1']),
    differ(
        'routine sql_mode',
        'routine',
        [
            'SET SESSION sql_mode = \'PIPES_AS_CONCAT\'',
            'CREATE FUNCTION f() RETURNS TEXT DETERMINISTIC RETURN \'a\' || \'b\'',
            'SET SESSION sql_mode = DEFAULT',
        ],
        ['CREATE FUNCTION f() RETURNS TEXT DETERMINISTIC RETURN \'a\' || \'b\''],
    ),
    // `#` starts a comment, also right after a number: 1 + 2 against 1
    differ('hash comment after a number', 'routine', ['CREATE PROCEDURE p() SELECT 1#c\n+2'], ['CREATE PROCEDURE p() SELECT 1#c +2\n']),
    // a parameter takes the collation of the database at creation
    differ(
        'routine database collation',
        'routine',
        ['ALTER DATABASE snapshot_probe CHARACTER SET utf8mb4 COLLATE utf8mb4_bin', 'CREATE PROCEDURE p(IN x VARCHAR(10)) SELECT x'],
        ['ALTER DATABASE snapshot_probe CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci', 'CREATE PROCEDURE p(IN x VARCHAR(10)) SELECT x'],
    ),
];

export const MYSQL_PROBES: SnapshotProbe[] = [
    ...MYSQL_COMMON_PROBES,
    {
        name: 'functional index built twice',
        a: ['CREATE TABLE t (a INT, KEY t_a ((a + 3)))'],
        b: ['CREATE TABLE t (a INT, KEY t_a ((a + 3)))'],
        equal: true,
    },
    differ('functional index', 'index', ['CREATE TABLE t (a VARCHAR(5), KEY t_a ((lower(a))))'], ['CREATE TABLE t (a VARCHAR(5), KEY t_a ((upper(a))))']),
    differ('index visibility', 'index', [T, 'CREATE INDEX t_a ON t (a) INVISIBLE'], [T, 'CREATE INDEX t_a ON t (a)']),
    differ(
        'check NOT ENFORCED',
        'constraint',
        ['CREATE TABLE t (a INT, CONSTRAINT t_a CHECK (a > 0) NOT ENFORCED)'],
        ['CREATE TABLE t (a INT, CONSTRAINT t_a CHECK (a > 0))'],
    ),
    column('spatial reference system', 'g POINT NOT NULL SRID 4326', 'g POINT NOT NULL SRID 0'),
    // mariadb keeps an unnamed check with its column (see its own probes), mysql names it
    differ('unnamed check', 'constraint', ['CREATE TABLE t (a INT CHECK (a > 0))'], [T]),
];
