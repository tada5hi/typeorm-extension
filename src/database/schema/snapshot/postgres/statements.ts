import type { PostgresStatement, PostgresStatements } from './types';

/**
 * The oid of the target schema, bound as `$1`.
 */
const SCHEMA = '(SELECT oid FROM pg_namespace WHERE nspname = $1)';

/**
 * Not an object an extension owns (`deptype = 'e'`): its definition is the extension's.
 */
function own(catalog: string, oid: string): string {
    return `NOT EXISTS (SELECT 1 FROM pg_depend e WHERE e.classid = '${catalog}'::regclass AND e.objid = ${oid} AND e.deptype = 'e')`;
}

/**
 * The options of a sequence `s` (a `pg_sequence` row), without its current value.
 */
const SEQUENCE_OPTIONS = 'concat_ws(\' \', \'AS \' || format_type(s.seqtypid, NULL), \'INCREMENT BY \' || s.seqincrement, ' +
    '\'MINVALUE \' || s.seqmin, \'MAXVALUE \' || s.seqmax, \'START WITH \' || s.seqstart, \'CACHE \' || s.seqcache, ' +
    'CASE WHEN s.seqcycle THEN \'CYCLE\' ELSE \'NO CYCLE\' END)';

/**
 * Tables (r, p), views (v) and materialized views (m) of the schema.
 */
const RELATIONS = 'SELECT c.relname AS "name", c.relkind AS "kind", c.relpersistence AS "persistence", ' +
    'array_to_string(c.reloptions, \', \') AS "options", ' +
    'CASE WHEN c.relkind = \'p\' THEN pg_get_partkeydef(c.oid) END AS "partitionKey", ' +
    'CASE WHEN c.relispartition THEN (SELECT i.inhparent::regclass::text FROM pg_inherits i WHERE i.inhrelid = c.oid) END AS "parent", ' +
    'pg_get_expr(c.relpartbound, c.oid) AS "bound", ' +
    'CASE WHEN NOT c.relispartition THEN (SELECT string_agg(i.inhparent::regclass::text, \', \' ORDER BY i.inhseqno) ' +
    'FROM pg_inherits i WHERE i.inhrelid = c.oid) END AS "inherits", ' +
    'CASE WHEN c.relkind IN (\'v\', \'m\') THEN pg_get_viewdef(c.oid) END AS "view" ' +
    `FROM pg_class c WHERE c.relnamespace = ${SCHEMA} AND c.relkind IN ('r', 'p', 'v', 'm') AND ${own('pg_class', 'c.oid')}`;

/**
 * The columns of the tables, without dropped and system ones; the collation only when it is not
 * the type's, the options of an identity's sequence.
 */
const COLUMNS = 'SELECT c.relname AS "table", a.attname AS "name", format_type(a.atttypid, a.atttypmod) AS "type", ' +
    'a.attnotnull AS "notNull", pg_get_expr(d.adbin, d.adrelid) AS "expression", a.attidentity AS "identity", ' +
    'a.attgenerated AS "generated", CASE WHEN a.attcollation <> t.typcollation THEN ' +
    'quote_ident(cn.nspname) || \'.\' || quote_ident(co.collname) END AS "collation", ' +
    `(SELECT ${SEQUENCE_OPTIONS} FROM pg_depend sd JOIN pg_sequence s ON s.seqrelid = sd.objid ` +
    'WHERE sd.classid = \'pg_class\'::regclass AND sd.refobjid = c.oid AND sd.refobjsubid = a.attnum AND sd.deptype = \'i\') AS "sequence" ' +
    'FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_type t ON t.oid = a.atttypid ' +
    'LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum ' +
    'LEFT JOIN pg_collation co ON co.oid = a.attcollation LEFT JOIN pg_namespace cn ON cn.oid = co.collnamespace ' +
    `WHERE c.relnamespace = ${SCHEMA} AND c.relkind IN ('r', 'p') AND a.attnum > 0 AND NOT a.attisdropped ` +
    `AND ${own('pg_class', 'c.oid')}`;

/**
 * Primary key, unique, foreign key, check and exclusion constraints of the tables (postgres
 * names every one).
 */
