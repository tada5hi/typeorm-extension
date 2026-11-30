import type { QueryRunner } from 'typeorm';
import { DataSource, EntitySchema } from 'typeorm';
import { describe, expect, it } from 'vitest';
import type { SchemaSnapshot, SchemaSnapshotOptions } from '../../../../../src';
import {
    SchemaSnapshotError,
    compareSchemaSnapshots,
    getSchemaSnapshot,
} from '../../../../../src';
import { readSqliteSnapshot } from '../../../../../src/database/schema/snapshot/sqlite/module';
import { SQLITE_COLUMNS } from '../../../../../src/database/schema/snapshot/sqlite/statements';

async function withDatabase<T>(statements: string[], fn: (dataSource: DataSource) => Promise<T>): Promise<T> {
    const dataSource = new DataSource({ type: 'better-sqlite3', database: ':memory:' });

    await dataSource.initialize();

    try {
        for (const statement of statements) {
            await dataSource.query(statement);
        }

        return await fn(dataSource);
    } finally {
        await dataSource.destroy();
    }
}

function snapshot(statements: string[], options?: SchemaSnapshotOptions): Promise<SchemaSnapshot> {
    return withDatabase(statements, (dataSource) => getSchemaSnapshot(dataSource, options));
}

async function differences(expected: string[], actual: string[]) {
    return compareSchemaSnapshots(await snapshot(expected), await snapshot(actual));
}

/**
 * Kind, table (`-` for none) and name, kept apart: a dot in a name can not hide which is which.
 */
function keyOf({
    kind,
    table,
    name,
}: {
    kind: string,
    table: string | null,
    name: string
}): string {
    return `${kind}|${table ?? '-'}|${name}`;
}

function keys(value: SchemaSnapshot): string[] {
    return value.objects.map(keyOf);
}

