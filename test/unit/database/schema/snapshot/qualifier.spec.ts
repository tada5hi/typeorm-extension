import type { QueryRunner } from 'typeorm';
import { describe, expect, it } from 'vitest';
import { readSnapshotOwnSchema, stripSnapshotOwnQualifier } from '../../../../../src/database/schema/snapshot/qualifier';

describe('database/schema/snapshot/qualifier', () => {
    it('removes the own schema in each quoting style', () => {
        expect(stripSnapshotOwnQualifier('(st = \'b\'::rv_s1.st)', 'rv_s1', 'cockroachdb')).toBe('(st = \'b\'::st)');
        expect(stripSnapshotOwnQualifier('([rv_s1].[rv_f]([a]))', 'rv_s1', 'mssql')).toBe('([rv_f]([a]))');
        expect(stripSnapshotOwnQualifier('"RV_A"."RV_F"("LABEL")', 'RV_A', 'oracle')).toBe('"RV_F"("LABEL")');
    });

    it('keeps another schema, a longer name and a string literal', () => {
        expect(stripSnapshotOwnQualifier('other.f(a)', 'app', 'cockroachdb')).toBe('other.f(a)');
        expect(stripSnapshotOwnQualifier('my_app.f(a)', 'app', 'cockroachdb')).toBe('my_app.f(a)');
        expect(stripSnapshotOwnQualifier('t.app.f(a)', 'app', 'cockroachdb')).toBe('t.app.f(a)');
        expect(stripSnapshotOwnQualifier('a = \'app.x\' AND app.f(a)', 'app', 'cockroachdb')).toBe('a = \'app.x\' AND f(a)');
    });

    it('compares a quoted qualifier by the name it stands for', () => {
        // the schema named [app] is quoted [[app]]]; the token [app] names the schema app
        expect(stripSnapshotOwnQualifier('([app].[f]([a]))', '[app]', 'mssql')).toBe('([app].[f]([a]))');
        expect(stripSnapshotOwnQualifier('([[app]]].[f]([a]))', '[app]', 'mssql')).toBe('([f]([a]))');
        expect(stripSnapshotOwnQualifier('([app].[f]([a]))', 'app', 'mssql')).toBe('([f]([a]))');
        expect(stripSnapshotOwnQualifier('"A""B"."F"("X")', 'A"B', 'oracle')).toBe('"F"("X")');
        expect(stripSnapshotOwnQualifier('"A""B"."F"("X")', 'A""B', 'oracle')).toBe('"A""B"."F"("X")');
    });

    it('folds an unquoted oracle qualifier to upper case, as oracle does', () => {
        expect(stripSnapshotOwnQualifier('SELECT a FROM tex.t, Tex.u', 'TEX', 'oracle')).toBe('SELECT a FROM t, u');
        // a quoted name is exact: "tex" is another user
        expect(stripSnapshotOwnQualifier('SELECT a FROM "tex".t', 'TEX', 'oracle')).toBe('SELECT a FROM "tex".t');
        // elsewhere a word is compared as written
        expect(stripSnapshotOwnQualifier('app.f(a)', 'APP', 'cockroachdb')).toBe('app.f(a)');
    });

    it('keeps the text whole where its quoting can not be read for sure', () => {
        // each would shift a naive literal split, and the own prefix inside the later literal would go
        const unreadable: [string, 'mssql' | 'oracle' | 'mysql'][] = [
            ['([it\'s]<>\'dbo.x\')', 'mssql'],
            ['"A"<>\'x\' /* it\'s OR "A"=\'TEX.Y\'', 'oracle'],
            ['"A"<>q\'[it\'s TEX.Y]\'', 'oracle'],
            ['"A"<>N\'dbo.x\'', 'mssql'],
            ['a /*!50100 it\'s */ = \'dbo.x\'', 'mysql'],
            ['"it\'s"<>\'dbo.x\'', 'mssql'],
            ['"it\'s"<>\'TEX.x\'', 'oracle'],
            ['`it\'s`<>\'dbo.x\'', 'mysql'],
            ['`it\'s`<>\'TEX.x\'', 'oracle'],
            ['a = \'dbo.x', 'mssql'],
        ];

        for (const [text, type] of unreadable) {
            expect(stripSnapshotOwnQualifier(text, 'dbo', type)).toBe(text);
            expect(stripSnapshotOwnQualifier(text, 'TEX', type)).toBe(text);
        }
    });

    it('reads doubled quotes and e-strings, and leaves a name inside an identifier', () => {
        expect(stripSnapshotOwnQualifier('a = \'it\'\'s app.x\' AND app.f(a)', 'app', 'cockroachdb')).toBe('a = \'it\'\'s app.x\' AND f(a)');
        expect(stripSnapshotOwnQualifier('a = e\'it\\\'s app.x\' AND app.f(a)', 'app', 'cockroachdb')).toBe('a = e\'it\\\'s app.x\' AND f(a)');
        expect(stripSnapshotOwnQualifier('[a dbo.b] > 0', 'dbo', 'mssql')).toBe('[a dbo.b] > 0');
        expect(stripSnapshotOwnQualifier('"x TEX.y" > 0', 'TEX', 'oracle')).toBe('"x TEX.y" > 0');
    });

    it('keeps a mssql bracket and an array bracket apart', () => {
        expect(stripSnapshotOwnQualifier('ARRAY[\'app.x\':::app.t]', 'app', 'cockroachdb')).toBe('ARRAY[\'app.x\':::t]');
    });

    it('leaves a qualifier inside a comment alone', () => {
        expect(stripSnapshotOwnQualifier('app.f(a) -- app.g\n/* app.h */ + app.i', 'app', 'postgres'))
            .toBe('f(a) -- app.g\n/* app.h */ + i');
        expect(stripSnapshotOwnQualifier('[dbo].[f]() /* [dbo].[g] */', 'dbo', 'mssql')).toBe('[f]() /* [dbo].[g] */');
    });

    it('keeps the text whole where the schema name is no qualifier', () => {
        // an alias named like the schema: app.x is t.x in the first, u.x is read in the second
        const outer = 'SELECT app.id FROM app.t AS app WHERE EXISTS (SELECT 1 FROM app.u AS u WHERE app.x = 1)';
        const inner = 'SELECT app.id FROM app.t AS app WHERE EXISTS (SELECT 1 FROM app.u AS u WHERE x = 1)';

        expect(stripSnapshotOwnQualifier(outer, 'app', 'mssql')).toBe(outer);
        expect(stripSnapshotOwnQualifier(inner, 'app', 'mssql')).toBe(inner);
        expect(stripSnapshotOwnQualifier(outer, 'app', 'mssql')).not.toBe(stripSnapshotOwnQualifier(inner, 'app', 'mssql'));
        expect(stripSnapshotOwnQualifier('SELECT [app].[x] FROM [t] [app]', 'app', 'mssql')).toBe('SELECT [app].[x] FROM [t] [app]');
        expect(stripSnapshotOwnQualifier('SELECT t.app FROM app.t', 'app', 'postgres')).toBe('SELECT t.app FROM app.t');
        // the genuine qualifiers of a body naming no alias so are still removed
        expect(stripSnapshotOwnQualifier('SELECT a.id FROM app.t AS a JOIN app.u ON app.f(a.id) = 1', 'app', 'mssql'))
            .toBe('SELECT a.id FROM t AS a JOIN u ON f(a.id) = 1');
    });

    it('keeps a qualifier which only ends in the schema name', () => {
        // the tokenizer reads éapp as one word, so its app. is no qualifier of the schema app
        expect(stripSnapshotOwnQualifier('SELECT a FROM éapp.t, app.u', 'app', 'mysql')).toBe('SELECT a FROM éapp.t, u');
    });

    it('leaves a dollar-quoted body alone', () => {
        expect(stripSnapshotOwnQualifier('$f$ SELECT app.x $f$ app.y', 'app', 'postgres')).toBe('$f$ SELECT app.x $f$ y');
    });

    it('reads the oracle owner the user views describe, whatever the configured schema', async () => {
        const statements: string[] = [];
        const runner = {
            connection: { options: { type: 'oracle', schema: 'OTHER' } },
            async query(sql: string) {
                statements.push(sql);

                return [{ schema: 'APP' }];
            },
        } as unknown as QueryRunner;

        expect(await readSnapshotOwnSchema(runner)).toBe('APP');
        expect(statements).toEqual(['SELECT sys_context(\'USERENV\', \'CURRENT_USER\') AS "schema" FROM dual']);
    });

    it('reads the schema of each driver', async () => {
        const read = async (options: Record<string, unknown>, row: Record<string, unknown> = { schema: 'own' }) => {
            const statements: string[] = [];
            const runner = {
                connection: { options },
                async query(sql: string) {
                    statements.push(sql);

                    return [row];
                },
            } as unknown as QueryRunner;

            return { schema: await readSnapshotOwnSchema(runner), statements };
        };

        expect(await read({ type: 'postgres', schema: 'app' })).toEqual({ schema: 'app', statements: [] });
        expect(await read({ type: 'postgres' })).toEqual({ schema: 'own', statements: ['SELECT current_schema() AS "schema"'] });
        expect(await read({ type: 'cockroachdb' })).toEqual({ schema: 'own', statements: ['SELECT current_schema() AS "schema"'] });
        expect(await read({ type: 'mssql' })).toEqual({ schema: 'own', statements: ['SELECT SCHEMA_NAME() AS [schema]'] });
        expect(await read({ type: 'mysql', schema: 'ignored' })).toEqual({ schema: 'own', statements: ['SELECT DATABASE() AS `schema`'] });
        expect(await read({ type: 'mariadb' })).toEqual({ schema: 'own', statements: ['SELECT DATABASE() AS `schema`'] });
        expect(await read({ type: 'better-sqlite3' })).toEqual({ schema: 'main', statements: [] });
        expect(await read({ type: 'mongodb' })).toEqual({ schema: undefined, statements: [] });
        expect((await read({ type: 'postgres' }, { schema: null })).schema).toBeUndefined();
    });
});