const CONSTRAINTS = 'SELECT c.relname AS "table", k.conname AS "name", pg_get_constraintdef(k.oid) AS "definition" ' +
    'FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid ' +
    `WHERE c.relnamespace = ${SCHEMA} AND k.contype IN ('p', 'u', 'f', 'c', 'x') AND ${own('pg_class', 'c.oid')}`;

/**
 * Indexes of the tables and materialized views, but those backing a primary key, unique or
 * exclusion constraint (the constraint covers them).
 */
const INDEXES = 'SELECT c.relname AS "table", i.relname AS "name", pg_get_indexdef(i.oid) AS "definition" ' +
    'FROM pg_index x JOIN pg_class i ON i.oid = x.indexrelid JOIN pg_class c ON c.oid = x.indrelid ' +
    `WHERE c.relnamespace = ${SCHEMA} AND ${own('pg_class', 'c.oid')} AND NOT EXISTS (SELECT 1 FROM pg_constraint k ` +
    'WHERE k.conindid = x.indexrelid AND k.conrelid = x.indrelid AND k.contype IN (\'p\', \'u\', \'x\'))';

/**
 * User triggers (no internal foreign key ones) and whether they fire.
 */
const TRIGGERS = 'SELECT c.relname AS "table", g.tgname AS "name", pg_get_triggerdef(g.oid) AS "definition", g.tgenabled AS "enabled" ' +
    'FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid ' +
    `WHERE c.relnamespace = ${SCHEMA} AND NOT g.tgisinternal AND ${own('pg_class', 'c.oid')}`;

/**
 * Functions and procedures, keyed `name(identity arguments)`.
 */
const ROUTINES = 'SELECT p.proname || \'(\' || pg_get_function_identity_arguments(p.oid) || \')\' AS "name", ' +
    'pg_get_functiondef(p.oid) AS "definition" FROM pg_proc p ' +
    `WHERE p.pronamespace = ${SCHEMA} AND p.prokind IN ('f', 'p') AND ${own('pg_proc', 'p.oid')}`;

/**
 * Sequences but those of an identity column, with the column a serial one is owned by (always
 * in the same schema).
 */
const SEQUENCES = `SELECT c.relname AS "name", ${SEQUENCE_OPTIONS} AS "options", ` +
    'quote_ident(r.relname) || \'.\' || quote_ident(a.attname) AS "owner", r.relname AS "ownerTable" ' +
    'FROM pg_class c JOIN pg_sequence s ON s.seqrelid = c.oid ' +
    'LEFT JOIN pg_depend d ON d.classid = \'pg_class\'::regclass AND d.objid = c.oid AND d.refclassid = \'pg_class\'::regclass ' +
    'AND d.deptype = \'a\' AND d.refobjsubid > 0 ' +
    'LEFT JOIN pg_class r ON r.oid = d.refobjid LEFT JOIN pg_attribute a ON a.attrelid = d.refobjid AND a.attnum = d.refobjsubid ' +
    `WHERE c.relnamespace = ${SCHEMA} AND c.relkind = 'S' AND ${own('pg_class', 'c.oid')} AND NOT EXISTS ` +
    '(SELECT 1 FROM pg_depend i WHERE i.classid = \'pg_class\'::regclass AND i.objid = c.oid AND i.deptype = \'i\')';

/**
 * Enum (labels in their order), domain, composite (not a table's row type) and range types.
 */
const TYPES = 'SELECT t.typname AS "name", t.typtype AS "type", ' +
    '(SELECT string_agg(quote_literal(l.enumlabel), \', \' ORDER BY l.enumsortorder) FROM pg_enum l WHERE l.enumtypid = t.oid) AS "labels", ' +
    'format_type(t.typbasetype, t.typtypmod) AS "base", t.typnotnull AS "notNull", t.typdefault AS "default", ' +
    '(SELECT string_agg(\'CONSTRAINT \' || quote_ident(k.conname) || \' \' || pg_get_constraintdef(k.oid), \' \' ORDER BY k.conname) ' +
    'FROM pg_constraint k WHERE k.contypid = t.oid AND k.contype = \'c\') AS "checks", ' +
    '(SELECT string_agg(quote_ident(a.attname) || \' \' || format_type(a.atttypid, a.atttypmod), \', \' ORDER BY a.attnum) ' +
    'FROM pg_attribute a WHERE a.attrelid = t.typrelid AND a.attnum > 0 AND NOT a.attisdropped) AS "attributes", ' +
    '(SELECT format_type(r.rngsubtype, NULL) FROM pg_range r WHERE r.rngtypid = t.oid) AS "subtype" ' +
    `FROM pg_type t WHERE t.typnamespace = ${SCHEMA} AND ${own('pg_type', 't.oid')} AND (t.typtype IN ('e', 'd', 'r') ` +
    'OR (t.typtype = \'c\' AND EXISTS (SELECT 1 FROM pg_class r WHERE r.oid = t.typrelid AND r.relkind = \'c\')))';

