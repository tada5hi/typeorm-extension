import type { QueryRunner } from 'typeorm';
import { describe, expect, it } from 'vitest';
import { readOwnSchema, stripOwnQualifier } from '../../../../../../src/database/schema/snapshot/native/qualifier';
import { tokenize } from '../../../../../../src/database/schema/snapshot/native/tokens';

describe('database/schema/snapshot/native/qualifier', () => {
    it('removes the own schema in each quoting style', () => {
        expect(stripOwnQualifier('(st = \'b\'::rv_s1.st)', 'rv_s1', 'cockroachdb')).toBe('(st = \'b\'::st)');
        expect(stripOwnQualifier('([rv_s1].[rv_f]([a]))', 'rv_s1', 'mssql')).toBe('([rv_f]([a]))');
        expect(stripOwnQualifier('"RV_A"."RV_F"("LABEL")', 'RV_A', 'oracle')).toBe('"RV_F"("LABEL")');
    });

    it('keeps another schema, a longer name and a string literal', () => {
        expect(stripOwnQualifier('other.f(a)', 'app', 'cockroachdb')).toBe('other.f(a)');
        expect(stripOwnQualifier('my_app.f(a)', 'app', 'cockroachdb')).toBe('my_app.f(a)');
        expect(stripOwnQualifier('t.app.f(a)', 'app', 'cockroachdb')).toBe('t.app.f(a)');
        expect(stripOwnQualifier('a = \'app.x\' AND app.f(a)', 'app', 'cockroachdb')).toBe('a = \'app.x\' AND f(a)');
    });

    it('compares a quoted qualifier by the name it stands for', () => {
        // the schema named [app] is quoted [[app]]]; the token [app] names the schema app
        expect(stripOwnQualifier('([app].[f]([a]))', '[app]', 'mssql')).toBe('([app].[f]([a]))');
        expect(stripOwnQualifier('([[app]]].[f]([a]))', '[app]', 'mssql')).toBe('([f]([a]))');
        expect(stripOwnQualifier('([app].[f]([a]))', 'app', 'mssql')).toBe('([f]([a]))');
        expect(stripOwnQualifier('"A""B"."F"("X")', 'A"B', 'oracle')).toBe('"F"("X")');
        expect(stripOwnQualifier('"A""B"."F"("X")', 'A""B', 'oracle')).toBe('"A""B"."F"("X")');
    });

    it('keeps the text whole where its quoting can not be read for sure', () => {
        // each would shift a naive literal split, and the own prefix inside the later literal would go
        const unreadable: [string, 'mssql' | 'oracle' | 'mysql'][] = [
            ['([it\'s]<>\'dbo.x\')', 'mssql'],
            ['"A"<>\'x\' /* it\'s */ OR "A"=\'TEX.Y\'', 'oracle'],
            ['"A"<>q\'[it\'s TEX.Y]\'', 'oracle'],
            ['"A"<>N\'dbo.x\'', 'mssql'],
            ['a -- it\'s\n= \'dbo.x\'', 'mssql'],
            ['"it\'s"<>\'dbo.x\'', 'mssql'],
            ['"it\'s"<>\'TEX.x\'', 'oracle'],
            ['`it\'s`<>\'dbo.x\'', 'mysql'],
            ['`it\'s`<>\'TEX.x\'', 'oracle'],
            ['a = \'dbo.x', 'mssql'],
        ];

        for (const [text, type] of unreadable) {
            expect(stripOwnQualifier(text, 'dbo', type)).toBe(text);
            expect(stripOwnQualifier(text, 'TEX', type)).toBe(text);
        }
    });

    it('reads doubled quotes and e-strings, and leaves a name inside an identifier', () => {
        expect(stripOwnQualifier('a = \'it\'\'s app.x\' AND app.f(a)', 'app', 'cockroachdb')).toBe('a = \'it\'\'s app.x\' AND f(a)');
        expect(stripOwnQualifier('a = e\'it\\\'s app.x\' AND app.f(a)', 'app', 'cockroachdb')).toBe('a = e\'it\\\'s app.x\' AND f(a)');
        expect(stripOwnQualifier('[a dbo.b] > 0', 'dbo', 'mssql')).toBe('[a dbo.b] > 0');
        expect(stripOwnQualifier('"x TEX.y" > 0', 'TEX', 'oracle')).toBe('"x TEX.y" > 0');
    });

    it('reads a bracket as a quote on mssql only', () => {
        expect(tokenize('[a\'b]', 'mssql')).toBeUndefined();
        expect(tokenize('ARRAY[\'x\':::STRING]:::STRING[]', 'cockroachdb')?.map((token) => token.text)).toEqual([
            'ARRAY',
            '[',
            '\'x\'',
            ':',
            ':',
            ':',
            'STRING',
            ']',
            ':',
            ':',
            ':',
            'STRING',
            '[',
            ']',
        ]);
        expect(stripOwnQualifier('ARRAY[\'app.x\':::app.t]', 'app', 'cockroachdb')).toBe('ARRAY[\'app.x\':::t]');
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

        expect(await readOwnSchema(runner)).toBe('APP');
        expect(statements).toEqual(['SELECT sys_context(\'USERENV\', \'CURRENT_USER\') AS "schema" FROM dual']);
    });
});
