import { SchemaSnapshotError } from '../../../../errors/schema-snapshot';
import {
    assertNothingUnread,
    findParenthesized,
    joinParts,
    readTokens,
    splitElements,
    textOf,
} from '../normalize';
import { decodeSnapshotName } from '../tokens';
import type {
    SchemaSnapshotObject,
    SchemaSnapshotObjectKind,
    SnapshotReadContext,
    SnapshotReader,
} from '../types';
import { MYSQL_STATEMENTS, buildMysqlShowStatement } from './statements';

type Row = Record<string, unknown>;

type Type = 'mysql' | 'mariadb';

/**
 * The column of each `SHOW CREATE` statement which holds the definition, and the kind of the
 * object it defines.
 */
const SHOW: Record<string, [string, SchemaSnapshotObjectKind]> = {
    TABLE: ['Create Table', 'table'],
    SEQUENCE: ['Create Table', 'sequence'],
    VIEW: ['Create View', 'view'],
    TRIGGER: ['SQL Original Statement', 'trigger'],
    PROCEDURE: ['Create Procedure', 'routine'],
    FUNCTION: ['Create Function', 'routine'],
};

/**
 * Session sql modes under which `SHOW CREATE` quotes names with `"` or leaves options out
 * (mariadb `MYSQL323` and `MYSQL40` print `TYPE=` without charset, collation and index comments),
 * and `NO_BACKSLASH_ESCAPES`, under which a backslash in a literal is no escape: the text is
 * tokenized with backslash escapes, so a literal ending in `\` would swallow the text after it.
 */
const MODES = /\b(?:ANSI_QUOTES|NO_FIELD_OPTIONS|NO_KEY_OPTIONS|NO_TABLE_OPTIONS|MYSQL323|MYSQL40|NO_BACKSLASH_ESCAPES)\b/;

/**
 * A literal, a quoted name, the start of an executable comment (mariadb: also `/*M!`) or a
 * comment end.
 */
function unwrapPattern(type: Type): RegExp {
    const mariadb = type === 'mariadb' ? 'M?' : '';
    const literals = String.raw`'(?:\\[\s\S]|''|[^'\\])*'|"(?:\\[\s\S]|""|[^"\\])*"`;

    return new RegExp(`${literals}|\`(?:\`\`|[^\`])*\`|\\/\\*${mariadb}!\\d*|\\*\\/`, 'g');
}

/**
 * Unwrap the executable comments `SHOW CREATE TABLE` prints for the server's own version
 * (`/*!80023 INVISIBLE *\/`, `/*!50100 PARTITION BY ... *\/`, mariadb `/*M!100301 COMPRESSED*\/`),
 * outside literals and quoted names. The server runs them, so their content is part of the
 * definition.
 */
function unwrap(text: string, type: Type): string {
    let open = false;
    const out = text.replace(unwrapPattern(type), (match) => {
        if (match.startsWith('/*')) {
            if (open) {
                throw SchemaSnapshotError.notReadable('table', `executable comments of the definition nest: ${text}`);
            }

            open = true;

            return ' ';
        }

        if (match === '*/' && open) {
            open = false;

            return ' ';
        }

        return match;
    });

    if (open) {
        throw SchemaSnapshotError.notReadable('table', `an executable comment of the definition does not end: ${text}`);
    }

    return out;
}

/**
 * Refuse the definition of a temporary table or sequence: one of the session shadows the
 * permanent object of the same name, which the catalogue lists, in `SHOW CREATE`.
 */
function assertPermanent(name: string, text: string, kind: SchemaSnapshotObjectKind) {
    if (/^\s*CREATE\s+TEMPORARY\b/i.test(text)) {
        throw SchemaSnapshotError.notReadable(kind, `a temporary ${kind} of the session shadows ${name}`);
    }
}

/**
 * A table read from `SHOW CREATE TABLE`: the table object holds the options after the column
 * list (`AUTO_INCREMENT=n` removed) and its periods, each column its line without the name,
 * the primary key (`PRIMARY`) and each constraint (`CONSTRAINT name ...`, foreign key or check)
 * a constraint, each key (`[UNIQUE | FULLTEXT | SPATIAL | ...] KEY name ...`) an index.
 */
