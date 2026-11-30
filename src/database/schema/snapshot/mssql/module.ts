import { SchemaSnapshotError } from '../../../../errors/schema-snapshot';
import { assertNothingUnread, collapseWhitespace, joinParts } from '../normalize';
import type {
    SchemaSnapshotObject,
    SchemaSnapshotObjectKind,
    SnapshotReader,
    SnapshotStatement,
} from '../types';
import { MSSQL_VERSION_STATEMENT, buildMssqlStatements } from './statements';

type Row = Record<string, string | number | boolean | null>;

type TypeRow = {
    type: string,
    maxLength: number,
    precision: number,
    scale: number,
};

type ColumnRow = TypeRow & {
    table: string,
    name: string,
    alias: boolean,
    nullable: boolean,
    collation: string | null,
    seed: string | null,
    increment: string | null,
    identityNotForReplication: boolean | null,
    isComputed: boolean,
    computed: string | null,
    persisted: boolean | null,
    sparse: boolean,
    columnSet: boolean,
    filestream: boolean,
    rowguidcol: boolean,
    generatedAlways: number,
    hidden: boolean,
    mask: string | null,
    default: string | null,
    defaultId: number | null,
    defaultName: string | null,
    encryption: number | null,
    xmlCollection: number,
    rule: number,
    boundDefault: number,
    unpadded: number,
};

type AliasTypeRow = TypeRow & {
    name: string,
    nullable: boolean,
    collation: string | null,
    rule: number,
    boundDefault: number,
};

type TableRow = {
    name: string,
    temporal: number,
    lockEscalation: string,
    historySchema: string | null,
    historyName: string | null,
    historyGenerated: number,
    changeTracking: boolean | null,
    retention: number | null,
    retentionUnit: string | null,
    period: string | null,
};

type IndexRow = {
    table: string,
    name: string,
    type: string,
    unique: boolean,
    constraint: 'PK' | 'UQ' | null,
    systemNamed: boolean | null,
    constraintId: number | null,
    keys: string | null,
    included: string | null,
    order: string | null,
    hasFilter: boolean,
    filter: string | null,
    ignoreDupKey: boolean,
    rowLocks: boolean,
    pageLocks: boolean,
    sequentialKey: boolean | number,
    disabled: boolean,
};

/**
 * A system type as DDL writes it: the length of a string or binary type (`max` for -1, the
 * characters of a unicode one), the precision and scale of a decimal, the fractional seconds of
 * a time type.
 */
function typeOf(row: TypeRow): string {
    const length = (bytes: number) => (row.maxLength === -1 ? 'max' : String(bytes));

    switch (row.type) {
        case 'nvarchar':
        case 'nchar':
            return `${row.type}(${length(row.maxLength / 2)})`;
        case 'varchar':
        case 'char':
        case 'varbinary':
        case 'binary':
            return `${row.type}(${length(row.maxLength)})`;
        case 'decimal':
        case 'numeric':
            return `${row.type}(${row.precision}, ${row.scale})`;
        case 'datetime2':
        case 'datetimeoffset':
        case 'time':
            return `${row.type}(${row.scale})`;
        default:
            return row.type;
    }
}

function quote(name: string): string {
    return `[${name.replaceAll(']', ']]')}]`;
}

/**
 * The name standing in for a history table the server named after the object id of its table
 * (`MSSQL_TemporalHistoryFor_<object id>`, with a suffix `_<suffix>` when that name was taken):
 * `#history(<table name>)`, so that the same DDL
 * compares equal whatever ids the databases hand out. No table of the schema can be named so
 * (a name starting with `#` is a temporary table's).
 */
function historyNameOf(row: TableRow): string {
    return row.historyGenerated ? `#history(${row.name})` : row.historyName as string;
}

/**
 * A table: its system-time period, system versioning (history table and retention), change
 * tracking and a lock escalation other than the default.
 */
