import { SchemaSnapshotError } from '../../../../errors/schema-snapshot';
import { isExcluded } from '../normalize';
import type { SchemaSnapshotObject, SnapshotReader } from '../types';
import { buildPostgresStatements } from './statements';
import type { PostgresStatement } from './types';

type Row = Record<string, string | null>;

type RelationRow = {
    name: string,
    kind: 'r' | 'p' | 'v' | 'm',
    persistence: string,
    accessMethod: string | null,
    ofType: string | null,
    options: string | null,
    partitionKey: string | null,
    parent: string | null,
    bound: string | null,
    inherits: string | null,
    rowSecurity: boolean,
    forceRowSecurity: boolean,
    replicaIdentity: string,
    replicaIndex: string | null,
    clusterOn: string | null,
    populated: boolean,
    view: string | null,
    ancestors: string[],
};

type ColumnRow = {
    table: string,
    name: string,
    type: string,
    notNull: boolean,
    notNullOptions: string | null,
    expression: string | null,
    identity: string,
    generated: string,
    collation: string | null,
    local: boolean,
    sequence: string | null,
};

type TypeRow = {
    name: string,
    type: 'e' | 'd' | 'c' | 'r',
    labels: string | null,
    base: string | null,
    collation: string | null,
    notNull: boolean,
    default: string | null,
    checks: string | null,
    attributes: string | null,
    range: string | null,
};

const GENERATED: Record<string, string> = { s: 'STORED', v: 'VIRTUAL' };

/**
 * How a trigger or rule which does not simply fire (`O`) is set (`ALTER TABLE ... <state> TRIGGER`).
 */
const STATES: Record<string, string> = {
    D: 'DISABLE',
    R: 'ENABLE REPLICA',
    A: 'ENABLE ALWAYS',
};

/**
 * The parts which apply, joined by a space.
 */
function join(...parts: (string | false | null | undefined)[]): string {
    return parts.filter((part) => !!part).join(' ');
}

/**
 * A table: `UNLOGGED`, typed (`OF`), partition of a parent with its bound, inherited tables,
 * partition key, access method other than heap, storage options, row level security, replica
 * identity other than the default and the `CLUSTER ON` index; empty for a plain table. A view:
 * plain or materialized (with its access method, `WITH NO DATA` and `CLUSTER ON`), its options
 * and body.
 */
function relationOf(row: RelationRow): SchemaSnapshotObject {
    const accessMethod = row.accessMethod && `USING ${row.accessMethod}`;
    const options = row.options && `WITH (${row.options})`;
    const clusterOn = row.clusterOn && `CLUSTER ON ${row.clusterOn}`;

    if (row.kind === 'v' || row.kind === 'm') {
        const materialized = row.kind === 'm';

        return {
            kind: 'view',
            table: null,
            name: row.name,
            definition: materialized ?
                join('MATERIALIZED VIEW', accessMethod, options, `AS ${(row.view ?? '').trim()}`, !row.populated && 'WITH NO DATA', clusterOn) :
                join('VIEW', options, `AS ${(row.view ?? '').trim()}`),
        };
    }

    const replicaIdentity = row.replicaIdentity === 'i' ? `USING INDEX ${row.replicaIndex}` : { n: 'NOTHING', f: 'FULL' }[row.replicaIdentity];

    return {
        kind: 'table',
        table: null,
        name: row.name,
        definition: join(
            row.persistence === 'u' && 'UNLOGGED',
            row.ofType && `OF ${row.ofType}`,
            row.parent && `PARTITION OF ${row.parent} ${row.bound}`,
            row.inherits && `INHERITS (${row.inherits})`,
            row.partitionKey && `PARTITION BY ${row.partitionKey}`,
            accessMethod,
            options,
            row.rowSecurity && 'ROW LEVEL SECURITY',
            row.forceRowSecurity && 'FORCE ROW LEVEL SECURITY',
            replicaIdentity && `REPLICA IDENTITY ${replicaIdentity}`,
            clusterOn,
        ),
    };
}

/**
 * A column without its name: type, `NOT NULL` (with `NOT VALID` / `NO INHERIT`), default or
 * generation expression, identity with its sequence options, a collation other than the type's,
 * and `INHERITED` for a column not defined by the table itself.
 */
function columnOf(row: ColumnRow): SchemaSnapshotObject {
    const generated = row.generated && GENERATED[row.generated];

    if (row.generated && !generated) {
        throw SchemaSnapshotError.notReadable('column', `the generated column ${row.table}.${row.name} is of an unknown kind (${row.generated})`);
    }

    return {
        kind: 'column',
        table: row.table,
        name: row.name,
        definition: join(
            row.type,
            row.notNull && 'NOT NULL',
            row.notNullOptions,
            row.expression !== null && (generated ? `GENERATED ALWAYS AS (${row.expression}) ${generated}` : `DEFAULT ${row.expression}`),
            row.identity && `GENERATED ${row.identity === 'a' ? 'ALWAYS' : 'BY DEFAULT'} AS IDENTITY (${row.sequence})`,
            row.collation && `COLLATE ${row.collation}`,
            !row.local && 'INHERITED',
        ),
    };
}

/**
 * An enum with its labels in order, a domain with base type, collation, default, `NOT NULL` and
 * checks, a composite type with its attributes (and their collations) in order, a range type
 * with its subtype, operator class, collation, canonical and difference functions.
 */
