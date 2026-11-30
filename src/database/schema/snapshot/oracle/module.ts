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
import { ORACLE_STATEMENTS } from './statements';

type Row = Record<string, string | number | null>;

function tokensOf(text: string, kind: string): SnapshotToken[] {
    const tokens = tokenizeSnapshotExpression(text, 'oracle');

    if (!tokens) {
        throw SchemaSnapshotError.notReadable(kind, `the quoting of the definition can not be read for sure: ${text}`);
    }

    return tokens;
}

function textOf(tokens: SnapshotToken[]): string {
    return collapseWhitespace(tokens.map((token) => token.text).join(''), 'oracle');
}

function isBlank(token: SnapshotToken | undefined): boolean {
    return !!token && token.kind === 'other' && /^\s$/.test(token.text);
}

/**
 * The tokens without whitespace (but inside a literal or a quoted name).
 */
function wordsOf(tokens: SnapshotToken[]): SnapshotToken[] {
    return tokens.filter((token) => !isBlank(token));
}

/**
 * A name the server generated (numbered per database) as `"#"`, so that two databases built
 * alike agree.
 */
function scrub(tokens: SnapshotToken[], generated: Set<string>): SnapshotToken[] {
    return tokens.map((token) => (token.kind === 'identifier' && generated.has(decodeSnapshotName(token)) ?
        { kind: 'identifier', text: '"#"' } :
        token));
}

/**
 * The tokens without each run of words `length` finds (the number of words of the run starting
 * at word `i`, 0 for none), and without the whitespace inside it.
 */
function without(tokens: SnapshotToken[], length: (words: SnapshotToken[], i: number) => number): SnapshotToken[] {
    const words = wordsOf(tokens);
    const dropped = new Set<SnapshotToken>();

    for (let i = 0; i < words.length; i++) {
        const run = length(words, i);

        words.slice(i, i + run).forEach((word) => dropped.add(word));
        i += Math.max(run - 1, 0);
    }

    return tokens.filter((token) => !dropped.has(token));
}

/**
 * Without `START WITH <n>`: the high-water mark of a sequence, and of an identity column after
 * `START WITH LIMIT VALUE`.
 */
function withoutStart(tokens: SnapshotToken[]): SnapshotToken[] {
    return without(tokens, (words, i) => {
        const sign = Number(words[i + 2]?.text === '-');
        const start = words[i].text === 'START' && words[i + 1]?.text === 'WITH' && /^\d+$/.test(words[i + 2 + sign]?.text ?? '');

        return start ? 3 + sign : 0;
    });
}

/**
 * A materialized view without what `GET_DDL` prints of its storage whatever the transforms
 * (`PCTFREE n`, `PCTUSED n`, `INITRANS n`, `MAXTRANS n`, `NOCOMPRESS`, `LOGGING`, `NOLOGGING`,
 * also of its index) and without `SEGMENT CREATION DEFERRED | IMMEDIATE`, which its first rows
 * turn to immediate; only before the `AS` of its query, which is kept as written.
 */
function materializedOf(tokens: SnapshotToken[]): SnapshotToken[] {
    let depth = 0;
    const query = tokens.findIndex((token) => {
        depth += Number(token.text === '(') - Number(token.text === ')');

        return depth === 0 && token.kind === 'word' && token.text === 'AS';
    });
    const end = query === -1 ? tokens.length : query;
    const head = without(tokens.slice(0, end), (words, i) => {
        if (/^(?:PCTFREE|PCTUSED|INITRANS|MAXTRANS)$/.test(words[i].text) && /^\d+$/.test(words[i + 1]?.text ?? '')) {
            return 2;
        }

        if (words[i].text === 'SEGMENT' && words[i + 1]?.text === 'CREATION' && /^(?:DEFERRED|IMMEDIATE)$/.test(words[i + 2]?.text ?? '')) {
            return 3;
        }

        return Number(/^(?:NOCOMPRESS|LOGGING|NOLOGGING)$/.test(words[i].text));
    });

    return [...head, ...tokens.slice(end)];
}

/**
 * The statements of the `GET_DDL` text of a table, which holds more than one where a
 * constraint uses an index of its own (`CREATE INDEX`, `ALTER TABLE ... ADD`): split before
 * each `CREATE` or `ALTER` outside parentheses.
 */