function tableOf(row: TableRow): SchemaSnapshotObject {
    const history = [row.historySchema, historyNameOf(row)].filter((part) => part !== null).map((part) => quote(part as string)).join('.');
    const retention = row.retention === -1 ? 'INFINITE' : `${row.retention} ${row.retentionUnit}`;

    return {
        kind: 'table',
        table: null,
        name: row.name,
        definition: joinParts(
            !!row.period && `PERIOD FOR SYSTEM_TIME (${row.period})`,
            row.temporal === 2 && `SYSTEM_VERSIONING = ON (HISTORY_TABLE = ${history}, HISTORY_RETENTION_PERIOD = ${retention})`,
            row.changeTracking !== null && `CHANGE_TRACKING = ON (TRACK_COLUMNS_UPDATED = ${row.changeTracking ? 'ON' : 'OFF'})`,
            row.lockEscalation !== 'TABLE' && `LOCK_ESCALATION = ${row.lockEscalation}`,
        ),
    };
}

/**
 * Refuse what a column or alias type is bound to by `sp_bindrule` / `sp_bindefault`.
 */
function assertUnbound(row: { rule: number, boundDefault: number }, what: string) {
    if (row.rule !== 0 || row.boundDefault !== 0) {
        throw SchemaSnapshotError.notReadable('rule', `${what} is bound to a rule or default object`);
    }
}

/**
 * Refuse a definition the catalogue has, but hides from the user (`VIEW DEFINITION`): it reads
 * as NULL, as if there were none.
 */
function assertVisible(hidden: unknown, kind: SchemaSnapshotObjectKind, what: string) {
    if (hidden) {
        throw SchemaSnapshotError.notReadable(kind, `the definition of ${what} is not visible to the user`);
    }
}

/**
 * A column without its name: type (or computation), collation, flags, identity, nullability
 * and default constraint (with its name when the user gave one). Encrypted, ledger and typed
 * xml columns are refused, as is a computation or default whose text is hidden.
 */
function columnOf(row: ColumnRow): SchemaSnapshotObject {
    const what = `the column ${row.table}.${row.name}`;

    assertUnbound(row, what);

    if (row.encryption !== null || row.xmlCollection !== 0 || row.generatedAlways > 2) {
        throw SchemaSnapshotError.notReadable('column', `${what} is encrypted, a typed xml or a ledger column`);
    }

    assertVisible((row.isComputed && row.computed === null) || (row.defaultId !== null && row.default === null), 'column', what);

    return {
        kind: 'column',
        table: row.table,
        name: row.name,
        definition: joinParts(
            row.alias ? row.type : typeOf(row),
            row.computed !== null && `AS ${row.computed}`,
            row.persisted && 'PERSISTED',
            row.collation && `COLLATE ${row.collation}`,
            !!row.unpadded && 'ANSI_PADDING OFF',
            row.sparse && 'SPARSE',
            row.columnSet && 'COLUMN_SET FOR ALL_SPARSE_COLUMNS',
            row.filestream && 'FILESTREAM',
            row.rowguidcol && 'ROWGUIDCOL',
            row.generatedAlways > 0 && `GENERATED ALWAYS AS ROW ${row.generatedAlways === 1 ? 'START' : 'END'}`,
            row.hidden && 'HIDDEN',
            row.mask && `MASKED WITH (FUNCTION = ${row.mask})`,
            row.seed !== null && `IDENTITY(${row.seed}, ${row.increment})`,
            row.identityNotForReplication && 'NOT FOR REPLICATION',
            row.nullable ? 'NULL' : 'NOT NULL',
            row.defaultName && `CONSTRAINT ${row.defaultName}`,
            row.default !== null && `DEFAULT ${row.default}`,
        ),
    };
}

/**
 * A primary key or unique constraint (named `#` when the server named it), or an index: kind,
 * key columns, included columns (a columnstore's columns), columnstore order, filter and the
 * options which are not the default. A filter whose text is hidden is refused.
 */
