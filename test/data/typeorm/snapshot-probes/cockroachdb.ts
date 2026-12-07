import type { SchemaSnapshotObjectKind } from '../../../../src';
import type { SnapshotProbe } from './types';

/**
 * One of each object kind the cockroachdb reader reads. `qualifier` (`app.`, or empty)
 * qualifies every name outside a body, so the same script run in two schemas differs only in
 * the qualifiers the reader has to strip.
 */
export function cockroachSchemaScript(qualifier = ''): string[] {
    const q = qualifier;

    return [
        `CREATE TYPE ${q}status AS ENUM ('a', 'b')`,
        `CREATE TYPE ${q}pair AS (x INT, y STRING)`,
        `CREATE SEQUENCE ${q}counter INCREMENT BY 5`,
        `CREATE FUNCTION ${q}touch() RETURNS TRIGGER LANGUAGE PLpgSQL AS $$ BEGIN RETURN NEW; END $$`,
        `CREATE FUNCTION ${q}plus(x INT) RETURNS INT LANGUAGE SQL IMMUTABLE AS $$ SELECT x + 1 $$`,
        `CREATE TABLE ${q}role (id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name VARCHAR(20) NOT NULL UNIQUE)`,
        `CREATE UNIQUE INDEX role_lower ON ${q}role (lower(name))`,
        `CREATE TABLE ${q}"user" (id INT PRIMARY KEY DEFAULT unique_rowid(), role_id INT REFERENCES ${q}role (id) ON DELETE CASCADE, ` +
        `s ${q}status DEFAULT 'a', v INT AS (id + 1) STORED, hid INT NOT VISIBLE, up INT ON UPDATE 1, ` +
        `n INT DEFAULT nextval('${q}counter'), CHECK (id > 0), INDEX user_s (role_id) STORING (s) WHERE s = 'b', ` +
        'FAMILY f1 (id, role_id), FAMILY f2 (s, v, hid, up, n))',
        `CREATE INDEX user_n ON ${q}"user" (n) USING HASH`,
        `CREATE FUNCTION ${q}count_users() RETURNS INT LANGUAGE SQL AS $$ SELECT count(*)::INT FROM ${q}"user" $$`,
        `CREATE PROCEDURE ${q}clear() LANGUAGE SQL AS $$ DELETE FROM ${q}"user" WHERE true $$`,
        `CREATE TRIGGER user_touch BEFORE UPDATE ON ${q}"user" FOR EACH ROW EXECUTE FUNCTION ${q}touch()`,
        `CREATE TABLE ${q}log (at DATE NOT NULL)`,
        `CREATE VIEW ${q}names AS SELECT name FROM ${q}role`,
        `CREATE MATERIALIZED VIEW ${q}counts AS SELECT count(*) AS c FROM ${q}"user"`,
        `COMMENT ON TABLE ${q}role IS 'roles'`,
        `COMMENT ON COLUMN ${q}role.name IS 'the name'`,
        `COMMENT ON INDEX ${q}"user"@user_s IS 'by role'`,
        `COMMENT ON TYPE ${q}status IS 'states'`,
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

const PARENT = 'CREATE TABLE p (id INT PRIMARY KEY, k INT, CONSTRAINT p_id_k UNIQUE (id, k))';
const OTHER = 'CREATE TABLE q (id INT PRIMARY KEY)';
const T = 'CREATE TABLE t (a INT)';
const AB = 'CREATE TABLE t (a INT, b INT)';
const BUMP = 'CREATE FUNCTION bump() RETURNS TRIGGER LANGUAGE PLpgSQL AS $$ BEGIN RETURN NEW; END $$';
const ODD = [
    'CREATE TABLE "My ""T"" x" ("Col 1" INT CONSTRAINT "Chk ""1""" CHECK ("Col 1" > 0), "b.c" STRING, index INT, "family" INT)',
    'CREATE INDEX "Idx.1" ON "My ""T"" x" ("b.c")',
    'COMMENT ON COLUMN "My ""T"" x"."b.c" IS \'odd\'',
];

export const COCKROACHDB_PROBES: SnapshotProbe[] = [
    {
        name: 'identical DDL twice',
        a: cockroachSchemaScript(),
        b: cockroachSchemaScript(),
        equal: true,
    },
    {
        name: 'column order swapped',
        a: ['CREATE TABLE t (a INT, b STRING)'],
        b: ['CREATE TABLE t (b STRING, a INT)'],
        equal: true,
    },
    {
        name: 'a column added later',
        a: ['CREATE TABLE t (a INT PRIMARY KEY, b INT)'],
        b: ['CREATE TABLE t (a INT PRIMARY KEY)', 'ALTER TABLE t ADD COLUMN b INT'],
        equal: true,
    },
    {
        name: 'odd names',
        a: ODD,
        b: ODD,
        equal: true,
    },
    {
        // the implicit primary key column is named rowid_1 next to a column named rowid
        name: 'implicit primary key column besides a rowid column',
        a: ['CREATE TABLE t (rowid INT)'],
        b: ['CREATE TABLE t (rowid INT)'],
        equal: true,
    },
    differ('odd names: a dot in a table name is no column', 'column', ['CREATE TABLE "a.b" (c INT)'], ['CREATE TABLE a ("b.c" INT)']),
    differ('odd names: a comment on another column', 'comment', [...ODD.slice(0, 2), 'COMMENT ON COLUMN "My ""T"" x"."Col 1" IS \'odd\''], ODD),
    differ('implicit vs explicit primary key', 'constraint', ['CREATE TABLE t (a INT)'], ['CREATE TABLE t (a INT PRIMARY KEY)']),
    differ('implicit primary key vs a hidden rowid column', 'column', ['CREATE TABLE t (a INT)'], ['CREATE TABLE t (a INT, rowid INT NOT VISIBLE)']),
    differ('renamed implicit key column', 'table', [T, 'ALTER TABLE t RENAME COLUMN rowid TO x'], [T]),
    differ('column type', 'column', ['CREATE TABLE t (a INT)'], ['CREATE TABLE t (a INT4)']),
    differ('column length', 'column', ['CREATE TABLE t (a VARCHAR(10))'], ['CREATE TABLE t (a VARCHAR(20))']),
    differ('column nullability', 'column', ['CREATE TABLE t (a INT NOT NULL)'], ['CREATE TABLE t (a INT)']),
    differ('column default', 'column', ['CREATE TABLE t (a INT DEFAULT 1)'], ['CREATE TABLE t (a INT DEFAULT 2)']),
    differ('NOT VISIBLE column compared', 'column', ['CREATE TABLE t (a INT NOT VISIBLE)'], [T]),
    differ('ON UPDATE expression', 'column', ['CREATE TABLE t (a INT ON UPDATE 1)'], ['CREATE TABLE t (a INT ON UPDATE 2)']),
    differ('ON UPDATE literal holding ON UPDATE', 'column', ['CREATE TABLE t (a STRING ON UPDATE \'x ON UPDATE y\')'], ['CREATE TABLE t (a STRING ON UPDATE \'z ON UPDATE y\')']),
    differ('ON UPDATE after a DEFAULT literal', 'column', ['CREATE TABLE t (a STRING DEFAULT \'d\' ON UPDATE \'u1\')'], ['CREATE TABLE t (a STRING DEFAULT \'d\' ON UPDATE \'u2\')']),
    differ('ON UPDATE literal over two lines', 'column', ['CREATE TABLE t (a STRING ON UPDATE e\'x\\ny\')'], ['CREATE TABLE t (a STRING ON UPDATE e\'x\\nz\')']),
    differ(
        'identity ALWAYS vs BY DEFAULT',
        'column',
        ['CREATE TABLE t (a INT GENERATED ALWAYS AS IDENTITY)'],
        ['CREATE TABLE t (a INT GENERATED BY DEFAULT AS IDENTITY)'],
    ),
    differ(
        'identity options',
        'column',
        ['CREATE TABLE t (a INT GENERATED ALWAYS AS IDENTITY)'],
        ['CREATE TABLE t (a INT GENERATED ALWAYS AS IDENTITY (INCREMENT 2))'],
    ),
    differ(
        'computed expression',
        'column',
        ['CREATE TABLE t (a INT, v INT AS (a + 1) STORED)'],
        ['CREATE TABLE t (a INT, v INT AS (a + 2) STORED)'],
    ),
    differ(
        'computed virtual vs stored',
        'column',
        ['CREATE TABLE t (a INT, v INT AS (a + 1) VIRTUAL)'],
        ['CREATE TABLE t (a INT, v INT AS (a + 1) STORED)'],
    ),
    differ('column collation', 'column', ['CREATE TABLE t (a STRING COLLATE de)'], ['CREATE TABLE t (a STRING)']),
    differ(
        'comment',
        'comment',
        [T, 'COMMENT ON COLUMN t.a IS \'one\''],
        [T, 'COMMENT ON COLUMN t.a IS \'two\''],
    ),
    differ(
        'primary key order',
        'constraint',
        ['CREATE TABLE t (a INT, b INT, CONSTRAINT t_pk PRIMARY KEY (a, b))'],
        ['CREATE TABLE t (a INT, b INT, CONSTRAINT t_pk PRIMARY KEY (b, a))'],
    ),
    differ(
        'foreign key target',
        'constraint',
        [PARENT, OTHER, 'CREATE TABLE t (r INT CONSTRAINT t_r REFERENCES p (id))'],
        [PARENT, OTHER, 'CREATE TABLE t (r INT CONSTRAINT t_r REFERENCES q (id))'],
    ),
    differ(
        'foreign key actions',
        'constraint',
        [PARENT, 'CREATE TABLE t (r INT CONSTRAINT t_r REFERENCES p (id) ON DELETE CASCADE)'],
        [PARENT, 'CREATE TABLE t (r INT CONSTRAINT t_r REFERENCES p (id))'],
    ),
    differ(
        'foreign key ON UPDATE',
        'constraint',
        [PARENT, 'CREATE TABLE t (r INT CONSTRAINT t_r REFERENCES p (id) ON UPDATE CASCADE)'],
        [PARENT, 'CREATE TABLE t (r INT CONSTRAINT t_r REFERENCES p (id))'],
    ),
    differ(
        'foreign key MATCH FULL',
        'constraint',
        [PARENT, 'CREATE TABLE t (r INT, s INT, CONSTRAINT t_r FOREIGN KEY (r, s) REFERENCES p (id, k) MATCH FULL)'],
        [PARENT, 'CREATE TABLE t (r INT, s INT, CONSTRAINT t_r FOREIGN KEY (r, s) REFERENCES p (id, k))'],
    ),
    differ(
        'foreign key NOT VALID',
        'constraint',
        [PARENT, 'CREATE TABLE t (r INT)', 'ALTER TABLE t ADD CONSTRAINT t_r FOREIGN KEY (r) REFERENCES p (id) NOT VALID'],
        [PARENT, 'CREATE TABLE t (r INT)', 'ALTER TABLE t ADD CONSTRAINT t_r FOREIGN KEY (r) REFERENCES p (id)'],
    ),
    differ(
        'check NOT VALID',
        'constraint',
        [T, 'ALTER TABLE t ADD CONSTRAINT t_a CHECK (a > 0) NOT VALID'],
        [T, 'ALTER TABLE t ADD CONSTRAINT t_a CHECK (a > 0)'],
    ),
    differ(
        'expression index',
        'index',
        ['CREATE TABLE t (a STRING)', 'CREATE INDEX t_a ON t (lower(a))'],
        ['CREATE TABLE t (a STRING)', 'CREATE INDEX t_a ON t (upper(a))'],
    ),
    differ(
        'partial index predicate',
        'index',
        [T, 'CREATE INDEX t_a ON t (a) WHERE a > 0'],
        [T, 'CREATE INDEX t_a ON t (a) WHERE a > 1'],
    ),
    differ(
        'STORING index',
        'index',
        ['CREATE TABLE t (a INT, b INT)', 'CREATE INDEX t_a ON t (a) STORING (b)'],
        ['CREATE TABLE t (a INT, b INT)', 'CREATE INDEX t_a ON t (a)'],
    ),
    differ('NOT VISIBLE index', 'index', [T, 'CREATE INDEX t_a ON t (a) NOT VISIBLE'], [T, 'CREATE INDEX t_a ON t (a)']),
    differ('hash-sharded index', 'index', [T, 'CREATE INDEX t_a ON t (a) USING HASH'], [T, 'CREATE INDEX t_a ON t (a)']),
    differ(
        'inverted index',
        'index',
        ['CREATE TABLE t (a JSONB)', 'CREATE INVERTED INDEX t_a ON t (a)'],
        ['CREATE TABLE t (a JSONB)', 'CREATE INDEX t_a ON t ((a->>\'k\'))'],
    ),
    differ('unique index', 'index', [T, 'CREATE UNIQUE INDEX t_a ON t (a)'], [T, 'CREATE INDEX t_a ON t (a)']),
    differ('unique index STORING', 'index', [AB, 'CREATE UNIQUE INDEX t_a ON t (a) STORING (b)'], [AB, 'CREATE UNIQUE INDEX t_a ON t (a)']),
    differ('unique index direction', 'index', [AB, 'CREATE UNIQUE INDEX t_a ON t (a, b DESC)'], [AB, 'CREATE UNIQUE INDEX t_a ON t (a, b)']),
    differ('unique index NOT VISIBLE', 'index', [T, 'CREATE UNIQUE INDEX t_a ON t (a) NOT VISIBLE'], [T, 'CREATE UNIQUE INDEX t_a ON t (a)']),
    differ('unique index hash-sharded', 'index', [T, 'CREATE UNIQUE INDEX t_a ON t (a) USING HASH'], [T, 'CREATE UNIQUE INDEX t_a ON t (a)']),
    differ('unique index predicate', 'index', [T, 'CREATE UNIQUE INDEX t_a ON t (a) WHERE a > 1'], [T, 'CREATE UNIQUE INDEX t_a ON t (a) WHERE a > 2']),
    differ('hash-sharded primary key', 'constraint', ['CREATE TABLE t (a INT PRIMARY KEY USING HASH)'], ['CREATE TABLE t (a INT PRIMARY KEY)']),
    differ(
        'column families',
        'table',
        ['CREATE TABLE t (a INT PRIMARY KEY, b INT, FAMILY f1 (a), FAMILY f2 (b))'],
        ['CREATE TABLE t (a INT PRIMARY KEY, b INT)'],
    ),
    differ('row-level TTL', 'table', ['CREATE TABLE t (a INT) WITH (ttl_expire_after = \'3 days\')'], [T]),
    differ(
        'partitioning',
        'table',
        ['CREATE TABLE t (a INT PRIMARY KEY) PARTITION BY LIST (a) (PARTITION p1 VALUES IN (1))'],
        ['CREATE TABLE t (a INT PRIMARY KEY) PARTITION BY LIST (a) (PARTITION p1 VALUES IN (2))'],
    ),
    differ('enum label order', 'type', ['CREATE TYPE e AS ENUM (\'a\', \'b\')'], ['CREATE TYPE e AS ENUM (\'b\', \'a\')']),
    differ('composite type attribute', 'type', ['CREATE TYPE c AS (x INT)'], ['CREATE TYPE c AS (x STRING)']),
    differ('view body', 'view', ['CREATE VIEW v AS SELECT 1 AS a'], ['CREATE VIEW v AS SELECT 2 AS a']),
    differ('materialized vs plain view', 'view', ['CREATE MATERIALIZED VIEW v AS SELECT 1 AS a'], ['CREATE VIEW v AS SELECT 1 AS a']),
    differ(
        'trigger timing',
        'trigger',
        [T, BUMP, 'CREATE TRIGGER t_bump BEFORE INSERT ON t FOR EACH ROW EXECUTE FUNCTION bump()'],
        [T, BUMP, 'CREATE TRIGGER t_bump AFTER INSERT ON t FOR EACH ROW EXECUTE FUNCTION bump()'],
    ),
    differ('missing trigger', 'trigger', [T, BUMP, 'CREATE TRIGGER t_bump BEFORE INSERT ON t FOR EACH ROW EXECUTE FUNCTION bump()'], [T, BUMP]),
    differ(
        'function body',
        'routine',
        ['CREATE FUNCTION f() RETURNS INT LANGUAGE SQL AS $$ SELECT 1 $$'],
        ['CREATE FUNCTION f() RETURNS INT LANGUAGE SQL AS $$ SELECT 2 $$'],
    ),
    differ(
        'function overload',
        'routine',
        ['CREATE FUNCTION f(a INT) RETURNS INT LANGUAGE SQL AS $$ SELECT 1 $$'],
        ['CREATE FUNCTION f(a STRING) RETURNS INT LANGUAGE SQL AS $$ SELECT 1 $$'],
    ),
    differ(
        'procedure body',
        'routine',
        [T, 'CREATE PROCEDURE p() LANGUAGE SQL AS $$ DELETE FROM t WHERE a = 1 $$'],
        [T, 'CREATE PROCEDURE p() LANGUAGE SQL AS $$ DELETE FROM t WHERE a = 2 $$'],
    ),
    differ('sequence increment', 'sequence', ['CREATE SEQUENCE s'], ['CREATE SEQUENCE s INCREMENT BY 2']),
    differ('sequence start', 'sequence', ['CREATE SEQUENCE s START WITH 10'], ['CREATE SEQUENCE s']),
    differ('sequence owner', 'sequence', [T, 'CREATE SEQUENCE s OWNED BY t.a'], [T, 'CREATE SEQUENCE s']),
    {
        // the current value is volatile
        name: 'sequence current value',
        a: ['CREATE SEQUENCE s', 'SELECT nextval(\'s\')'],
        b: ['CREATE SEQUENCE s'],
        equal: true,
    },
    differ('comment on an index', 'comment', [T, 'CREATE INDEX t_a ON t (a)', 'COMMENT ON INDEX t@t_a IS \'one\''], [T, 'CREATE INDEX t_a ON t (a)']),
    differ(
        'comment on a constraint',
        'comment',
        ['CREATE TABLE t (a INT CONSTRAINT t_a CHECK (a > 0))', 'COMMENT ON CONSTRAINT t_a ON t IS \'one\''],
        ['CREATE TABLE t (a INT CONSTRAINT t_a CHECK (a > 0))'],
    ),
    differ('comment on a type', 'comment', ['CREATE TYPE e AS ENUM (\'a\')', 'COMMENT ON TYPE e IS \'one\''], ['CREATE TYPE e AS ENUM (\'a\')']),
    // a comment is free text: the own schema in it is not a qualifier
    differ(
        'own schema inside a comment',
        'comment',
        [T, 'COMMENT ON TABLE t IS \'see snapshot_probe.t\''],
        [T, 'COMMENT ON TABLE t IS \'see t\''],
    ),
];

/**
 * Triggers v24.3 can not show (`SHOW CREATE TRIGGER` finds no name which needs quotes): a
 * snapshot of a schema holding one is refused.
 */
export const COCKROACHDB_UNREAD_TRIGGERS: { name: string, statements: string[] }[] = ['"a b"', '"Upper"'].map((name) => ({
    name,
    statements: [T, BUMP, `CREATE TRIGGER ${name} BEFORE INSERT ON t FOR EACH ROW EXECUTE FUNCTION bump()`],
}));
