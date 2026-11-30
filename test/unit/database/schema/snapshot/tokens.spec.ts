import { describe, expect, it } from 'vitest';
import { decodeSnapshotName, tokenizeSnapshotExpression } from '../../../../../src/database/schema/snapshot/tokens';

const texts = (text: string, type: Parameters<typeof tokenizeSnapshotExpression>[1]) => tokenizeSnapshotExpression(text, type)
    ?.map((token) => `${token.kind}:${token.text}`);

describe('database/schema/snapshot/tokens', () => {
    it('reads a bracket as a quote on mssql only', () => {
        expect(tokenizeSnapshotExpression('[a\'b]', 'mssql')).toBeUndefined();
        expect(tokenizeSnapshotExpression('ARRAY[\'x\':::STRING]:::STRING[]', 'cockroachdb')?.map((token) => token.text)).toEqual([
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
    });

    it('reads dollar-quoted bodies', () => {
        expect(texts('$f$ it\'s $f$', 'postgres')).toEqual(['literal:$f$ it\'s $f$']);
        expect(texts('AS $$ a -- b $$;', 'cockroachdb')).toEqual([
            'word:AS',
            'other: ',
            'literal:$$ a -- b $$',
            'other:;',
        ]);
        // an inner tag of another name does not end the body
        expect(texts('$a$ $b$ x $b$ $a$', 'postgres')).toEqual(['literal:$a$ $b$ x $b$ $a$']);
        // a parameter and a dollar inside a name are no quotes
        expect(texts('$1 + a$b', 'postgres')).toEqual(['word:$1', 'other: ', 'other:+', 'other: ', 'word:a$b']);
        expect(tokenizeSnapshotExpression('$f$ open', 'postgres')).toBeUndefined();
    });

    it('reads no dollar quotes outside postgres and cockroachdb', () => {
        expect(texts('$f$', 'mssql')).toEqual(['word:$f$']);
    });

    it('lets a backslash escape a mysql literal', () => {
        expect(texts('\'a\\\'  b\'', 'mysql')).toEqual(['literal:\'a\\\'  b\'']);
        expect(texts('"a\\"  b"', 'mariadb')).toEqual(['identifier:"a\\"  b"']);
    });

    it('reads the identifier quotes of better-sqlite3', () => {
        expect(texts('[a b] `c d` "e f"', 'better-sqlite3')).toEqual([
            'identifier:[a b]',
            'other: ',
            'identifier:`c d`',
            'other: ',
            'identifier:"e f"',
        ]);
    });

    it('decodes a quoted name', () => {
        expect(decodeSnapshotName({ kind: 'identifier', text: '[a]]b]' })).toBe('a]b');
        expect(decodeSnapshotName({ kind: 'identifier', text: '"a""b"' })).toBe('a"b');
        expect(decodeSnapshotName({ kind: 'word', text: 'ab' })).toBe('ab');
    });
});