function indexOf(row: IndexRow): SchemaSnapshotObject {
    assertVisible(row.hasFilter && row.filter === null, 'index', `the index ${row.table}.${row.name}`);

    const columnstore = row.type.endsWith('COLUMNSTORE');
    const head = row.constraint ?
        `${row.constraint === 'PK' ? 'PRIMARY KEY' : 'UNIQUE'} ${row.type}` :
        joinParts(row.unique && 'UNIQUE', row.type, 'INDEX');

    return {
        kind: row.constraint ? 'constraint' : 'index',
        table: row.table,
        name: row.constraint && row.systemNamed ? '#' : row.name,
        definition: joinParts(
            head,
            row.keys && `(${row.keys})`,
            row.included && (columnstore ? `(${row.included})` : `INCLUDE (${row.included})`),
            row.order && `ORDER (${row.order})`,
            row.filter && `WHERE ${row.filter}`,
            row.ignoreDupKey && 'IGNORE_DUP_KEY = ON',
            !row.rowLocks && 'ALLOW_ROW_LOCKS = OFF',
            !row.pageLocks && 'ALLOW_PAGE_LOCKS = OFF',
            !!row.sequentialKey && 'OPTIMIZE_FOR_SEQUENTIAL_KEY = ON',
            row.disabled && 'DISABLED',
        ),
    };
}

/**
 * The kind of a module row: view, trigger, else routine.
 */
function kindOf(row: Row): SchemaSnapshotObjectKind {
    return ({ V: 'view', TR: 'trigger' } as Record<string, SchemaSnapshotObjectKind>)[row.type as string] ?? 'routine';
}

/**
 * A view, trigger or routine: its text with whitespace collapsed, the settings it was created
 * under when not on, and for a trigger whether it is disabled and its first or last events.
 */
function moduleOf(row: Row): SchemaSnapshotObject {
    const kind = kindOf(row);

    if (row.definition === null) {
        throw SchemaSnapshotError.notReadable(kind, `the text of ${row.name} is encrypted or not visible to the user`);
    }

    return {
        kind,
        table: kind === 'trigger' ? row.table as string : null,
        name: row.name as string,
        definition: joinParts(
            collapseWhitespace(row.definition as string, 'mssql'),
            !row.ansiNulls && 'ANSI_NULLS OFF',
            !row.quotedIdentifier && 'QUOTED_IDENTIFIER OFF',
            !!row.disabled && 'DISABLED',
            row.order as string | null,
        ),
    };
}

/**
 * Read the target schema of SQL Server (2017 or later) from its catalogue, which has no DDL
 * function for a table, so every definition is assembled from the `sys.*` views:
 *
 * - tables (see `tableOf`); a history table is a table of its own, it goes with an excluded
 *   table, and one the server named goes by a stand-in (see `historyNameOf`);
 * - columns of tables and views (see `columnOf`), default constraints as part of their column;
 * - check constraints and foreign keys (columns in order, the target qualified when it is in
 *   another schema, actions, `NOT FOR REPLICATION`, trust, disabled);
 * - primary keys, unique constraints and indexes (see `indexOf`) of tables and views;
 * - views, triggers and routines (procedures, scalar and table-valued functions) by their text;
 * - sequences without their current value, alias types;
 * - `MS_Description` comments, named like those of postgres (see the comments statement).
 *
 * A constraint the server named (`is_system_named`) is named `#`, a comment on it
 * `constraint.# <definition>` (a default: `DEFAULT <expression> FOR <column>`). Statistics are
 * no part of the structure and not read. A schema holding an object of a kind not read (see the
 * unread statement) is refused, as is an encrypted module, a session without `VIEW DEFINITION`
 * on the schema and a definition hidden from the user. The frame strips the own qualifier from
 * every definition but a comment.
 */