function tableOf(name: string, text: string, type: Type): SchemaSnapshotObject[] {
    assertPermanent(name, text, 'table');

    const tokens = readTokens(unwrap(text, type), type, 'table');
    const [open, close] = findParenthesized(tokens);

    if (close === -1) {
        throw SchemaSnapshotError.notReadable('table', `the column list of ${name} can not be found: ${text}`);
    }

    const tail = tokens.slice(close + 1);
    const counter = tail.findIndex((token, i) => token.text === 'AUTO_INCREMENT' && tail[i + 1]?.text === '=' && /^\d+$/.test(tail[i + 2]?.text ?? ''));

    if (counter !== -1) {
        tail.splice(counter, 3);
    }

    const periods: string[] = [];
    const objects: SchemaSnapshotObject[] = [];

    for (const element of splitElements(tokens.slice(open + 1, close).map((token) => token.text).join(''), type)) {
        const parts = readTokens(element, type, 'table');
        const named = parts.findIndex((token) => token.kind === 'identifier');
        const head = named === -1 ? '' : textOf(parts.slice(0, named), type);
        const definition = textOf(parts, type);

        if (parts[0].kind === 'identifier') {
            objects.push({
                kind: 'column',
                table: name,
                name: decodeSnapshotName(parts[0]),
                definition: textOf(parts.slice(1), type),
            });
        } else if (/^PRIMARY KEY\s*\(/.test(element)) {
            objects.push({
                kind: 'constraint',
                table: name,
                name: 'PRIMARY',
                definition,
            });
        } else if (/^PERIOD FOR\s/.test(element)) {
            periods.push(definition);
        } else if (head === 'CONSTRAINT' || /^(?:[A-Z]+ )*KEY$/.test(head)) {
            objects.push({
                kind: head === 'CONSTRAINT' ? 'constraint' : 'index',
                table: name,
                name: decodeSnapshotName(parts[named]),
                definition,
            });
        } else {
            throw SchemaSnapshotError.notReadable('table', `the element ${element} of ${name} is not a column, key, constraint or period`);
        }
    }

    return [
        {
            kind: 'table',
            table: null,
            name,
            definition: [textOf(tail, type), ...periods].join(', '),
        },
        ...objects,
    ];
}

/**
 * The definition of a view, trigger or routine without its `DEFINER=user@host` (the first
 * one, before the object keyword) and a trailing `;`, with whitespace collapsed.
 */
function withoutDefiner(text: string, type: Type, kind: SchemaSnapshotObjectKind): string {
    const tokens = readTokens(text, type, kind);
    const keyword = tokens.findIndex((token) => /^(?:VIEW|TRIGGER|PROCEDURE|FUNCTION)$/i.test(token.text));
    const start = tokens.findIndex((token, i) => i < keyword && /^DEFINER$/i.test(token.text) && tokens[i + 1]?.text === '=');
    let end = start;

    while (start !== -1 && end < keyword && !/^\s+$/.test(tokens[end].text)) {
        end++;
    }

    const kept = start === -1 ? tokens : [...tokens.slice(0, start), ...tokens.slice(end + 1)];

    while (kept.length > 0 && /^(?:;|\s+)$/.test(kept[kept.length - 1].text)) {
        kept.pop();
    }

    return textOf(kept, type);
}

/**
 * Whether mysql shows generated invisible primary keys in `SHOW CREATE TABLE`; a server before
 * 8.0.30 has no such keys (nor the variable: errno 1193).
 */
async function isGipkShown(context: SnapshotReadContext): Promise<boolean> {
    try {
        const [row] = await context.queryRunner.query(MYSQL_STATEMENTS.gipk) as Row[];

        return Number(row?.shown) !== 0;
    } catch (error) {
        const { errno, driverError } = error as { errno?: number, driverError?: { errno?: number } };

        if ((errno ?? driverError?.errno) === 1193) {
            return true;
        }

        throw error;
    }
}

/**
 * Read the current database of mysql (tested on 9.7) or mariadb (tested on 11.8) from the
 * server's own `SHOW CREATE` text; `information_schema` only lists the objects:
 *
 * - tables (see `tableOf`), comments inline (`COMMENT '...'`);
 * - views, triggers (on their table, with their `action_order`), procedures and functions
 *   (named by their name), without the definer. Triggers and routines run with the `sql_mode`
 *   and `collation_connection` of the session which created them and the database collation
 *   of that time, views with its `collation_connection`: each changes what the body means, so
 *   each is compared;
 * - mariadb sequences (the statement holds no current value).
 *
 * Events, mariadb packages and mysql JavaScript libraries refuse the snapshot, as does a
 * session whose sql mode makes `SHOW CREATE` quote names with `"` or leave options out, a
 * session or a trigger or routine under `NO_BACKSLASH_ESCAPES` (a trigger or routine under
 * `ANSI_QUOTES` too), a temporary table or sequence of the session shadowing a permanent one,
 * and a server lacking a catalogue column the listing reads. The frame strips the own database
 * qualifier. Everything of an excluded table goes with it.
 */
export const readMysqlSnapshot: SnapshotReader = async (context: SnapshotReadContext) => {
    const type = context.queryRunner.connection.options.type as Type;
    let version = 'unknown';
    const query = async (statement: string, kind: string) => {
        try {
            return await context.queryRunner.query(statement) as Row[];
        } catch (error) {
            const { errno, driverError } = error as { errno?: number, driverError?: { errno?: number } };

            // an unknown column or table: an older server
            if ([1054, 1109, 1146].includes(errno ?? driverError?.errno ?? 0)) {
                throw SchemaSnapshotError.notReadable(kind, `${type} ${version} lacks a catalogue column or table: ${(error as Error).message}`);
            }

            throw error;
        }
    };

    const [session] = await query(MYSQL_STATEMENTS.session, 'schema');

    version = session.version as string;

    if (MODES.test(session.mode as string) || Number(session.quoted) !== 1) {
        throw SchemaSnapshotError.notReadable('table', 'SHOW CREATE does not print backtick-quoted, complete definitions under ' +
            `sql_mode ${session.mode} and sql_quote_show_create ${session.quoted}`);
    }

    if (type === 'mysql' && !await isGipkShown(context)) {
        throw SchemaSnapshotError.notReadable('table', 'SHOW CREATE TABLE hides generated invisible primary keys under ' +
            'show_gipk_in_create_table_and_information_schema OFF');
    }

    assertNothingUnread([
        ...await query(MYSQL_STATEMENTS.unread, 'event'),
        ...Number(session.libraries) > 0 ? await query(MYSQL_STATEMENTS.libraries, 'library') : [],
    ], 'database');

    const objects: SchemaSnapshotObject[] = [];

    for (const row of await query(MYSQL_STATEMENTS.objects, 'table')) {
        const name = row.name as string;
        const table = (row.table ?? null) as string | null;
        const [column, kind] = SHOW[row.type as string] ?? [];

        if (!kind) {
            throw SchemaSnapshotError.notReadable(String(row.type).toLowerCase(), `the snapshot does not read the ${row.type} ${name}`);
        }

        // a trigger belongs to its table; tables, views and sequences share one namespace
        const owner = kind === 'routine' ? null : table ?? name;

        if (owner !== null && context.isExcluded(owner)) {
            continue;
        }

        const [show] = await query(buildMysqlShowStatement(row.type as string, name), kind);
        const text = show?.[column] as string | null | undefined;

        if (typeof text !== 'string') {
            throw SchemaSnapshotError.notReadable(kind, `the definition of the ${row.type} ${name} can not be seen (a missing privilege?)`);
        }

        if (kind === 'table') {
            objects.push(...tableOf(name, text, type));
        } else if (kind === 'sequence') {
            assertPermanent(name, text, kind);
            objects.push({
                kind,
                table,
                name,
                definition: textOf(readTokens(text, type, kind), type),
            });
        } else {
            // the body is read with backslash escapes and backtick-quoted names: one written
            // without them can be misread
            const mode = /\b(?:NO_BACKSLASH_ESCAPES|ANSI_QUOTES)\b/.exec(String(show.sql_mode));

            if (kind !== 'view' && mode) {
                throw SchemaSnapshotError.notReadable(kind, `the ${row.type} ${name} was created under ${mode[0]}, ` +
                    'whose literals and names the snapshot can not read for sure');
            }

            const order = kind === 'trigger' ? `[action_order=${row.order}]` : '';
            const settings = kind === 'view' ?
                `[collation_connection=${show.collation_connection}]` :
                `[sql_mode=${show.sql_mode}; collation_connection=${show.collation_connection}; ` +
                `database_collation=${show['Database Collation']}]`;

            objects.push({
                kind,
                table,
                name,
                definition: joinParts(withoutDefiner(text, type, kind), order, settings),
            });
        }
    }

    return objects;
};