describe('database/schema/snapshot/sqlite', () => {
    it('snapshots an empty schema', async () => {
        expect(await snapshot([])).toEqual({ objects: [] });
    });

    it('reads columns, keys, indexes, foreign keys, checks, views and triggers', async () => {
        const value = await snapshot([
            'CREATE TABLE "role" ("id" integer PRIMARY KEY, "name" varchar(10) NOT NULL UNIQUE)',
            'CREATE TABLE "user" (' +
            '"id" integer NOT NULL, ' +
            '"role_id" integer REFERENCES "role" ("id") ON DELETE CASCADE, ' +
            '"name" text COLLATE NOCASE DEFAULT \'x\', ' +
            '"total" integer GENERATED ALWAYS AS ("id" + 1) STORED, ' +
            'CONSTRAINT "PK_user" PRIMARY KEY ("id"), ' +
            'CHECK ("id" > 0), ' +
            'CONSTRAINT "FK_user_role" FOREIGN KEY ("role_id") REFERENCES "role" ("id"))',
            'CREATE INDEX "IDX_user_name" ON "user" ("name" DESC) WHERE "name" IS NOT NULL',
            'CREATE VIEW "names" AS SELECT "name" FROM "user"',
            'CREATE TRIGGER "touch" AFTER INSERT ON "user" BEGIN SELECT 1; END',
            'CREATE TABLE "kv" ("k" text PRIMARY KEY) STRICT, WITHOUT ROWID',
        ]);

        expect(value.objects).toEqual([
            {
                kind: 'column',
                table: 'kv',
                name: 'k',
                definition: 'text PRIMARY KEY',
            },
            {
                kind: 'column',
                table: 'role',
                name: 'id',
                definition: 'integer PRIMARY KEY',
            },
            {
                kind: 'column',
                table: 'role',
                name: 'name',
                definition: 'varchar(10) NOT NULL UNIQUE',
            },
            {
                kind: 'column',
                table: 'user',
                name: 'id',
                definition: 'integer NOT NULL',
            },
            {
                kind: 'column',
                table: 'user',
                name: 'name',
                definition: 'text COLLATE NOCASE DEFAULT \'x\'',
            },
            {
                kind: 'column',
                table: 'user',
                name: 'role_id',
                definition: 'integer REFERENCES "role" ("id") ON DELETE CASCADE',
            },
            {
                kind: 'column',
                table: 'user',
                name: 'total',
                definition: 'integer GENERATED ALWAYS AS ("id" + 1) STORED',
            },
            {
                kind: 'constraint',
                table: 'user',
                name: '#',
                definition: 'CHECK ("id" > 0)',
            },
            {
                kind: 'constraint',
                table: 'user',
                name: 'FK_user_role',
                definition: 'FOREIGN KEY ("role_id") REFERENCES "role" ("id")',
            },
            {
                kind: 'constraint',
                table: 'user',
                name: 'PK_user',
                definition: 'PRIMARY KEY ("id")',
            },
            {
                kind: 'index',
                table: 'user',
                name: 'IDX_user_name',
                definition: 'CREATE INDEX "IDX_user_name" ON "user" ("name" DESC) WHERE "name" IS NOT NULL',
            },
            {
                kind: 'table',
                table: null,
                name: 'kv',
                definition: 'STRICT, WITHOUT ROWID',
            },
            {
                kind: 'table',
                table: null,
                name: 'role',
                definition: '',
            },
            {
                kind: 'table',
                table: null,
                name: 'user',
                definition: '',
            },
            {
                kind: 'trigger',
                table: 'user',
                name: 'touch',
                definition: 'CREATE TRIGGER "touch" AFTER INSERT ON "user" BEGIN SELECT 1; END',
            },
            {
                kind: 'view',
                table: null,
                name: 'names',
                definition: 'CREATE VIEW "names" AS SELECT "name" FROM "user"',
            },
        ]);
    });

    it('reads a column added later and a table written by typeorm', async () => {
        const entity = new EntitySchema({
            name: 'gadget',
            columns: {
                id: {
                    type: Number,
                    primary: true,
                    generated: 'increment',
                },
                name: {
                    type: String,
                    length: 20,
                    unique: true,
                },
            },
            indices: [{ name: 'IDX_gadget_name', columns: ['name', 'id'] }],
        });
        const read = async () => {
            const dataSource = new DataSource({
                type: 'better-sqlite3',
                database: ':memory:',
                entities: [entity],
                synchronize: true,
            });

            await dataSource.initialize();

            try {
                await dataSource.query('ALTER TABLE "gadget" ADD COLUMN "extra" integer');

                return await getSchemaSnapshot(dataSource);
            } finally {
                await dataSource.destroy();
            }
        };

        const first = await read();

        expect(keys(first)).toContain('column|gadget|extra');
        expect(keys(first)).toContain('index|gadget|IDX_gadget_name');
        expect(keys(first).filter((key) => key.startsWith('index|'))).toHaveLength(1);
        expect(compareSchemaSnapshots(first, await read())).toEqual([]);
    });

    it('reads a renamed column as if it had been created so', async () => {
        // sqlite rewrites the stored text, the check and the index included
        expect(await differences(
            [
                'CREATE TABLE t (a integer NOT NULL, b text, CHECK (a > 0))',
                'CREATE INDEX i ON t (a)',
                'ALTER TABLE t RENAME COLUMN a TO c',
            ],
            ['CREATE TABLE t (c integer NOT NULL, b text, CHECK (c > 0))', 'CREATE INDEX i ON t (c)'],
        )).toEqual([]);
    });

    it('column order does not count', async () => {
        expect(await differences(
            ['CREATE TABLE t (a integer, b text)'],
            ['CREATE TABLE t (b text, a integer)'],
        )).toEqual([]);
    });

    it('whitespace, line breaks and comments do not count', async () => {
        expect(await differences(
            ['CREATE TABLE t (a integer NOT NULL, b text DEFAULT \'a  b\', CHECK (a > 0))'],
            [
                'CREATE TABLE t (\n  -- the key\n  a   integer\n    NOT NULL,\n' +
                '  b text /* note */ DEFAULT \'a  b\',\n  CHECK (a > 0) -- positive\n)',
            ],
        )).toEqual([]);
    });

    it('a literal keeps its whitespace', async () => {
        const result = await differences(
            ['CREATE TABLE t (a text DEFAULT \'a b\')'],
            ['CREATE TABLE t (a text DEFAULT \'a  b\')'],
        );

        expect(result.map(keyOf)).toEqual(['column|t|a']);
    });

    it('compares a generated column expression', async () => {
        const result = await differences(
            ['CREATE TABLE t (a integer, b integer AS (a + 1))'],
            ['CREATE TABLE t (a integer, b integer AS (a + 2))'],
        );

        expect(result).toEqual([{
            kind: 'column',
            table: 't',
            name: 'b',
            type: 'changed',
            expected: 'integer AS (a + 1)',
            actual: 'integer AS (a + 2)',
        }]);
    });

    it('a partial index predicate differs', async () => {
        const result = await differences(
            ['CREATE TABLE t (a integer)', 'CREATE INDEX i ON t (a) WHERE a > 0'],
            ['CREATE TABLE t (a integer)', 'CREATE INDEX i ON t (a) WHERE a > 1'],
        );

        expect(result.map(keyOf)).toEqual(['index|t|i']);
    });

    it.each([
        ['type', 'CREATE TABLE t (a integer, b integer)', 'CREATE TABLE t (a integer, b text)', 'column|t|b'],
        ['not null', 'CREATE TABLE t (a integer, b integer)', 'CREATE TABLE t (a integer, b integer NOT NULL)', 'column|t|b'],
        ['default', 'CREATE TABLE t (a integer, b integer DEFAULT 1)', 'CREATE TABLE t (a integer, b integer DEFAULT 2)', 'column|t|b'],
        ['generated storage', 'CREATE TABLE t (a integer, b integer AS (a) VIRTUAL)', 'CREATE TABLE t (a integer, b integer AS (a) STORED)', 'column|t|b'],
        ['collation', 'CREATE TABLE t (a integer, b text)', 'CREATE TABLE t (a integer, b text COLLATE NOCASE)', 'column|t|b'],
        ['column check', 'CREATE TABLE t (a integer, b integer)', 'CREATE TABLE t (a integer, b integer CHECK (b > 0))', 'column|t|b'],
        ['table check', 'CREATE TABLE t (a integer, CHECK (a > 0))', 'CREATE TABLE t (a integer, CHECK (a > 1))', 'constraint|t|#'],
        ['column unique', 'CREATE TABLE t (a integer, b integer)', 'CREATE TABLE t (a integer, b integer UNIQUE)', 'column|t|b'],
        ['table unique', 'CREATE TABLE t (a integer, b integer, UNIQUE (a))', 'CREATE TABLE t (a integer, b integer, UNIQUE (a, b))', 'constraint|t|#'],
        ['primary key order', 'CREATE TABLE t (a integer, b integer, PRIMARY KEY (a, b))', 'CREATE TABLE t (a integer, b integer, PRIMARY KEY (b, a))', 'constraint|t|#'],
        ['without rowid', 'CREATE TABLE t (a integer PRIMARY KEY)', 'CREATE TABLE t (a integer PRIMARY KEY) WITHOUT ROWID', 'table|-|t'],
        ['strict', 'CREATE TABLE t (a integer)', 'CREATE TABLE t (a integer) STRICT', 'table|-|t'],
    ])('a different %s differs', async (_, expected, actual, key) => {
        const result = await differences([expected], [actual]);

        expect(result.map(keyOf)).toEqual([key]);
    });

    it.each([
        ['target', 'REFERENCES p (a)', 'REFERENCES q (a)'],
        ['target column', 'REFERENCES p (a)', 'REFERENCES p (b)'],
        ['action', 'REFERENCES p (a) ON DELETE CASCADE', 'REFERENCES p (a) ON DELETE SET NULL'],
        ['deferral', 'REFERENCES p (a)', 'REFERENCES p (a) DEFERRABLE INITIALLY DEFERRED'],
    ])('a foreign key %s differs, on the column and on the table', async (_, expected, actual) => {
        const tables = [
            'CREATE TABLE p (a integer PRIMARY KEY, b integer UNIQUE)',
            'CREATE TABLE q (a integer PRIMARY KEY)',
        ];
        const column = await differences(
            [...tables, `CREATE TABLE c (x integer ${expected})`],
            [...tables, `CREATE TABLE c (x integer ${actual})`],
        );
        const table = await differences(
            [...tables, `CREATE TABLE c (x integer, CONSTRAINT fk FOREIGN KEY (x) ${expected})`],
            [...tables, `CREATE TABLE c (x integer, CONSTRAINT fk FOREIGN KEY (x) ${actual})`],
        );

        expect(column.map(keyOf)).toEqual(['column|c|x']);
        expect(table.map(keyOf)).toEqual(['constraint|c|fk']);
    });

    it('a foreign key on the column is not the one on the table', async () => {
        const result = await differences(
            ['CREATE TABLE p (a integer PRIMARY KEY)', 'CREATE TABLE c (x integer REFERENCES p (a))'],
            ['CREATE TABLE p (a integer PRIMARY KEY)', 'CREATE TABLE c (x integer, FOREIGN KEY (x) REFERENCES p (a))'],
        );

        // written two ways: a spurious difference, never a lost key
        expect(result.map((difference) => `${keyOf(difference)}|${difference.type}`)).toEqual([
            'column|c|x|changed',
            'constraint|c|#|extra',
        ]);
    });

    it.each([
        ['index column order', 'CREATE INDEX i ON t (a, b)', 'CREATE INDEX i ON t (b, a)', 'index|t|i'],
        ['index direction', 'CREATE INDEX i ON t (a)', 'CREATE INDEX i ON t (a DESC)', 'index|t|i'],
        ['index uniqueness', 'CREATE INDEX i ON t (a)', 'CREATE UNIQUE INDEX i ON t (a)', 'index|t|i'],
        ['view body', 'CREATE VIEW v AS SELECT a FROM t', 'CREATE VIEW v AS SELECT b FROM t', 'view|-|v'],
        ['trigger', 'CREATE TRIGGER g AFTER INSERT ON t BEGIN SELECT 1; END', 'CREATE TRIGGER g AFTER UPDATE ON t BEGIN SELECT 1; END', 'trigger|t|g'],
    ])('a different %s differs', async (_, expected, actual, key) => {
        const table = 'CREATE TABLE t (a integer, b integer)';
        const result = await differences([table, expected], [table, actual]);

        expect(result.map(keyOf)).toEqual([key]);
    });

    it('ignoreTables drops dependents', async () => {
        const value = await snapshot([
            'CREATE TABLE legacy (a integer PRIMARY KEY, b integer UNIQUE, CHECK (a > 0))',
            'CREATE INDEX legacy_b ON legacy (b)',
            'CREATE TRIGGER legacy_touch AFTER INSERT ON legacy BEGIN SELECT 1; END',
            // sqlite names are case-insensitive: this is the same table
            'CREATE TRIGGER legacy_upper AFTER DELETE ON LEGACY BEGIN SELECT 1; END',
            'CREATE INDEX legacy_a ON Legacy (a)',
            'CREATE TABLE kept (x integer REFERENCES legacy (a), CONSTRAINT fk FOREIGN KEY (x) REFERENCES legacy (a))',
        ], { ignoreTables: ['legacy'] });

        expect(keys(value)).toEqual([
            'column|kept|x',
            'constraint|kept|fk',
            'table|-|kept',
        ]);
        expect(value.objects[0].definition).toBe('integer REFERENCES legacy (a)');
    });

    it('excludes the migrations and metadata tables', async () => {
        const value = await snapshot([
            'CREATE TABLE migrations (id integer PRIMARY KEY AUTOINCREMENT, name text)',
            'CREATE INDEX migrations_name ON migrations (name)',
            'CREATE TABLE typeorm_metadata (type text NOT NULL, name text)',
            'CREATE TRIGGER meta_touch AFTER INSERT ON typeorm_metadata BEGIN SELECT 1; END',
            'INSERT INTO migrations (name) VALUES (\'m\')',
        ]);

        // sqlite_sequence (from AUTOINCREMENT) is internal
        expect(value).toEqual({ objects: [] });
    });

    it('odd names', async () => {
        const value = await snapshot([
            'CREATE TABLE "a b" ("A.b" integer, [c"d] text, `e``f` text, "g""h" text, CONSTRAINT "x y" UNIQUE ("A.b"))',
            'CREATE INDEX "i.j" ON "a b" ("A.b")',
            'CREATE TABLE "A.b" (/* a comment */ "with,comma" integer)',
        ]);

        expect(keys(value)).toEqual([
            'column|A.b|with,comma',
            'column|a b|A.b',
            'column|a b|c"d',
            'column|a b|e`f',
            'column|a b|g"h',
            'constraint|a b|x y',
            'index|a b|i.j',
            'table|-|A.b',
            'table|-|a b',
        ]);
        expect(value.objects.find((object) => object.table === 'a b' && object.name === 'x y')?.definition).toBe('UNIQUE ("A.b")');
    });

    it('decodes a single-quoted constraint name', async () => {
        const value = await snapshot(['CREATE TABLE t (a integer, b integer, CONSTRAINT \'uq\' UNIQUE (a), CONSTRAINT \'it\'\'s\' CHECK (b > 0))']);

        expect(value.objects.filter((object) => object.kind === 'constraint').map((object) => object.name).sort()).toEqual(['it\'s', 'uq']);
    });

    it('reads a virtual table as a whole', async () => {
        const value = await snapshot(['CREATE VIRTUAL TABLE v USING fts5(a, b)', 'CREATE VIRTUAL TABLE w USING fts4(a)']);

        // the module and its arguments, not a column list; the shadow tables (v_data, w_content, ...) are left out
        expect(value.objects).toEqual([
            {
                kind: 'table',
                table: null,
                name: 'v',
                definition: 'CREATE VIRTUAL TABLE v USING fts5(a, b)',
            },
            {
                kind: 'table',
                table: null,
                name: 'w',
                definition: 'CREATE VIRTUAL TABLE w USING fts4(a)',
            },
        ]);
    });

    it('reads a column name written as a literal', async () => {
        const value = await snapshot(['CREATE TABLE t (\'a\'\'b\' integer)']);

        expect(keys(value)).toEqual(['column|t|a\'b', 'table|-|t']);
    });

    it('a dot in a name does not hide a swapped column', async () => {
        const result = await differences(
            ['CREATE TABLE a ("b.c" integer)', 'CREATE TABLE "a.b" (c text)'],
            ['CREATE TABLE a ("b.c" text)', 'CREATE TABLE "a.b" (c integer)'],
        );

        expect(result.map(keyOf)).toEqual(['column|a|b.c', 'column|a.b|c']);
    });

    it('odd names with an apostrophe', async () => {
        const value = await snapshot([
            'CREATE TABLE "it\'s" ("it\'s" integer, [a\'b] text, `c\'d` text)',
            'CREATE INDEX "idx\'s" ON "it\'s" ("it\'s")',
        ]);

        expect(keys(value)).toEqual([
            'column|it\'s|a\'b',
            'column|it\'s|c\'d',
            'column|it\'s|it\'s',
            'index|it\'s|idx\'s',
            'table|-|it\'s',
        ]);
    });

    it('refuses a definition whose quoting it can not read', async () => {
        // sqlite stores the text as written, an unterminated comment included
        await expect(snapshot(['CREATE VIEW v AS SELECT 1 /* open'])).rejects.toThrow(SchemaSnapshotError);
    });

    it('refuses a table whose elements do not match its columns', async () => {
        const queryRunner = {
            connection: { options: { type: 'better-sqlite3' } },
            async query(sql: string) {
                return sql === SQLITE_COLUMNS ?
                    [{ name: 'b' }] :
                    [{
                        type: 'table',
                        name: 't',
                        table: 't',
                        sql: 'CREATE TABLE t (a integer)',
                    }];
            },
        } as unknown as QueryRunner;

        await expect(readSqliteSnapshot({
            queryRunner,
            schema: 'main',
            isExcluded: () => false,
        }))
            .rejects.toThrow('the columns of t can not be told apart');
    });

    it('refuses sqlite before 3.37 (no pragma_table_list), but no other error', async () => {
        const readWith = (message: string) => readSqliteSnapshot({
            queryRunner: {
                connection: { options: { type: 'better-sqlite3' } },
                async query() {
                    throw new Error(message);
                },
            } as unknown as QueryRunner,
            schema: 'main',
            isExcluded: () => false,
        });

        await expect(readWith('no such table: pragma_table_list')).rejects.toThrow(SchemaSnapshotError);
        await expect(readWith('no such table: pragma_table_list')).rejects.toThrow('sqlite 3.37 or later');
        await expect(readWith('database is locked')).rejects.not.toThrow(SchemaSnapshotError);
    });
});