/**
 * Every extension of the database but plpgsql, which every database has from the start.
 */
const EXTENSIONS = 'SELECT extname AS "name" FROM pg_extension WHERE extname <> \'plpgsql\'';

/**
 * Comments, named by what they are on (see `readPostgresSnapshot`).
 */
const COMMENTS = [
    'SELECT CASE WHEN c.relkind = \'S\' THEN NULL WHEN c.relkind IN (\'i\', \'I\') THEN ' +
    '(SELECT t.relname FROM pg_index x JOIN pg_class t ON t.oid = x.indrelid WHERE x.indexrelid = c.oid) ELSE c.relname END AS "table", ' +
    'CASE WHEN d.objsubid > 0 THEN \'column.\' || a.attname WHEN c.relkind = \'S\' THEN \'sequence.\' || c.relname ' +
    'WHEN c.relkind IN (\'i\', \'I\') THEN \'index.\' || c.relname WHEN c.relkind IN (\'v\', \'m\') THEN \'view\' ELSE \'table\' END AS "name", ' +
    'd.description AS "definition" FROM pg_description d JOIN pg_class c ON c.oid = d.objoid ' +
    'LEFT JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = d.objsubid ' +
    `WHERE d.classoid = 'pg_class'::regclass AND c.relnamespace = ${SCHEMA} AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'i', 'I') ` +
    `AND ${own('pg_class', 'c.oid')}`,
    'SELECT c.relname, \'constraint.\' || k.conname, d.description FROM pg_description d JOIN pg_constraint k ON k.oid = d.objoid ' +
    'JOIN pg_class c ON c.oid = k.conrelid ' +
    `WHERE d.classoid = 'pg_constraint'::regclass AND c.relnamespace = ${SCHEMA} AND ${own('pg_class', 'c.oid')}`,
    'SELECT c.relname, \'trigger.\' || g.tgname, d.description FROM pg_description d JOIN pg_trigger g ON g.oid = d.objoid ' +
    'JOIN pg_class c ON c.oid = g.tgrelid ' +
    `WHERE d.classoid = 'pg_trigger'::regclass AND c.relnamespace = ${SCHEMA} AND ${own('pg_class', 'c.oid')}`,
    'SELECT NULL, \'routine.\' || p.proname || \'(\' || pg_get_function_identity_arguments(p.oid) || \')\', d.description ' +
    'FROM pg_description d JOIN pg_proc p ON p.oid = d.objoid ' +
    `WHERE d.classoid = 'pg_proc'::regclass AND p.pronamespace = ${SCHEMA} AND ${own('pg_proc', 'p.oid')}`,
    'SELECT NULL, \'type.\' || t.typname, d.description FROM pg_description d JOIN pg_type t ON t.oid = d.objoid ' +
    `WHERE d.classoid = 'pg_type'::regclass AND t.typnamespace = ${SCHEMA} AND ${own('pg_type', 't.oid')}`,
].join(' UNION ALL ');

/**
 * The catalogue statements of the postgres reader, each bound to the target schema (but the
 * server version and the extensions, which belong to the database).
 */
export function buildPostgresStatements(schema: string): PostgresStatements {
    const bound = (query: string): PostgresStatement => ({ query, parameters: [schema] });

    return {
        version: { query: 'SELECT current_setting(\'server_version_num\')::int AS "version"', parameters: [] },
        relations: bound(RELATIONS),
        columns: bound(COLUMNS),
        constraints: bound(CONSTRAINTS),
        indexes: bound(INDEXES),
        triggers: bound(TRIGGERS),
        routines: bound(ROUTINES),
        sequences: bound(SEQUENCES),
        types: bound(TYPES),
        extensions: { query: EXTENSIONS, parameters: [] },
        comments: bound(COMMENTS),
    };
}
