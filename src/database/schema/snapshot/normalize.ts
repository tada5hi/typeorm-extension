import type { DataSourceOptions } from 'typeorm';
import { SchemaSnapshotError } from '../../../errors/schema-snapshot';
import { tokenizeSnapshotExpression } from './tokens';
import type { SchemaSnapshotObject, SnapshotToken } from './types';

/**
 * Collapse every whitespace run outside literals, quoted identifiers and comments to one
 * space, and trim. Text whose quoting can not be read for sure is returned unchanged.
 */
export function collapseWhitespace(text: string, type: DataSourceOptions['type']): string {
    const tokens = tokenizeSnapshotExpression(text, type);

    if (!tokens) {
        return text;
    }

    let out = '';

    for (const token of tokens) {
        if (token.kind !== 'other' || !/\s/.test(token.text)) {
            out += token.text;
        } else if (!/\s$/.test(out)) {
            // after a line comment its line break stands in for the run
            out += ' ';
        }
    }

    return out.trim();
}

/**
 * Split the body of a `CREATE TABLE (...)` at its top-level commas (not inside a literal, a
 * quoted identifier, parentheses or array brackets) into trimmed elements.
 *
 * Comments are kept with the element they stand in.
 *
 * @throws SchemaSnapshotError when the quoting of the body can not be read for sure (an
 * unterminated comment, for instance): a wrong split would compare the wrong elements.
 */
export function splitElements(body: string, type: DataSourceOptions['type']): string[] {
    const tokens = tokenizeSnapshotExpression(body, type);

    if (!tokens) {
        throw SchemaSnapshotError.notReadable('table', `the elements of the table definition can not be told apart for sure: ${body}`);
    }

    const elements: string[] = [''];
    let depth = 0;

    for (const token of tokens) {
        if (token.kind === 'other' && (token.text === '(' || token.text === '[')) {
            depth++;
        } else if (token.kind === 'other' && (token.text === ')' || token.text === ']')) {
            depth--;
        }

        if (depth === 0 && token.kind === 'other' && token.text === ',') {
            elements.push('');
        } else {
            elements[elements.length - 1] += token.text;
        }
    }

    return elements.map((element) => element.trim()).filter((element) => element.length > 0);
}

/**
 * A mysql / mariadb identifier for a `SHOW CREATE ...` statement, which takes no parameters.
 */
export function escapeMysqlIdentifier(name: string): string {
    return `\`${name.replaceAll('`', '``')}\``;
}

/**
 * sqlite folds the ASCII letters of a name only: `Ä` and `ä` name two tables.
 */
function foldAscii(name: string): string {
    return name.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
}

/**
 * The predicate telling whether a table is left out of the snapshot (migrations, metadata or
 * `ignoreTables`), with every object belonging to it. On better-sqlite3, whose names are
 * case-insensitive, a name is compared the way sqlite does (`ON LEGACY` names the table
 * `legacy`); elsewhere exactly.
 */
export function buildExcludedPredicate(names: string[], type: DataSourceOptions['type']): (table: string) => boolean {
    if (type !== 'better-sqlite3') {
        const excluded = new Set(names);

        return (table) => excluded.has(table);
    }

    const excluded = new Set(names.map(foldAscii));

    return (table) => excluded.has(foldAscii(table));
}

/**
 * The tokens of a definition.
 *
 * @throws SchemaSnapshotError (for the object kind) when its quoting can not be read for sure.
 */
export function readTokens(text: string, type: DataSourceOptions['type'], kind: string): SnapshotToken[] {
    const tokens = tokenizeSnapshotExpression(text, type);

    if (!tokens) {
        throw SchemaSnapshotError.notReadable(kind, `the quoting of the definition can not be read for sure: ${text}`);
    }

    return tokens;
}

/**
 * The index of the first opening parenthesis and of the one closing it; the second is -1 when
 * none does (or there is no opening one).
 */
export function findParenthesized(tokens: SnapshotToken[]): [number, number] {
    const open = tokens.findIndex((token) => token.kind === 'other' && token.text === '(');
    let depth = 0;

    for (let i = open; open !== -1 && i < tokens.length; i++) {
        if (tokens[i].kind === 'other' && tokens[i].text === '(') {
            depth++;
        } else if (tokens[i].kind === 'other' && tokens[i].text === ')' && --depth === 0) {
            return [open, i];
        }
    }

    return [open, -1];
}

/**
 * The text of tokens, its whitespace collapsed (see `collapseWhitespace`), or only trimmed.
 */
export function textOf(tokens: SnapshotToken[], type: DataSourceOptions['type'], collapse = true): string {
    const text = tokens.map((token) => token.text).join('');

    return collapse ? collapseWhitespace(text, type) : text.trim();
}

/**
 * The parts which apply, joined by a space.
 */
export function joinParts(...parts: (string | false | null | undefined)[]): string {
    return parts.filter((part) => !!part).join(' ');
}

/**
 * Refuse a schema (or database) holding objects of a kind the reader does not read, each row
 * naming its `kind` and `name`.
 */
export function assertNothingUnread(rows: Record<string, unknown>[], scope = 'schema'): void {
    if (rows.length === 0) {
        return;
    }

    const names = rows.map((row) => `${row.kind} ${row.name}`).join(', ');

    throw SchemaSnapshotError.notReadable(String(rows[0].kind), `the ${scope} holds objects the snapshot does not read: ${names}`);
}

/**
 * A code point order of two texts, independent of the locale.
 */
export function compareText(a: string, b: string): number {
    if (a < b) {
        return -1;
    }

    return a > b ? 1 : 0;
}

/**
 * The objects sorted by kind, then table (none first), then name, then definition (so equal
 * keys sort the same way every time).
 */
export function sortSnapshotObjects(objects: SchemaSnapshotObject[]): SchemaSnapshotObject[] {
    return [...objects].sort((a, b) => compareText(a.kind, b.kind) ||
        compareText(a.table ?? '', b.table ?? '') ||
        compareText(a.name, b.name) ||
        compareText(a.definition, b.definition));
}
