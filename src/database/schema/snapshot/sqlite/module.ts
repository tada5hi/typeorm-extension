import { SchemaSnapshotError } from '../../../../errors/schema-snapshot';
import { collapseWhitespace, isExcluded, splitElements } from '../normalize';
import { decodeSnapshotName, tokenizeSnapshotExpression } from '../tokens';
import type {
    SchemaSnapshotObject,
    SchemaSnapshotObjectKind,
    SnapshotReadContext,
    SnapshotReader,
    SnapshotToken,
} from '../types';
import { SQLITE_COLUMNS, SQLITE_OBJECTS } from './statements';

type ObjectRow = {
    type: string,
    name: string,
    table: string,
    sql: string,
};

/**
 * The first word of a table constraint; a column name can not be one of them unquoted.
 */
const CONSTRAINT_START = /^(?:CONSTRAINT|PRIMARY|UNIQUE|CHECK|FOREIGN)$/i;

/**
 * The tokens of a definition, a comment replaced by a space: comments never count.
 */
function tokensOf(text: string, kind: SchemaSnapshotObjectKind): SnapshotToken[] {
    const tokens = tokenizeSnapshotExpression(text, 'better-sqlite3');

    if (!tokens) {
        throw SchemaSnapshotError.notReadable(kind, `the quoting of the definition can not be read for sure: ${text}`);
    }

    return tokens.map((token) => (token.kind === 'comment' ? { kind: 'other', text: ' ' } : token));
}

/**
 * A column name: sqlite also takes a string literal for one (fts shadow tables: `'c0a'`).
 */
function nameOf(token: SnapshotToken): string {
    return token.kind === 'literal' ? token.text.slice(1, -1).replaceAll('\'\'', '\'') : decodeSnapshotName(token);
}

function textOf(tokens: SnapshotToken[]): string {
    return collapseWhitespace(tokens.map((token) => token.text).join(''), 'better-sqlite3');
}

/**
 * The first token which is not whitespace, and the tokens after it.
 */
function shift(tokens: SnapshotToken[]): [SnapshotToken | undefined, SnapshotToken[]] {
    const index = tokens.findIndex((token) => token.kind !== 'other' || !/^\s$/.test(token.text));

    return index === -1 ? [undefined, []] : [tokens[index], tokens.slice(index + 1)];
}

/**
 * The index of the parenthesis closing the one at `open`, or -1.
 */
function closingOf(tokens: SnapshotToken[], open: number): number {
    let depth = 0;

    for (let i = open; i < tokens.length; i++) {
        if (tokens[i].kind === 'other' && tokens[i].text === '(') {
            depth++;
        } else if (tokens[i].kind === 'other' && tokens[i].text === ')' && --depth === 0) {
            return i;
        }
    }

    return -1;
}

/**
 * A table read from its `CREATE TABLE` text, which sqlite itself parses: the table object holds
 * the options after the column list (`WITHOUT ROWID`, `STRICT`), each column its element without
 * the name (type, constraints, default, collation, generated expression), each table constraint
 * its element, named by its name or, unnamed, `#`. The element names must match the
 * columns sqlite reports, else the text is refused rather than misread.
 */
async function readTable(context: SnapshotReadContext, row: ObjectRow): Promise<SchemaSnapshotObject[]> {
    const tokens = tokensOf(row.sql, 'table');

    // a virtual table's arguments belong to its module, not a column list
    if (/^CREATE\s+VIRTUAL\s/i.test(row.sql)) {
        return [{
            kind: 'table',
            table: null,
            name: row.name,
            definition: textOf(tokens),
        }];
    }

    const open = tokens.findIndex((token) => token.kind === 'other' && token.text === '(');
    const close = open === -1 ? -1 : closingOf(tokens, open);

    if (close === -1) {
        throw SchemaSnapshotError.notReadable('table', `the column list of ${row.name} can not be found: ${row.sql}`);
    }

    const objects: SchemaSnapshotObject[] = [{
        kind: 'table',
        table: null,
        name: row.name,
        definition: textOf(tokens.slice(close + 1)),
    }];
    const names: string[] = [];
    const body = tokens.slice(open + 1, close).map((token) => token.text).join('');

    for (const element of splitElements(body, 'better-sqlite3')) {
        const [head, rest] = shift(tokensOf(element, 'table')) as [SnapshotToken, SnapshotToken[]];

        if (head.kind === 'word' && CONSTRAINT_START.test(head.text)) {
            const [name, after] = /^CONSTRAINT$/i.test(head.text) ? shift(rest) : [undefined, []];

            objects.push({
                kind: 'constraint',
                table: row.name,
                name: name ? decodeSnapshotName(name) : '#',
                definition: name ? textOf(after) : textOf([head, ...rest]),
            });
        } else {
            names.push(nameOf(head));
            objects.push({
                kind: 'column',
                table: row.name,
                name: names.at(-1) as string,
                definition: textOf(rest),
            });
        }
    }

    const columns = await context.queryRunner.query(SQLITE_COLUMNS, [row.name]) as { name: string }[];
    const reported = columns.map((column) => column.name).join('\0');

    if (reported !== names.join('\0')) {
        throw SchemaSnapshotError.notReadable('column', `the columns of ${row.name} can not be told apart in its definition: ${row.sql}`);
    }

    return objects;
}

/**
 * Read the main database of better-sqlite3 from `sqlite_master`: tables (see `readTable`),
 * indexes (autoindexes are covered by the constraint they back), views and triggers, each as
 * written with comments dropped and whitespace collapsed. Case and quoting are kept, so an
 * equivalent text written another way is a (spurious) difference.
 */
export const readSqliteSnapshot: SnapshotReader = async (context) => {
    let rows: ObjectRow[];

    try {
        rows = await context.queryRunner.query(SQLITE_OBJECTS) as ObjectRow[];
    } catch (error) {
        // sqlite before 3.37 has no pragma_table_list
        if (/no such (?:table|column|function)\b/.test((error as Error).message)) {
            throw SchemaSnapshotError.notReadable('table', `sqlite 3.37 or later is needed: ${(error as Error).message}`);
        }

        throw error;
    }

    const objects: SchemaSnapshotObject[] = [];

    for (const row of rows) {
        const kind = row.type as SchemaSnapshotObjectKind;

        // an index or trigger belongs to its table; a view stands for itself
        if (!isExcluded(context, kind === 'index' || kind === 'trigger' ? row.table : row.name)) {
            if (kind === 'table') {
                objects.push(...await readTable(context, row));
            } else {
                objects.push({
                    kind,
                    table: kind === 'view' ? null : row.table,
                    name: row.name,
                    definition: textOf(tokensOf(row.sql, kind)),
                });
            }
        }
    }

    return objects;
};
