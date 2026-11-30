import type { QueryRunner } from 'typeorm';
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
        const texts: [string, Parameters<typeof collapseWhitespace>[1]][] = [
            ['a  /* open', 'mssql'],
            ['a  =  \'open', 'mssql'],
            ['a  =  q\'[x  y\'', 'oracle'],
            ['a  /*!50100  b */  c', 'mysql'],
        ];

        for (const [text, type] of texts) {
            expect(collapseWhitespace(text, type)).toBe(text);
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

    it('collapses whitespace outside comments and keeps a line comment ended', () => {
        expect(collapseWhitespace('a  /* x   y */  b -- c   d\n   e', 'mssql')).toBe('a /* x   y */ b -- c   d\ne');
        expect(collapseWhitespace('a  # c   d\n  b', 'mysql')).toBe('a # c   d\nb');
    });

    it('splits a commented body at top-level commas only', () => {
        expect(splitElements('a int -- x, y\n, b int /* p, q */, c int', 'better-sqlite3')).toEqual([
            'a int -- x, y',
            'b int /* p, q */',
            'c int',
        ]);
        expect(splitElements('a int /* x /* (, */ y, */, b int', 'postgres')).toEqual([
            'a int /* x /* (, */ y, */',
            'b int',
        ]);
    });

    it('refuses elements it cannot split for sure', () => {
        expect(() => splitElements('a int /* x, y', 'better-sqlite3')).toThrow('can not be read');
    });

    it('escapes backticks', () => {
        expect(escapeMysqlIdentifier('a`b')).toBe('`a``b`');
        expect(escapeMysqlIdentifier('t')).toBe('`t`');
    });

    it('tells excluded tables', () => {
        const contextOf = (type: string) => ({
            queryRunner: { connection: { options: { type } } } as unknown as QueryRunner,
            excluded: new Set(['migrations', 'äx']),
        });
        const postgres = contextOf('postgres');
        const sqlite = contextOf('better-sqlite3');

        expect(isExcluded(postgres, 'migrations')).toBe(true);
        expect(isExcluded(postgres, 'Migrations')).toBe(false);
        // sqlite names are case-insensitive, for ASCII letters only
        expect(isExcluded(sqlite, 'MIGRATIONS')).toBe(true);
        expect(isExcluded(sqlite, 'äX')).toBe(true);
        expect(isExcluded(sqlite, 'Äx')).toBe(false);
        expect(isExcluded(sqlite, 'other')).toBe(false);
    });
});
