import type { DataSourceOptions } from 'typeorm';
import type { SnapshotToken } from './types';

/**
 * The identifier quotes of a dialect (opening to closing). A bracket quotes a name on mssql and
 * better-sqlite3 only: elsewhere it is array punctuation (cockroachdb `ARRAY['x':::STRING]`, `STRING[]`).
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
            return { '"': '"', '`': '`' };
        default:
            return { '"': '"' };
    }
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
 * Split a catalogue expression of the dialect into tokens, or undefined when its quoting can not
 * be told apart for sure: a comment (`--`, `/*`, mysql and mariadb `#`), an oracle q-quote (`q'[...]'`), a national
 * literal (`N'...'`), a quote character inside a quoted identifier, an unterminated quote, or a
 * backtick outside mysql, mariadb and better-sqlite3. A backslash escapes the next character of a
 * mysql or mariadb literal (their default sql mode). A caller then leaves the text untouched:
 * misreading a literal could change what it compares.
 */
export function tokenizeSnapshotExpression(text: string, type: DataSourceOptions['type']): SnapshotToken[] | undefined {
    const quotes = quotesOf(type);
    const dollar = type === 'postgres' || type === 'cockroachdb';
    const backslash = type === 'mysql' || type === 'mariadb';
    const tokens: SnapshotToken[] = [];
    let i = 0;

    while (i < text.length) {
        const char = text[i];
        const previous = tokens.at(-1);
        // a one letter prefix right before a quote: e'...', N'...', q'...'
        const prefixed = previous?.kind === 'word' && previous.text.length === 1 && text[i - 1] === previous.text;
        const dollarEnd = dollar && char === '$' ? scanDollar(text, i) : undefined;

        if (text.startsWith('--', i) || text.startsWith('/*', i) || (backslash && char === '#')) {
            return undefined;
        }

        if (char === '\'') {
            if (prefixed && /^[qn]$/i.test(previous.text)) {
                return undefined;
            }

            const end = scan(text, i, '\'', backslash || (prefixed && /^e$/i.test(previous.text)));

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
            const end = scan(text, i, quotes[char], backslash && char === '"');

            if (end === -1 || text.slice(i + 1, end - 1).includes('\'')) {
                return undefined;
            }

            tokens.push({ kind: 'identifier', text: text.slice(i, end) });
            i = end;
        } else if (/[\w$#@]/.test(char)) {
            const match = /^[\w$#@]+/.exec(text.slice(i)) as RegExpExecArray;

            tokens.push({ kind: 'word', text: match[0] });
            i += match[0].length;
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
