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
    options: string | null,
    partitionKey: string | null,
    parent: string | null,
    bound: string | null,
    inherits: string | null,
    view: string | null,
};

type ColumnRow = {
    table: string,
    name: string,
    type: string,
    notNull: boolean,
    expression: string | null,
    identity: string,
    generated: string,
    collation: string | null,
    sequence: string | null,
};

type TypeRow = {
    name: string,
    type: 'e' | 'd' | 'c' | 'r',
    labels: string | null,
    base: string | null,
    notNull: boolean,
    default: string | null,
    checks: string | null,
    attributes: string | null,
    subtype: string | null,
};

const GENERATED: Record<string, string> = { s: 'STORED', v: 'VIRTUAL' };

/**
 * How a trigger which does not simply fire (`O`) is set (`ALTER TABLE ... <state> TRIGGER`).
 */
const TRIGGER_STATES: Record<string, string> = {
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
 * A table: `UNLOGGED`, its storage options, partition key, parent partition with its bound and
 * inherited tables; empty for a plain table. A view: plain or materialized, its options and body.
 */
function relationOf(row: RelationRow): SchemaSnapshotObject {
    const options = row.options && `WITH (${row.options})`;

    if (row.kind === 'v' || row.kind === 'm') {
        return {
            kind: 'view',
            table: null,
            name: row.name,
            definition: join(row.kind === 'm' ? 'MATERIALIZED VIEW' : 'VIEW', options, `AS ${(row.view ?? '').trim()}`),
        };
    }

    return {
        kind: 'table',
        table: null,
        name: row.name,
        definition: join(
            row.persistence === 'u' && 'UNLOGGED',
            options,
            row.partitionKey && `PARTITION BY ${row.partitionKey}`,
            row.parent && `PARTITION OF ${row.parent} ${row.bound}`,
            row.inherits && `INHERITS (${row.inherits})`,
        ),
    };
}

/**
 * A column without its name: type, `NOT NULL`, default or generation expression, identity with
 * its sequence options, and a collation other than the type's.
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
            row.expression !== null && (generated ? `GENERATED ALWAYS AS (${row.expression}) ${generated}` : `DEFAULT ${row.expression}`),
            row.identity && `GENERATED ${row.identity === 'a' ? 'ALWAYS' : 'BY DEFAULT'} AS IDENTITY (${row.sequence})`,
            row.collation && `COLLATE ${row.collation}`,
        ),
    };
}

/**
 * An enum with its labels in order, a domain with base type, default, `NOT NULL` and checks, a
 * composite type with its attributes in order, a range type with its subtype.
 */
function typeOf(row: TypeRow): SchemaSnapshotObject {
    let definition: string;

    switch (row.type) {
        case 'e':
            definition = `ENUM (${row.labels ?? ''})`;

            break;
        case 'd':
            definition = join(`DOMAIN ${row.base}`, row.default !== null && `DEFAULT ${row.default}`, row.notNull && 'NOT NULL', row.checks);

            break;
        case 'c':
            definition = `COMPOSITE (${row.attributes ?? ''})`;

            break;
        default:
            definition = `RANGE (SUBTYPE = ${row.subtype})`;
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
 * - columns (`format_type`, `pg_get_expr`; see `columnOf`), dropped and system ones left out;
 * - constraints (`pg_get_constraintdef`: primary key, unique, foreign key, check, exclusion),
 *   compared by name, also one the server named;
 * - indexes (`pg_get_indexdef`) but those of a primary key, unique or exclusion constraint;
 * - triggers (`pg_get_triggerdef`, then `DISABLE` / `ENABLE REPLICA` / `ENABLE ALWAYS` when not
 *   simply enabled), without internal ones;
 * - functions and procedures (`pg_get_functiondef`), named `name(identity arguments)`;
 * - sequences without their current value, `OWNED BY` the column of a serial; an identity's
 *   sequence is part of its column;
 * - enum, domain, composite and range types (see `typeOf`);
 * - extensions, by name only, of the whole database (but plpgsql);
 * - comments: `table` is the table or view the commented object is or belongs to (null for a
 *   sequence, routine or type), `name` is `table` or `view` for the relation itself, else the
 *   kind and the name of what is commented: `column.<name>`, `index.<name>`,
 *   `constraint.<name>`, `trigger.<name>`, `sequence.<name>`, `routine.<name(arguments)>`,
 *   `type.<name>`.
 *
 * Objects an extension owns are left out. The frame pins `search_path` to the schema while
 * this runs and strips the own qualifier from every definition.
 */
export const readPostgresSnapshot: SnapshotReader = async (context) => {
    const statements = buildPostgresStatements(context.schema);
    const query = async <T = Row>(statement: PostgresStatement) => await context.queryRunner
        .query(statement.query, statement.parameters) as T[];

    const [{ version }] = await query<{ version: number }>(statements.version);

    if (version < 120000) {
        throw SchemaSnapshotError.notReadable('column', `postgres ${version} has no generated columns (pg_attribute.attgenerated): postgres 12 or later is needed`);
    }

    const kept = (table: string | null) => table === null || !isExcluded(context, table);
    const objects: SchemaSnapshotObject[] = [];
    const add = (kind: SchemaSnapshotObject['kind'], rows: Row[], definition = (row: Row) => row.definition as string) => {
        for (const row of rows) {
            if (kept(row.table ?? null)) {
                objects.push({
                    kind,
                    table: row.table ?? null,
                    name: row.name as string,
                    definition: definition(row),
                });
            }
        }
    };

    for (const row of await query<RelationRow>(statements.relations)) {
        if (kept(row.name)) {
            objects.push(relationOf(row));
        }
    }

    for (const row of await query<ColumnRow>(statements.columns)) {
        if (kept(row.table)) {
            objects.push(columnOf(row));
        }
    }

    add('constraint', await query(statements.constraints));
    add('index', await query(statements.indexes));
    add('trigger', await query(statements.triggers), (row) => join(row.definition, TRIGGER_STATES[row.enabled as string]));
    add('routine', await query(statements.routines));

    for (const row of await query(statements.sequences)) {
        if (kept(row.ownerTable)) {
            objects.push({
                kind: 'sequence',
                table: null,
                name: row.name as string,
                definition: join(row.options, row.owner && `OWNED BY ${row.owner}`),
            });
        }
    }

    objects.push(...(await query<TypeRow>(statements.types)).map(typeOf));
    add('extension', await query(statements.extensions), () => '');
    add('comment', await query(statements.comments));

    return objects;
};