function typeOf(row: TypeRow): SchemaSnapshotObject {
    let definition: string;

    switch (row.type) {
        case 'e':
            definition = `ENUM (${row.labels ?? ''})`;

            break;
        case 'd':
            definition = join(
                `DOMAIN ${row.base}`,
                row.collation && `COLLATE ${row.collation}`,
                row.default !== null && `DEFAULT ${row.default}`,
                row.notNull && 'NOT NULL',
                row.checks,
            );

            break;
        case 'c':
            definition = `COMPOSITE (${row.attributes ?? ''})`;

            break;
        default:
            definition = `RANGE (${row.range})`;
    }

    return {
        kind: 'type',
        table: null,
        name: row.name,
        definition,
    };
}

/**
 * Read the target schema of postgres (12 or later) from its catalogue and definition functions:
 *
 * - tables (see `relationOf`), views and materialized views (`pg_get_viewdef`);
 * - columns of tables and views (`format_type`, `pg_get_expr`; see `columnOf`), dropped and
 *   system ones left out;
 * - constraints (`pg_get_constraintdef`: primary key, unique, foreign key, check, exclusion),
 *   compared by name, also one the server named;
 * - indexes (`pg_get_indexdef`) but those of a primary key, unique or exclusion constraint;
 * - triggers (`pg_get_triggerdef`, no internal ones) and rules (`pg_get_ruledef`, no view's
 *   `_RETURN`), then `DISABLE` / `ENABLE REPLICA` / `ENABLE ALWAYS` when not simply enabled;
 * - policies: permissive or restrictive, command, roles, `USING` and `WITH CHECK`;
 * - functions and procedures (`pg_get_functiondef`), named `name(identity arguments)`;
 * - sequences without their current value, `UNLOGGED`, `OWNED BY` the column of a serial; an
 *   identity's sequence is part of its column;
 * - enum, domain, composite and range types (see `typeOf`);
 * - collations, with every property but their version;
 * - extensions, by name only, of the whole database (but plpgsql);
 * - comments: `table` is the table or view the commented object is or belongs to (a serial
 *   sequence: its owner; null for another sequence, a routine, type or collation), `name` is
 *   `table` or `view` for the relation itself, else the kind and the name of what is commented:
 *   `column.<name>`, `index.<name>`, `constraint.<name>`, `trigger.<name>`, `rule.<name>`,
 *   `policy.<name>`, `sequence.<name>`, `routine.<name(arguments)>`, `type.<name>`,
 *   `type.<name>.column.<name>` (a composite type's attribute),
 *   `type.<name>.constraint.<name>` (a domain's constraint), `collation.<name>`; a type name
 *   in it is quoted when it needs to be (`quote_ident`), so a dot in it can not mimic a part.
 *
 * Objects an extension owns are left out. A partition goes with an excluded ancestor, a serial
 * sequence with its excluded owner. A schema holding an object of a kind not read (aggregate,
 * window function, operator, operator class or family, statistics object, foreign table, text
 * search object, conversion, shell or base type) is refused. The frame pins `search_path` to the schema
 * while this runs and strips the own qualifier from every definition but a comment.
 */
export const readPostgresSnapshot: SnapshotReader = async (context) => {
    const statements = buildPostgresStatements(context.schema);
    const query = async <T = Row>(statement: PostgresStatement) => await context.queryRunner
        .query(statement.query, statement.parameters) as T[];

    const [{ version }] = await query<{ version: number }>(statements.version);

    if (version < 120000) {
        throw SchemaSnapshotError.notReadable('column', `postgres ${version} has no generated columns (pg_attribute.attgenerated): postgres 12 or later is needed`);
    }

    const unread = await query(statements.unread);

    if (unread.length > 0) {
        const names = unread.map((row) => `${row.kind} ${row.name}`).join(', ');

        throw SchemaSnapshotError.notReadable(unread[0].kind as string, `the schema holds objects the snapshot does not read: ${names}`);
    }

    const relations = await query<RelationRow>(statements.relations);
    // a partition goes with an excluded ancestor
    const excluded = new Set(relations
        .filter((row) => [row.name, ...row.ancestors].some((name) => isExcluded(context, name)))
        .map((row) => row.name));
    const kept = (table: string | null) => table === null || (!excluded.has(table) && !isExcluded(context, table));
    const objects: SchemaSnapshotObject[] = [];
    const add = (kind: SchemaSnapshotObject['kind'], rows: Row[]) => {
        for (const row of rows) {
            if (kept(row.table ?? null)) {
                objects.push({
                    kind,
                    table: row.table ?? null,
                    name: row.name as string,
                    definition: join(row.definition, STATES[row.state ?? '']),
                });
            }
        }
    };

    objects.push(...relations.filter((row) => kept(row.name)).map(relationOf));
    objects.push(...(await query<ColumnRow>(statements.columns)).filter((row) => kept(row.table)).map(columnOf));
    add('constraint', await query(statements.constraints));
    add('index', await query(statements.indexes));
    add('trigger', await query(statements.triggers));
    add('rule', await query(statements.rules));
    add('policy', await query(statements.policies));
    add('routine', await query(statements.routines));

    for (const row of await query(statements.sequences)) {
        if (kept(row.owner)) {
            objects.push({
                kind: 'sequence',
                table: null,
                name: row.name as string,
                definition: row.definition as string,
            });
        }
    }

    objects.push(...(await query<TypeRow>(statements.types)).map(typeOf));
    add('collation', await query(statements.collations));
    add('extension', await query(statements.extensions));
    add('comment', await query(statements.comments));

    return objects;
};
