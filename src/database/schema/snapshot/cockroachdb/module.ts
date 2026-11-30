import { SchemaSnapshotError } from '../../../../errors/schema-snapshot';
import { isExcluded, splitElements } from '../normalize';
import type { PostgresStatement } from '../postgres/types';
import { stripSnapshotOwnQualifier } from '../qualifier';
import { decodeSnapshotName, tokenizeSnapshotExpression } from '../tokens';
import type {
    SchemaSnapshotObject,
    SchemaSnapshotObjectKind,
    SnapshotReadContext,
    SnapshotReader,
    SnapshotToken,
} from '../types';
import { buildCockroachStatements, buildCockroachTriggerStatements } from './statements';

type Row = Record<string, string | null>;

type Session = {
    database: string,
    triggers: boolean,
    version: string,
};

/**
 * A table's implicit primary key column (`rowid`, or `rowid_1` and so on when a column has that
 * name), without its name.
 */
const IMPLICIT_ROWID = 'INT8 NOT VISIBLE NOT NULL DEFAULT unique_rowid()';

function tokensOf(text: string, kind: SchemaSnapshotObjectKind): SnapshotToken[] {
    const tokens = tokenizeSnapshotExpression(text, 'cockroachdb');

    if (!tokens) {
        throw SchemaSnapshotError.notReadable(kind, `the quoting of the definition can not be read for sure: ${text}`);
    }

    return tokens;
}

function textOf(tokens: SnapshotToken[]): string {
    return tokens.map((token) => token.text).join('').trim();
}

function isName(token: SnapshotToken | undefined): boolean {
    return token?.kind === 'word' || token?.kind === 'identifier';
}

/**
 * The index of the first opening parenthesis and of the one closing it (-1 when none does).
 */
function closingOf(tokens: SnapshotToken[]): [number, number] {
    const open = tokens.findIndex((token) => token.text === '(');
    let depth = 0;

    for (let i = open; open !== -1 && i < tokens.length; i++) {
        if (tokens[i].text === '(') {
            depth++;
        } else if (tokens[i].text === ')' && --depth === 0) {
            return [open, i];
        }
    }

    return [open, -1];
}

/**
 * The statement itself, without the `COMMENT ON` statements the catalogue appends (the comments
 * are read from their own catalogue). Any other appended statement is refused: it would hold
 * something the snapshot does not read.
 */
function statementOf(text: string, kind: SchemaSnapshotObjectKind): SnapshotToken[] {
    const statements: SnapshotToken[][] = [[]];

    for (const token of tokensOf(text, kind)) {
        if (token.text === ';') {
            statements.push([]);
        } else {
            statements[statements.length - 1].push(token);
        }
    }

    for (const appended of statements.slice(1)) {
        if (textOf(appended) && !/^COMMENT\s+ON\s/.test(textOf(appended))) {
            throw SchemaSnapshotError.notReadable(kind, `a statement the snapshot does not read is part of the definition: ${textOf(appended)}`);
        }
    }

    return statements[0];
}

/**
 * Remove the own database qualifier the catalogue writes before a schema qualified name
 * (`defaultdb.app.t`), outside literals. Inside a routine body or a `'app.s'::REGCLASS` literal,
 * which the frame does not touch, the own schema qualifier goes too.
 */
function unqualify(tokens: SnapshotToken[], database: string, schema: string): string {
    const isDatabase = (i: number) => isName(tokens[i]) && decodeSnapshotName(tokens[i]) === database &&
        tokens[i + 1]?.text === '.' && isName(tokens[i + 2]) && tokens[i + 3]?.text === '.' && isName(tokens[i + 4]) &&
        tokens[i - 1]?.text !== '.';
    const nested = (text: string) => {
        const inner = tokenizeSnapshotExpression(text, 'cockroachdb');

        return inner ? stripSnapshotOwnQualifier(unqualify(inner, database, schema), schema, 'cockroachdb') : text;
    };

    return tokens.map((token, i) => {
        if (isDatabase(i) || (token.text === '.' && isDatabase(i - 1))) {
            return '';
        }

        const body = token.kind === 'literal' ? /^(\$\w*\$)([\s\S]*)\1$/.exec(token.text) : null;

        if (body) {
            return body[1] + nested(body[2]) + body[1];
        }

        if (token.kind === 'literal' && token.text.startsWith('\'') && textOf(tokens.slice(i + 1, i + 4)) === '::REGCLASS') {
            return `'${nested(token.text.slice(1, -1).replaceAll('\'\'', '\'')).replaceAll('\'', '\'\'')}'`;
        }

        return token.text;
    }).join('');
}

