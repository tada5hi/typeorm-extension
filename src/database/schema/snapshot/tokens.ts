import type { DataSourceOptions } from 'typeorm';
import type { SnapshotToken } from './types';

/**
 * The identifier quotes of a dialect (opening to closing). A bracket quotes a name on mssql and
 * better-sqlite3 only: elsewhere it is array punctuation (cockroachdb `ARRAY['x':::STRING]`,
 * `STRING[]`).
 */
function quotesOf(type: DataSourceOptions['type']): Record<string, string> {
    switch (type) {
        case 'mssql':
            return { '"': '"', '[': ']' };
        case 'better-sqlite3':
            return {
                '"': '"',
                '`': '`',
                '[': ']',
            };
        case 'mysql':
        case 'mariadb':
            // a double quote opens a string literal in the default sql mode
            return { '`': '`' };
        default:
            return { '"': '"' };
    }
}

/**
 * A word: letters and digits of any script, `_`, `$`, `@` and `#`; on mysql and mariadb a `#`
 * starts a comment, so it ends the word there.
 */
function wordPattern(type: DataSourceOptions['type']): RegExp {
    return type === 'mysql' || type === 'mariadb' ? /[\p{L}\p{M}\p{N}_$@]+/uy : /[\p{L}\p{M}\p{N}_$@#]+/uy;
}

/**
 * The index after a word starting at `start`, or -1 when none starts there.
 */
function scanWord(text: string, start: number, pattern: RegExp): number {
    pattern.lastIndex = start;

    return pattern.test(text) ? pattern.lastIndex : -1;
}

/**
 * The index after a quoted run starting at `start` (the opening quote), or -1 when it does not
 * end. A doubled closing quote is part of the run; `backslash` lets a backslash escape the next
 * character (a cockroachdb `e'...'` literal, a mysql or mariadb literal).
 */
function scan(text: string, start: number, close: string, backslash: boolean): number {
    for (let i = start + 1; i < text.length; i++) {
        if (backslash && text[i] === '\\') {
            i++;
        } else if (text[i] === close) {
            if (text[i + 1] !== close) {
                return i + 1;
            }

            i++;
        }
    }

    return -1;
}

/**
 * The index after a postgres dollar-quoted body starting at `start` (`$$...$$`, `$tag$...$tag$`),
 * -1 when it does not end, or undefined when no dollar quote starts there (a `$1` parameter).
 */
function scanDollar(text: string, start: number): number | undefined {
    const match = /^\$(?:[A-Za-z_]\w*)?\$/.exec(text.slice(start));

    if (!match) {
        return undefined;
    }

    const end = text.indexOf(match[0], start + match[0].length);

    return end === -1 ? -1 : end + match[0].length;
}

/**
 * The index after an oracle q-quoted literal whose quote is at `start` (`q'[...]'`, `q'!...!'`):
 * the run up to the closing delimiter (`]`, `}`, `)`, `>` for an opening bracket, else the
 * delimiter itself) followed by a quote. -1 when it does not end or the delimiter is whitespace.
 */
function scanQuoted(text: string, start: number): number {
    const open = text[start + 1];

    if (open === undefined || /\s/.test(open)) {
        return -1;
    }

    const close = ({
        '[': ']',
        '{': '}',
        '(': ')',
        '<': '>',
    } as Record<string, string>)[open] ?? open;
    const end = text.indexOf(`${close}'`, start + 2);

    return end === -1 ? -1 : end + 2;
}

/**
 * The index after a comment starting at `start`, -1 for one which can not be read for sure (an
 * unterminated block, a mysql or mariadb `/*!` or mariadb `/*M!` executable comment), or
 * undefined when none starts there. A line comment (`--`; mysql and mariadb: `--` and a space or
 * control character, or `#`) runs to the end of the line, its line break included. A block
 * comment nests on postgres, cockroachdb and mssql.
 */
function scanComment(text: string, start: number, type: DataSourceOptions['type']): number | undefined {
    const mysql = type === 'mysql' || type === 'mariadb';
    const line = text.startsWith('--', start) && (!mysql || start + 2 >= text.length || text.charCodeAt(start + 2) <= 32);

    if (line || (mysql && text[start] === '#')) {
        const end = text.indexOf('\n', start);

        return end === -1 ? text.length : end + 1;
    }

    if (!text.startsWith('/*', start)) {
        return undefined;
    }

    // executed by the server: `/*!`, and on mariadb `/*M!` (mysql ignores the latter)
    if ((mysql && text[start + 2] === '!') || (type === 'mariadb' && text.startsWith('M!', start + 2))) {
        return -1;
    }

    const nested = type === 'postgres' || type === 'cockroachdb' || type === 'mssql';
    let depth = 1;

    for (let i = start + 2; i < text.length; i++) {
        if (nested && text.startsWith('/*', i)) {
            depth++;
            i++;
        } else if (text.startsWith('*/', i)) {
            depth--;
            i++;

            if (depth === 0) {
                return i + 1;
            }
        }
    }

    return -1;
}

/**
 * Split a catalogue expression of the dialect into tokens, or undefined when its quoting can not
 * be told apart for sure: a q-quote (`q'[...]'`, but on oracle), a national literal (`N'...'`,
 * but on mssql and oracle), an unterminated quote or comment, a mysql `/*!` or mariadb `/*M!`
 * executable comment, or a backtick outside mysql, mariadb and better-sqlite3. A comment is a
 * token of its own, kept as written. On mysql and mariadb (their default sql mode) a double
 * quote opens a string literal and a backslash escapes the next character of one. A caller then
 * leaves the text untouched: misreading a literal could change what it compares.
 */
export function tokenizeSnapshotExpression(text: string, type: DataSourceOptions['type']): SnapshotToken[] | undefined {
    const quotes = quotesOf(type);
    const dollar = type === 'postgres' || type === 'cockroachdb';
    const backslash = type === 'mysql' || type === 'mariadb';
    const word = wordPattern(type);
    const tokens: SnapshotToken[] = [];
    let i = 0;

    while (i < text.length) {
        const char = text[i];
        const previous = tokens.at(-1);
        // a prefix right before a quote: e'...', N'...', q'...', oracle nq'...'
        const prefixed = previous?.kind === 'word' && text.slice(i - previous.text.length, i) === previous.text;
        const prefix = prefixed ? previous.text.toLowerCase() : '';
        const dollarEnd = dollar && char === '$' ? scanDollar(text, i) : undefined;
        const commentEnd = scanComment(text, i, type);
        const wordEnd = scanWord(text, i, word);

        if (commentEnd !== undefined) {
            if (commentEnd === -1) {
                return undefined;
            }

            tokens.push({ kind: 'comment', text: text.slice(i, commentEnd) });
            i = commentEnd;
        } else if (char === '\'' && type === 'oracle' && (prefix === 'q' || prefix === 'nq')) {
            const end = scanQuoted(text, i);

            if (end === -1) {
                return undefined;
            }

            tokens.push({ kind: 'literal', text: text.slice(i, end) });
            i = end;
        } else if (char === '\'' || (backslash && char === '"')) {
            // mssql and oracle read a national literal like any other
            if (char === '\'' && (prefix === 'q' || prefix === 'nq' || (prefix === 'n' && type !== 'mssql' && type !== 'oracle'))) {
                return undefined;
            }

            const end = scan(text, i, char, backslash || prefix === 'e');

            if (end === -1) {
                return undefined;
            }

            tokens.push({ kind: 'literal', text: text.slice(i, end) });
            i = end;
        } else if (char === '`' && !quotes[char]) {
            return undefined;
        } else if (dollarEnd !== undefined) {
            if (dollarEnd === -1) {
                return undefined;
            }

            tokens.push({ kind: 'literal', text: text.slice(i, dollarEnd) });
            i = dollarEnd;
        } else if (quotes[char]) {
            const end = scan(text, i, quotes[char], false);

            if (end === -1) {
                return undefined;
            }

            tokens.push({ kind: 'identifier', text: text.slice(i, end) });
            i = end;
        } else if (wordEnd !== -1) {
            tokens.push({ kind: 'word', text: text.slice(i, wordEnd) });
            i = wordEnd;
        } else {
            tokens.push({ kind: 'other', text: char });
            i++;
        }
    }

    return tokens;
}

/**
 * The name a word or quoted identifier token stands for: a quoted one without its quotes and
 * with a doubled closing quote undone (`[a]]b]` -> `a]b`, `"a""b"` -> `a"b`), a word as written.
 */
export function decodeSnapshotName(token: SnapshotToken): string {
    if (token.kind !== 'identifier') {
        return token.text;
    }

    const close = token.text.at(-1) as string;

    return token.text.slice(1, -1).replaceAll(close + close, close);
}