function statementsOf(tokens: SnapshotToken[]): SnapshotToken[][] {
    const statements: SnapshotToken[][] = [[]];
    let depth = 0;

    for (const token of tokens) {
        depth += Number(token.text === '(') - Number(token.text === ')');

        if (depth === 0 && token.kind === 'word' && /^(?:CREATE|ALTER)$/.test(token.text) && wordsOf(statements.at(-1) as SnapshotToken[]).length > 0) {
            statements.push([]);
        }

        (statements.at(-1) as SnapshotToken[]).push(token);
    }

    return statements;
}

/**
 * A constraint of a table: its definition after `CONSTRAINT <name>`, named `#` when the name
 * was generated (`GET_DDL` leaves it out).
 */
function constraintOf(table: string, tokens: SnapshotToken[]): SchemaSnapshotObject {
    const words = wordsOf(tokens);
    const named = words[0]?.text === 'CONSTRAINT' && words[1]?.kind === 'identifier';
    const rest = named ? tokens.slice(tokens.indexOf(words[1]) + 1) : tokens;
    const definition = textOf(rest);

    if (!/^(?:CHECK|PRIMARY KEY|UNIQUE|FOREIGN KEY)\b/.test(definition)) {
        throw SchemaSnapshotError.notReadable('table', `the element ${textOf(tokens)} of ${table} is not a column or constraint`);
    }

    return {
        kind: 'constraint',
        table,
        name: named ? decodeSnapshotName(words[1]) : '#',
        definition,
    };
}

/**
 * A table read from its `GET_DDL` text: the table object holds the statement without its
 * element list (temporary, organization, partitioning, ...), each element a column (keyed by
 * name, without `START WITH` of an identity) or a constraint, and each `ALTER TABLE ... ADD`
 * after it a constraint. Its `CREATE INDEX` statements are read with the indexes.
 */
function tableOf(name: string, text: string, generated: Set<string>): SchemaSnapshotObject[] {
    const [create, ...others] = statementsOf(scrub(tokensOf(text, 'table'), generated));
    const open = create.findIndex((token) => token.text === '(');
    let close = -1;

    for (let i = open, depth = 0; open !== -1 && close === -1 && i < create.length; i++) {
        depth += Number(create[i].text === '(') - Number(create[i].text === ')');
        close = depth === 0 ? i : -1;
    }

    // a heap, index-organized or temporary table; not an object, blockchain, immutable, ... one
    if (close === -1 || !/^CREATE (?:GLOBAL TEMPORARY )?TABLE "(?:[^"]|"")+"\."(?:[^"]|"")+"$/.test(textOf(create.slice(0, open)))) {
        throw SchemaSnapshotError.notReadable('table', `the definition of ${name} is not read: ${text}`);
    }

    const objects: SchemaSnapshotObject[] = [{
        kind: 'table',
        table: null,
        name,
        definition: textOf([...create.slice(0, open), ...create.slice(close + 1)]),
    }];

    for (const element of splitElements(textOf(create.slice(open + 1, close)), 'oracle')) {
        const tokens = tokensOf(element, 'table');

        objects.push(tokens[0].kind === 'identifier' ? {
            kind: 'column',
            table: name,
            name: decodeSnapshotName(tokens[0]),
            definition: textOf(withoutStart(tokens.slice(1))),
        } : constraintOf(name, tokens));
    }

    for (const statement of others) {
        const words = wordsOf(statement);
        const add = words.findIndex((token) => token.text === 'ADD');
        // `ALTER TABLE <name> ADD`, nothing else before the constraint
        const named = add > 2 && words.slice(2, add).every((token) => token.kind === 'identifier' || token.text === '.');

        if (words[0].text === 'ALTER' && words[1].text === 'TABLE' && named) {
            objects.push(constraintOf(name, statement.slice(statement.indexOf(words[add]) + 1)));
        } else if (!/^CREATE (?:UNIQUE |BITMAP )?INDEX /.test(textOf(statement))) {
            throw SchemaSnapshotError.notReadable('table', `the statement ${textOf(statement)} of ${name} is not read`);
        }
    }

    return objects;
}