/**
 * A table read from its statement: the table object holds its column families and the options
 * after the column list (`WITH (...)`, `PARTITION BY ...`), each column its element without the
 * name, each constraint (`CONSTRAINT name ...`) and index (`[UNIQUE | INVERTED ...] INDEX name ...`)
 * its element. The implicit primary key column and its primary key are left out. The column
 * names must match those the catalogue reports, else the text is refused rather than misread.
 */
function tableOf(name: string, tokens: SnapshotToken[], reported: string[]): SchemaSnapshotObject[] {
    const [open, close] = closingOf(tokens);

    if (close === -1) {
        throw SchemaSnapshotError.notReadable('table', `the column list of ${name} can not be found: ${textOf(tokens)}`);
    }

    const families: string[] = [];
    const objects: SchemaSnapshotObject[] = [];

    for (const element of splitElements(textOf(tokens.slice(open + 1, close)), 'cockroachdb')) {
        const parts = tokensOf(element, 'table');
        // the printer writes keywords in upper case and quotes a name which is not lower case
        const keywords = parts.findIndex((token) => !/^(?:[A-Z]+|\s)$/.test(token.text));
        const head = textOf(parts.slice(0, keywords));
        const key = head.split(/\s+/).at(-1);

        if (!head) {
            objects.push({
                kind: 'column',
                table: name,
                name: decodeSnapshotName(parts[0]),
                definition: textOf(parts.slice(1)),
            });
        } else if (key === 'FAMILY') {
            families.push(element);
        } else if ((key === 'CONSTRAINT' && head === key) || key === 'INDEX') {
            objects.push({
                kind: key === 'INDEX' ? 'index' : 'constraint',
                table: name,
                name: decodeSnapshotName(parts[keywords]),
                definition: element,
            });
        } else {
            throw SchemaSnapshotError.notReadable('table', `the element ${element} of ${name} is not a column, constraint, index or family`);
        }
    }

    const columns = objects.filter((object) => object.kind === 'column');
    const read = columns.map((column) => column.name).sort().join('\0');

    if (read !== [...reported].sort().join('\0')) {
        throw SchemaSnapshotError.notReadable('column', `the columns of ${name} can not be told apart in its definition: ${textOf(tokens)}`);
    }

    // CONSTRAINT <name> PRIMARY KEY (<column> ASC) on the implicit column
    const implicit = objects.flatMap((object) => {
        const parts = object.kind === 'constraint' ? tokensOf(object.definition, 'constraint').filter((token) => token.text.trim()) : [];
        const shape = parts.map((token, i) => (i === 1 || i === 5 ? '?' : token.text)).join(' ');
        const column = shape === 'CONSTRAINT ? PRIMARY KEY ( ? ASC )' ?
            columns.find((candidate) => candidate.name === decodeSnapshotName(parts[5]) && candidate.definition === IMPLICIT_ROWID) :
            undefined;

        return column ? [object, column] : [];
    });

    return [
        {
            kind: 'table',
            table: null,
            name,
            // a renamed implicit key column: `ALTER TABLE t RENAME COLUMN rowid TO x` is no fresh `t`
            definition: [
                ...families,
                textOf(tokens.slice(close + 1)),
                implicit.length > 0 && implicit[1].name !== 'rowid' && `IMPLICIT KEY ${implicit[1].name}`,
            ].filter((part) => part).join(', '),
        },
        ...objects.filter((object) => !implicit.includes(object)),
    ];
}

/**
 * The triggers of a table, with `DISABLE` for a disabled one. v24.3 can not show a trigger whose
 * name needs quotes (`SHOW CREATE TRIGGER` does not find it, however it is written), and the
 * trigger statements fail without a privilege on the table: both refuse the snapshot.
 */
async function readTriggers(
    query: (statement: string) => Promise<Row[]>,
    schema: string,
    table: string,
    version: string,
    definitionOf: (text: string) => string,
): Promise<SchemaSnapshotObject[]> {
    const trigger = buildCockroachTriggerStatements(schema, table);
    const objects: SchemaSnapshotObject[] = [];

    try {
        for (const row of await query(trigger.list)) {
            const [token, ...rest] = tokensOf(row.name as string, 'trigger');

            if (rest.length > 0 || !isName(token) || token.kind === 'identifier') {
                throw SchemaSnapshotError.notReadable('trigger', `cockroachdb ${version} can not show the trigger ${row.name} on ${table}`);
            }

            const [{ create_statement: statement }] = await query(trigger.show(decodeSnapshotName(token)));

            objects.push({
                kind: 'trigger',
                table,
                name: decodeSnapshotName(token),
                definition: [definitionOf(statement as string), !row.enabled && 'DISABLE'].filter((part) => part).join(' '),
            });
        }
    } catch (error) {
        if ((error as { code?: string }).code === '42501') {
            throw SchemaSnapshotError.notReadable('trigger', `the triggers of ${table} can not be read without a privilege on it`);
        }

        throw error;
    }

    return objects;
}

