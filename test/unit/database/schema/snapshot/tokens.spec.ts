import { describe, expect, it } from 'vitest';
import { decodeSnapshotName, tokenizeSnapshotExpression } from '../../../../../src/database/schema/snapshot/tokens';

const texts = (text: string, type: Parameters<typeof tokenizeSnapshotExpression>[1]) => tokenizeSnapshotExpression(text, type)
    ?.map((token) => `${token.kind}:${token.text}`);

describe('database/schema/snapshot/tokens', () => {
    it('reads a bracket as a quote on mssql only', () => {
        // a quote inside a quoted identifier moves no boundary: the scan runs to the closing quote
        expect(texts('[a\'b]', 'mssql')).toEqual(['identifier:[a\'b]']);
        expect(texts('"it\'s" \'x\'', 'postgres')).toEqual(['identifier:"it\'s"', 'other: ', 'literal:\'x\'']);
        expect(texts('`it\'s`', 'mysql')).toEqual(['identifier:`it\'s`']);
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

    it('reads a national literal on mssql and oracle only', () => {
        expect(texts('N\'it\'\'s  x\'', 'mssql')).toEqual(['word:N', 'literal:\'it\'\'s  x\'']);
        expect(texts('n\'it\'\'s\'', 'oracle')).toEqual(['word:n', 'literal:\'it\'\'s\'']);
        expect(tokenizeSnapshotExpression('N\'x\'', 'postgres')).toBeUndefined();
        expect(tokenizeSnapshotExpression('q\'[x]\'', 'mssql')).toBeUndefined();
    });

    it('reads oracle q-quoted literals with every delimiter', () => {
        const quoted = [
            'q\'[it\'s, ]\'',
            'Q\'{it\'s, }\'',
            'q\'(it\'s, )\'',
            'q\'<it\'s, >\'',
            'q\'!it\'s, !\'',
            'q\'#it\'s, #\'',
            'nq\'[it\'s, ]\'',
            'NQ\'|it\'s, |\'',
            'Nq\'(a)b)\'',
        ];

        for (const literal of quoted) {
            const prefix = /^n?q/i.exec(literal)?.[0] as string;

            expect(texts(`${literal}, x`, 'oracle')).toEqual([`word:${prefix}`, `literal:${literal.slice(prefix.length)}`, 'other:,', 'other: ', 'word:x']);
        }

        // a closing delimiter without the quote after it does not end the literal
        expect(texts('q\'[a]b]\'', 'oracle')).toEqual(['word:q', 'literal:\'[a]b]\'']);
        // a word ending in q is no prefix
        expect(texts('aq\'x\'', 'oracle')).toEqual(['word:aq', 'literal:\'x\'']);
        expect(tokenizeSnapshotExpression('q\'[x\'', 'oracle')).toBeUndefined();
        expect(tokenizeSnapshotExpression('q\' x \'', 'oracle')).toBeUndefined();
        expect(tokenizeSnapshotExpression('nq\'', 'oracle')).toBeUndefined();
        // elsewhere a q-quote is refused
        expect(tokenizeSnapshotExpression('nq\'[x]\'', 'postgres')).toBeUndefined();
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
        expect(texts('"a\\"  b"', 'mariadb')).toEqual(['literal:"a\\"  b"']);
    });

    it('reads a mysql double quote as a string literal', () => {
        expect(texts('"it\'s" = `a b`', 'mysql')).toEqual([
            'literal:"it\'s"',
            'other: ',
            'other:=',
            'other: ',
            'identifier:`a b`',
        ]);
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

    it('reads comments as opaque tokens', () => {
        expect(texts('a -- b, \'c\n d', 'postgres')).toEqual(['word:a', 'other: ', 'comment:-- b, \'c\n', 'other: ', 'word:d']);
        expect(texts('a /* it\'s */ b', 'oracle')).toEqual(['word:a', 'other: ', 'comment:/* it\'s */', 'other: ', 'word:b']);
        expect(texts('a # it\'s\nb', 'mariadb')).toEqual(['word:a', 'other: ', 'comment:# it\'s\n', 'word:b']);
        // a line comment may end the text
        expect(texts('a -- b', 'mssql')).toEqual(['word:a', 'other: ', 'comment:-- b']);
    });

    it('nests block comments on postgres, cockroachdb and mssql only', () => {
        expect(texts('/* a /* b */ c */x', 'postgres')).toEqual(['comment:/* a /* b */ c */', 'word:x']);
        expect(texts('/* a /* b */ c */x', 'cockroachdb')).toEqual(['comment:/* a /* b */ c */', 'word:x']);
        expect(texts('/* a /* b */ c */x', 'mssql')).toEqual(['comment:/* a /* b */ c */', 'word:x']);
        expect(texts('/* a /* b */x', 'better-sqlite3')).toEqual(['comment:/* a /* b */', 'word:x']);
        expect(tokenizeSnapshotExpression('/* a /* b */ c', 'postgres')).toBeUndefined();
    });

    it('needs whitespace after a mysql double dash', () => {
        expect(texts('a--1', 'mysql')).toEqual(['word:a', 'other:-', 'other:-', 'word:1']);
        expect(texts('a--\tb', 'mysql')).toEqual(['word:a', 'comment:--\tb']);
        expect(texts('a--1', 'postgres')).toEqual(['word:a', 'comment:--1']);
    });

    it('refuses an executable mysql comment and an unterminated comment', () => {
        expect(tokenizeSnapshotExpression('a /*!50100 b */', 'mysql')).toBeUndefined();
        expect(tokenizeSnapshotExpression('a /* b', 'oracle')).toBeUndefined();
    });

    it('refuses an executable mariadb comment, which mysql ignores', () => {
        expect(tokenizeSnapshotExpression('a /*M!100301 b */', 'mariadb')).toBeUndefined();
        expect(tokenizeSnapshotExpression('a /*!100301 b */', 'mariadb')).toBeUndefined();
        expect(texts('a /*M!100301 b */', 'mysql')).toEqual(['word:a', 'other: ', 'comment:/*M!100301 b */']);
    });

    it('reads a word of any script as one token', () => {
        expect(texts('éapp.t', 'mysql')).toEqual(['word:éapp', 'other:.', 'word:t']);
        expect(texts('ü_1$x', 'postgres')).toEqual(['word:ü_1$x']);
        // a combining mark and a letter outside the basic plane stay in the word
        expect(texts('e\u0301app 𝒜b', 'oracle')).toEqual(['word:e\u0301app', 'other: ', 'word:𝒜b']);
    });

    it('ends a mysql word at a hash comment, but keeps a hash in a name elsewhere', () => {
        expect(texts('1#c\n+2', 'mysql')).toEqual(['word:1', 'comment:#c\n', 'other:+', 'word:2']);
        expect(texts('a#b', 'mariadb')).toEqual(['word:a', 'comment:#b']);
        expect(texts('#t.a#b', 'mssql')).toEqual(['word:#t', 'other:.', 'word:a#b']);
        expect(texts('a#b', 'oracle')).toEqual(['word:a#b']);
    });

    it('decodes a quoted name', () => {
        expect(decodeSnapshotName({ kind: 'identifier', text: '[a]]b]' })).toBe('a]b');
        expect(decodeSnapshotName({ kind: 'identifier', text: '"a""b"' })).toBe('a"b');
        expect(decodeSnapshotName({ kind: 'word', text: 'ab' })).toBe('ab');
    });
});