/**
 * Read the objects of the session user of Oracle (tested on 23) from `DBMS_METADATA.GET_DDL`,
 * with segment attributes, storage, tablespaces and terminators left out (the session
 * transforms are reset to their defaults afterwards, also after a failure):
 *
 * - tables (see `tableOf`), the table of a materialized view too;
 * - indexes with their visibility, those backing a constraint too (a constraint on an index of
 *   its own differs from one which built its index);
 * - views (with their frozen column list) and materialized views (without their storage and
 *   segment creation), triggers (on their table or view), functions, procedures, packages and types
 *   with their bodies, and sequences without `START WITH` (their high-water mark);
 * - comments on tables, views, materialized views and their columns, named like those of
 *   postgres.
 *
 * The columns of a view are not objects of their own: after its table changed they are stale
 * until the view is used again, and their types follow from the view's text and the objects
 * it selects from, which are compared.
 *
 * A name the server generated (`SYS_C...` constraints and their indexes, lob segments,
 * `SYS_P...` partitions) is `#`, in a key and in every table and index definition. Identity sequences, lob indexes and
 * the secondary tables of a domain index are part of what they belong to. A schema holding an
 * object of a kind not read (see the unread statement) is refused. The frame strips the own
 * owner from every definition but a comment.
 */
export const readOracleSnapshot: SnapshotReader = async (context: SnapshotReadContext) => {
    const query = async <T = Row>(statement: string): Promise<T[]> => {
        try {
            return await context.queryRunner.query(statement) as T[];
        } catch (error) {
            const { errorNum, driverError } = error as { errorNum?: number, driverError?: { errorNum?: number } };

            // an invalid identifier, a missing table or view: an older server
            if ([904, 942].includes(errorNum ?? driverError?.errorNum ?? 0)) {
                throw SchemaSnapshotError.notReadable('schema', `the server lacks a catalogue view or column: ${(error as Error).message}`);
            }

            throw error;
        }
    };

    let failed = false;

    try {
        // inside the try: a setup failing half way is reset too
        await query(ORACLE_STATEMENTS.setup);

        const unread = await query(ORACLE_STATEMENTS.unread);

        if (unread.length > 0) {
            const names = unread.map((row) => `${row.kind} ${row.name}`).join(', ');

            throw SchemaSnapshotError.notReadable(unread[0].kind as string, `the schema holds objects the snapshot does not read: ${names}`);
        }

        const generated = new Set((await query(ORACLE_STATEMENTS.generated)).map((row) => row.name as string));
        const known = new Set<string>();
        const objects: SchemaSnapshotObject[] = [];

        for (const row of await query(ORACLE_STATEMENTS.tables)) {
            if (!isExcluded(context, row.name as string)) {
                known.add(row.name as string);
                objects.push(...tableOf(row.name as string, row.ddl as string, generated));
            }
        }

        for (const row of await query(ORACLE_STATEMENTS.indexes)) {
            if (!isExcluded(context, row.table as string)) {
                objects.push({
                    kind: 'index',
                    table: row.table as string,
                    name: generated.has(row.name as string) ? '#' : row.name as string,
                    definition: textOf(scrub(tokensOf(row.ddl as string, 'index'), generated)) +
                        (row.visibility === 'INVISIBLE' ? ' INVISIBLE' : ''),
                });
            }
        }

        for (const row of await query(ORACLE_STATEMENTS.definitions)) {
            const materialized = row.kind === 'materialized view';
            const kind = (materialized ? 'view' : row.kind) as SchemaSnapshotObjectKind;
            // a view goes when it is named, a trigger with its table or view
            const owner = (kind === 'view' ? row.name : row.table) as string | null;

            if (owner !== null && isExcluded(context, owner)) {
                continue;
            }

            if (kind === 'view') {
                known.add(row.name as string);
            }

            const tokens = tokensOf(row.ddl as string, kind);
            let kept = tokens;

            if (kind === 'sequence') {
                kept = withoutStart(tokens);
            } else if (materialized) {
                kept = materializedOf(tokens);
            }

            objects.push({
                kind,
                table: row.table as string | null,
                name: row.name as string,
                definition: textOf(kept),
            });
        }

        // a comment is free text, kept as written; one of a table in the recycle bin goes
        for (const row of await query(ORACLE_STATEMENTS.comments)) {
            if (known.has(row.table as string)) {
                objects.push({
                    kind: 'comment',
                    table: row.table as string,
                    name: row.name as string,
                    definition: row.definition as string,
                });
            }
        }

        return objects;
    } catch (error) {
        failed = true;

        throw error;
    } finally {
        // after a failed read its error surfaces, not one of the reset
        await query(ORACLE_STATEMENTS.reset).catch((error) => {
            if (!failed) {
                throw error;
            }
        });
    }
};