/**
 * Read the target schema of cockroachdb (tested on v24.3) from its canonical statements
 * (`crdb_internal.create_*_statements`, `SHOW CREATE TRIGGER`):
 *
 * - tables (see `tableOf`), views and materialized views, each statement as the catalogue
 *   prints it;
 * - sequences, with the column one is owned by (`OWNED BY`, an identity's sequence); the
 *   statement holds no current value;
 * - enum and composite types, functions and procedures (named `name(arguments)` as printed);
 * - triggers, with `DISABLE` for a disabled one, on a cluster at v24.3 or later (none can exist
 *   before);
 * - comments, named like those of postgres: `table`, `column.<name>`, `index.<name>`,
 *   `constraint.<name>` on their table, `type.<name>` on none.
 *
 * The catalogue qualifies names with the database and schema: the own database is removed here,
 * the frame strips the own schema (inside a routine body or a `REGCLASS` literal this reader
 * strips both). A comment on another object kind refuses the snapshot. Everything of an
 * excluded table goes with it, a sequence it owns too.
 */
export const readCockroachSnapshot: SnapshotReader = async (context: SnapshotReadContext) => {
    const statements = buildCockroachStatements(context.schema);
    let version = 'unknown';
    const query = async (statement: PostgresStatement | string) => {
        try {
            return (typeof statement === 'string' ?
                await context.queryRunner.query(statement) :
                await context.queryRunner.query(statement.query, statement.parameters)) as Row[];
        } catch (error) {
            const { code, driverError } = error as { code?: string, driverError?: { code?: string } };

            // an undefined table, column or function: an older cluster (no procedure statements before v23.2)
            if (['42P01', '42703', '42883'].includes(code ?? driverError?.code ?? '')) {
                throw SchemaSnapshotError.notReadable('schema', `cockroachdb ${version} lacks a catalogue table, column or function: ` +
                    `${(error as Error).message}`);
            }

            throw error;
        }
    };
    const [session] = await query(statements.session) as unknown as Session[];

    version = session.version;

    const unread = await query(statements.unread);

    if (unread.length > 0) {
        const names = unread.map((row) => `${row.kind} ${row.name}`).join(', ');

        throw SchemaSnapshotError.notReadable(unread[0].kind as string, `the schema holds objects the snapshot does not read: ${names}`);
    }

    const kept = (table: string | null) => table === null || !isExcluded(context, table);
    const definitionOf = (text: string, kind: SchemaSnapshotObjectKind) => unqualify(statementOf(text, kind), session.database, context.schema);
    const columns = await query(statements.columns);
    const owners = new Map((await query(statements.owners)).map((row) => [row.name, row]));
    const objects: SchemaSnapshotObject[] = [];
    const tables: string[] = [];

    for (const row of await query(statements.relations)) {
        const name = row.name as string;
        const owner = owners.get(name);

        if (row.type !== 'table' && row.type !== 'view' && row.type !== 'sequence') {
            throw SchemaSnapshotError.notReadable(row.type as string, `the snapshot does not read the ${row.type} ${name}`);
        }

        if (row.type === 'table' && kept(name)) {
            tables.push(name);
            objects.push(...tableOf(name, tokensOf(definitionOf(row.statement as string, 'table'), 'table'), columns
                .filter((column) => column.table === name)
                .map((column) => column.name as string)));
        } else if (row.type !== 'table' && kept(name) && kept(owner?.table ?? null)) {
            const kind = row.type === 'sequence' ? 'sequence' : 'view';

            objects.push({
                kind,
                table: null,
                name,
                definition: [definitionOf(row.statement as string, kind), owner && `OWNED BY ${owner.owner}`].filter((part) => part).join(' '),
            });
        }
    }

    for (const row of await query(statements.types)) {
        objects.push({
            kind: 'type',
            table: null,
            name: row.name as string,
            definition: definitionOf(row.statement as string, 'type'),
        });
    }

    for (const row of await query(statements.routines)) {
        const tokens = statementOf(row.statement as string, 'routine');
        const [open, close] = closingOf(tokens);

        objects.push({
            kind: 'routine',
            table: null,
            name: `${row.name}(${textOf(tokens.slice(open + 1, close))})`,
            definition: unqualify(tokens, session.database, context.schema),
        });
    }

    for (const row of await query(statements.comments)) {
        if (kept(row.table)) {
            objects.push({
                kind: 'comment',
                table: row.table,
                name: row.name as string,
                definition: row.definition as string,
            });
        }
    }

    for (const table of session.triggers ? tables : []) {
        objects.push(...await readTriggers(query, context.schema, table, session.version, (text) => definitionOf(text, 'trigger')));
    }

    return objects;
};
