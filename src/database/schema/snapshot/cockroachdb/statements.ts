import type { PostgresStatement } from '../postgres/types';
import type { CockroachStatements } from './types';

/**
 * The oid of the target schema, bound as `$1`.
 */
const SCHEMA = '(SELECT oid FROM pg_namespace WHERE nspname = $1)';

/**
 * Rows of a `crdb_internal.create_*_statements` table in the schema of the current database.
 */
const OWN = 'schema_name = $1 AND database_name = current_database()';

/**
 * The current database, whether the cluster runs v24.3 or later (the first with triggers) and
 * the server version.
 */
const SESSION = 'SELECT current_database() AS "database", crdb_internal.is_at_least_version(\'24.3\') AS "triggers", ' +
    'split_part(version(), \' \', 3) AS "version"';

/**
 * Comments on an object kind the reader does not read: v24.3 comments on tables, columns,
 * indexes, constraints and types only (and on schemas and databases, which are no part of a
 * schema), a later version may on more. Database-wide: the catalogue does not tell the schema.
 */
const UNREAD = 'SELECT \'comment\' AS "kind", classoid::regclass::text || \' \' || objoid::text AS "name" ' +
    'FROM crdb_internal.kv_catalog_comments WHERE classoid NOT IN ' +
    '(\'pg_class\'::regclass, \'pg_constraint\'::regclass, \'pg_type\'::regclass, \'pg_namespace\'::regclass, \'pg_database\'::regclass)';

/**
 * Tables, views and sequences of the schema, each as one canonical statement (foreign keys
 * inline, comments appended).
 */
const RELATIONS = 'SELECT descriptor_type AS "type", descriptor_name AS "name", create_statement AS "statement" ' +
    `FROM crdb_internal.create_statements WHERE ${OWN} AND NOT is_temporary`;

/**
 * The columns of every table and view, hidden ones included.
 */
const COLUMNS = 'SELECT table_name AS "table", column_name AS "name" FROM information_schema.columns ' +
    'WHERE table_catalog = current_database() AND table_schema = $1';

/**
 * The column a sequence is owned by (`OWNED BY`, an identity's sequence), qualified, and the
 * owning table when it is in the schema.
 */
const OWNERS = 'SELECT c.relname AS "name", CASE WHEN r.relnamespace = c.relnamespace THEN r.relname END AS "table", ' +
    'quote_ident(n.nspname) || \'.\' || quote_ident(r.relname) || \'.\' || quote_ident(a.attname) AS "owner" ' +
    'FROM pg_depend d JOIN pg_class c ON c.oid = d.objid JOIN pg_class r ON r.oid = d.refobjid ' +
    'JOIN pg_namespace n ON n.oid = r.relnamespace JOIN pg_attribute a ON a.attrelid = r.oid AND a.attnum = d.refobjsubid ' +
    `WHERE c.relnamespace = ${SCHEMA} AND c.relkind = 'S' AND d.deptype = 'a'`;

/**
 * Enum and composite types.
 */
const TYPES = `SELECT descriptor_name AS "name", create_statement AS "statement" FROM crdb_internal.create_type_statements WHERE ${OWN}`;

/**
 * Functions and procedures.
 */
const ROUTINES = `SELECT function_name AS "name", create_statement AS "statement" FROM crdb_internal.create_function_statements WHERE ${OWN} ` +
    `UNION ALL SELECT procedure_name, create_statement FROM crdb_internal.create_procedure_statements WHERE ${OWN}`;

/**
 * Comments on tables, columns and indexes (`pg_class`, the column by `objsubid`), constraints
 * and types, named like those of postgres: `table`, `column.<name>`, `index.<name>`,
 * `constraint.<name>`, `type.<name>` (quoted when it needs to be). A type comment carries the
 * descriptor id, not the `pg_type` oid.
 */
const COMMENTS = [
    'SELECT COALESCE((SELECT t.relname FROM pg_index x JOIN pg_class t ON t.oid = x.indrelid WHERE x.indexrelid = c.oid), c.relname) AS "table", ' +
    'CASE WHEN m.objsubid > 0 THEN \'column.\' || a.attname WHEN c.relkind = \'i\' THEN \'index.\' || c.relname ELSE \'table\' END AS "name", ' +
    'm.description AS "definition" FROM crdb_internal.kv_catalog_comments m JOIN pg_class c ON c.oid = m.objoid ' +
    'LEFT JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = m.objsubid ' +
    `WHERE m.classoid = 'pg_class'::regclass AND c.relnamespace = ${SCHEMA}`,
    'SELECT c.relname, \'constraint.\' || k.conname, m.description FROM crdb_internal.kv_catalog_comments m ' +
    'JOIN pg_constraint k ON k.oid = m.objoid JOIN pg_class c ON c.oid = k.conrelid ' +
    `WHERE m.classoid = 'pg_constraint'::regclass AND c.relnamespace = ${SCHEMA}`,
    'SELECT NULL, \'type.\' || quote_ident(y.descriptor_name), m.description FROM crdb_internal.kv_catalog_comments m ' +
    'JOIN crdb_internal.create_type_statements y ON y.descriptor_id = m.objoid WHERE m.classoid = \'pg_type\'::regclass ' +
    'AND y.schema_name = $1 AND y.database_name = current_database()',
].join(' UNION ALL ');

/**
 * The catalogue statements of the cockroachdb reader, each bound to the target schema (but the
 * session and the unread check, which belong to the database).
 */
export function buildCockroachStatements(schema: string): CockroachStatements {
    const bound = (query: string): PostgresStatement => ({ query, parameters: [schema] });

    return {
        session: { query: SESSION, parameters: [] },
        unread: { query: UNREAD, parameters: [] },
        relations: bound(RELATIONS),
        columns: bound(COLUMNS),
        owners: bound(OWNERS),
        types: bound(TYPES),
        routines: bound(ROUTINES),
        comments: bound(COMMENTS),
    };
}

/**
 * A quoted identifier (`"` doubled), for the `SHOW` statements, which take no parameters.
 */
export function quoteCockroachIdentifier(name: string): string {
    return `"${name.replaceAll('"', '""')}"`;
}

/**
 * The triggers of a table (no catalogue table lists them on v24.3; `SHOW TRIGGERS` prints each
 * name as SQL, quoted when it needs to be) and the definition of one, by its decoded name.
 * The names come from the catalogue and are quoted here.
 */
export function buildCockroachTriggerStatements(schema: string, table: string): { list: string, show: (name: string) => string } {
    const on = `${quoteCockroachIdentifier(schema)}.${quoteCockroachIdentifier(table)}`;

    return {
        list: `SELECT trigger_name AS "name", enabled AS "enabled" FROM [SHOW TRIGGERS FROM ${on}]`,
        show: (name) => `SHOW CREATE TRIGGER ${quoteCockroachIdentifier(name)} ON ${on}`,
    };
}