export const readMssqlSnapshot: SnapshotReader = async (context) => {
    const query = async <T = Row>(statement: SnapshotStatement) => await context.queryRunner
        .query(statement.query, statement.parameters) as T[];
    const [{ version }] = await query<{ version: number }>(MSSQL_VERSION_STATEMENT);

    if (version < 14) {
        throw SchemaSnapshotError.notReadable('table', `SQL Server ${version} lacks catalogue columns the reader needs: SQL Server 2017 or later is needed`);
    }

    const statements = buildMssqlStatements(context.schema, version);
    const [{ visible }] = await query<{ visible: number | null }>(statements.visibility);

    if (visible !== 1) {
        throw SchemaSnapshotError.notReadable('schema', `the user lacks VIEW DEFINITION on the schema ${context.schema}, ` +
            'so the catalogue hides objects and definitions');
    }

    assertNothingUnread(await query(statements.unread));

    const tables = await query<TableRow>(statements.tables);
    // the history table (in the schema) of an excluded table goes with it
    const dropped = new Set(tables
        .filter((row) => row.historyName !== null && row.historySchema === null && context.isExcluded(row.name))
        .map((row) => row.historyName));
    const kept = (table: unknown) => table === null || (!context.isExcluded(table as string) && !dropped.has(table as string));
    // a history table the server named after an object id, and its index, go by their stand-in
    const renames = new Map(tables
        .flatMap((row): [string, string][] => (row.historyGenerated ? [[row.historyName as string, historyNameOf(row)]] : [])));
    const objects: SchemaSnapshotObject[] = [];
    // rows read as they are; a constraint the server named has no name
    const add = (kind: SchemaSnapshotObjectKind, rows: Row[]) => {
        for (const row of rows) {
            if (kept(row.table ?? null)) {
                objects.push({
                    kind,
                    table: (row.table ?? null) as string | null,
                    name: (row.name ?? '#') as string,
                    definition: row.definition as string,
                });
            }
        }
    };

    // the definition of each constraint the server named, by object id: a comment on it is keyed so
    const generated = new Map<unknown, string>();

    objects.push(...tables.filter((row) => kept(row.name)).map(tableOf));

    for (const row of await query<ColumnRow>(statements.columns)) {
        if (row.defaultId !== null && row.defaultName === null) {
            generated.set(row.defaultId, `DEFAULT ${row.default} FOR ${quote(row.name)}`);
        }

        if (kept(row.table)) {
            objects.push(columnOf(row));
        }
    }

    const constraints = await query(statements.constraints);

    for (const row of constraints) {
        assertVisible(row.hidden, 'constraint', `a check constraint of ${row.table}`);

        if (row.name === null) {
            generated.set(row.id, row.definition as string);
        }
    }

    add('constraint', constraints);

    for (const row of await query<IndexRow>(statements.indexes)) {
        const object = indexOf(row);

        if (row.constraint && row.systemNamed) {
            generated.set(row.constraintId, object.definition);
        }

        if (kept(row.table)) {
            objects.push(object);
        }
    }

    // a view goes when it is named, a trigger with its table or view
    objects.push(...(await query(statements.modules))
        .filter((row) => kindOf(row) === 'routine' || kept(kindOf(row) === 'view' ? row.name : row.table))
        .map(moduleOf));

    add('sequence', await query(statements.sequences));

    for (const row of await query<AliasTypeRow>(statements.types)) {
        assertUnbound(row, `the alias type ${row.name}`);

        objects.push({
            kind: 'type',
            table: null,
            name: row.name,
            definition: joinParts(typeOf(row), row.collation && `COLLATE ${row.collation}`, !row.nullable && 'NOT NULL'),
        });
    }

    // a comment on a constraint the server named goes by the constraint's definition
    add('comment', (await query(statements.comments)).map((row) => (generated.has(row.constraintId) ?
        { ...row, name: `constraint.# ${generated.get(row.constraintId)}` } :
        row)));

    // the history table itself, and what belongs to it (its index and that index's comment are
    // named after it)
    return objects.map((object) => {
        const stand = renames.get(object.table ?? '');

        if (object.kind === 'table' && renames.has(object.name)) {
            return { ...object, name: renames.get(object.name) as string };
        }

        if (!stand) {
            return object;
        }

        let { name } = object;

        if (object.kind === 'index' && name === `ix_${object.table}`) {
            name = `ix_${stand}`;
        } else if (object.kind === 'comment' && name === `index.ix_${object.table}`) {
            name = `index.ix_${stand}`;
        }

        return {
            ...object,
            table: stand,
            name,
        };
    });
};
