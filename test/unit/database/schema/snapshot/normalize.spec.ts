import { describe, expect, it } from 'vitest';
import {
    collapseWhitespace,
    escapeMysqlIdentifier,
    isExcluded,
    splitElements,
} from '../../../../../src/database/schema/snapshot/normalize';

describe('database/schema/snapshot/normalize', () => {
    it('collapses whitespace outside literals', () => {
        expect(collapseWhitespace('a  =  \'x  y\'', 'postgres')).toBe('a = \'x  y\'');
        expect(collapseWhitespace('\n  SELECT\t"a  b"\n\nFROM t  ', 'better-sqlite3')).toBe('SELECT "a  b" FROM t');
        expect(collapseWhitespace('SELECT [a  b]', 'mssql')).toBe('SELECT [a  b]');
        expect(collapseWhitespace('AS $$ a  b $$', 'postgres')).toBe('AS $$ a  b $$');
    });

    it('leaves text untouched when it cannot tokenize', () => {
        const texts = [
            'a  -- it\'s\n  = \'x  y\'',
            'a  /* c */  b',
            'a  =  \'open',
        ];

        for (const text of texts) {
            expect(collapseWhitespace(text, 'mssql')).toBe(text);
        }
    });

    it('splits elements at top-level commas only', () => {
        expect(splitElements('a int, b numeric(10,2), CHECK (a IN (1,2))', 'postgres')).toEqual([
            'a int',
            'b numeric(10,2)',
            'CHECK (a IN (1,2))',
        ]);
        expect(splitElements(' "a,b" text DEFAULT \'x,y\' ,\n c text[] DEFAULT ARRAY[\'p\',\'q\'] ', 'cockroachdb')).toEqual([
            '"a,b" text DEFAULT \'x,y\'',
            'c text[] DEFAULT ARRAY[\'p\',\'q\']',
        ]);
        expect(splitElements('[a,b] int, `c,d` int', 'better-sqlite3')).toEqual(['[a,b] int', '`c,d` int']);
        expect(splitElements('  ', 'postgres')).toEqual([]);
    });

    it('refuses elements it cannot split for sure', () => {
        expect(() => splitElements('a int -- x, y\n, b int', 'better-sqlite3')).toThrow('can not be read');
    });

    it('escapes backticks', () => {
        expect(escapeMysqlIdentifier('a`b')).toBe('`a``b`');
        expect(escapeMysqlIdentifier('t')).toBe('`t`');
    });

    it('tells excluded tables', () => {
        const context = { excluded: new Set(['migrations']) };

        expect(isExcluded(context, 'migrations')).toBe(true);
        expect(isExcluded(context, 'Migrations')).toBe(false);
    });
});
