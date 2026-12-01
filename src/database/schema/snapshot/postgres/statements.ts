import type { SnapshotStatement } from '../types';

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
 * The qualified name of a collation, when it is not `fallback` (the type's own).
 */
function collation(oid: string, fallback: string): string {
    return '(SELECT quote_ident(cn.nspname) || \'.\' || quote_ident(co.collname) FROM pg_collation co ' +
        `JOIN pg_namespace cn ON cn.oid = co.collnamespace WHERE co.oid = ${oid} AND ${oid} <> ${fallback})`;
}

/**
 * The options of a sequence `s` (a `pg_sequence` row), without its current value.
 */
const SEQUENCE_OPTIONS = 'concat_ws(\' \', \'AS \' || format_type(s.seqtypid, NULL), \'INCREMENT BY \' || s.seqincrement, ' +
    '\'MINVALUE \' || s.seqmin, \'MAXVALUE \' || s.seqmax, \'START WITH \' || s.seqstart, \'CACHE \' || s.seqcache, ' +
    'CASE WHEN s.seqcycle THEN \'CYCLE\' ELSE \'NO CYCLE\' END)';

/**
 * The quoted name of the index of table `c` which `flag` marks.
 */
function indexFlagged(flag: string): string {
    return `(SELECT quote_ident(i.relname) FROM pg_index x JOIN pg_class i ON i.oid = x.indexrelid WHERE x.indrelid = c.oid AND x.${flag})`;
}

/**
 * Tables (r, p), views (v) and materialized views (m) of the schema, with the names of their
 * partition ancestors in the schema.
 */
const RELATIONS = 'SELECT c.relname AS "name", c.relkind AS "kind", c.relpersistence AS "persistence", ' +
    'CASE WHEN am.amname <> \'heap\' THEN quote_ident(am.amname) END AS "accessMethod", ' +
    'CASE WHEN c.reloftype <> 0 THEN format_type(c.reloftype, NULL) END AS "ofType", ' +
    'array_to_string(c.reloptions, \', \') AS "options", ' +
    'CASE WHEN c.relkind = \'p\' THEN pg_get_partkeydef(c.oid) END AS "partitionKey", ' +
    'CASE WHEN c.relispartition THEN (SELECT i.inhparent::regclass::text FROM pg_inherits i WHERE i.inhrelid = c.oid) END AS "parent", ' +
    'pg_get_expr(c.relpartbound, c.oid) AS "bound", ' +
    'CASE WHEN NOT c.relispartition THEN (SELECT string_agg(i.inhparent::regclass::text, \', \' ORDER BY i.inhseqno) ' +
    'FROM pg_inherits i WHERE i.inhrelid = c.oid) END AS "inherits", ' +
    'c.relrowsecurity AS "rowSecurity", c.relforcerowsecurity AS "forceRowSecurity", c.relreplident AS "replicaIdentity", ' +
    `${indexFlagged('indisreplident')} AS "replicaIndex", ${indexFlagged('indisclustered')} AS "clusterOn", ` +
    'c.relispopulated AS "populated", CASE WHEN c.relkind IN (\'v\', \'m\') THEN pg_get_viewdef(c.oid) END AS "view", ' +
    'ARRAY(SELECT a.relname::text FROM pg_partition_ancestors(c.oid) x JOIN pg_class a ON a.oid = x.relid ' +
    'WHERE a.oid <> c.oid AND a.relnamespace = c.relnamespace) AS "ancestors" ' +
    'FROM pg_class c LEFT JOIN pg_am am ON am.oid = c.relam ' +
    `WHERE c.relnamespace = ${SCHEMA} AND c.relkind IN ('r', 'p', 'v', 'm') AND ${own('pg_class', 'c.oid')}`;

/**
 * The columns of the tables and views, without dropped and system ones; the collation only when
 * it is not the type's, the options of an identity's sequence, those of a not-null constraint
 * (postgres 18; none before).
 */
const COLUMNS = 'SELECT c.relname AS "table", a.attname AS "name", format_type(a.atttypid, a.atttypmod) AS "type", ' +
    'a.attnotnull OR n.oid IS NOT NULL AS "notNull", NULLIF(concat_ws(\' \', CASE WHEN NOT n.convalidated THEN \'NOT VALID\' END, ' +
    'CASE WHEN n.connoinherit THEN \'NO INHERIT\' END), \'\') AS "notNullOptions", ' +
    'pg_get_expr(d.adbin, d.adrelid) AS "expression", a.attidentity AS "identity", a.attgenerated AS "generated", ' +
    `${collation('a.attcollation', 't.typcollation')} AS "collation", a.attislocal AS "local", ` +
    `(SELECT ${SEQUENCE_OPTIONS} FROM pg_depend sd JOIN pg_sequence s ON s.seqrelid = sd.objid ` +
    'WHERE sd.classid = \'pg_class\'::regclass AND sd.refobjid = c.oid AND sd.refobjsubid = a.attnum AND sd.deptype = \'i\') AS "sequence" ' +
    'FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_type t ON t.oid = a.atttypid ' +
    'LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum ' +
    'LEFT JOIN pg_constraint n ON n.conrelid = a.attrelid AND n.contype = \'n\' AND n.conkey = ARRAY[a.attnum]::int2[] ' +
    `WHERE c.relnamespace = ${SCHEMA} AND c.relkind IN ('r', 'p', 'v', 'm') AND a.attnum > 0 AND NOT a.attisdropped ` +
    `AND ${own('pg_class', 'c.oid')}`;

/**
 * Table-scoped definitions keyed by name: constraints (primary key, unique, foreign key, check,
 * exclusion; postgres names every one), indexes but those backing a primary key, unique or
 * exclusion constraint, triggers (no internal ones), rules (no view's `_RETURN`) and policies.
 * `state` is how a trigger or rule fires (`O`: simply).
 */
function scoped(columns: string, from: string, where: string): string {
    return `SELECT c.relname AS "table", ${columns} FROM ${from} WHERE c.relnamespace = ${SCHEMA} AND ${own('pg_class', 'c.oid')} AND ${where}`;
}

const CONSTRAINTS = scoped(
    'k.conname AS "name", pg_get_constraintdef(k.oid) AS "definition"',
    'pg_constraint k JOIN pg_class c ON c.oid = k.conrelid',
    'k.contype IN (\'p\', \'u\', \'f\', \'c\', \'x\')',
);

const INDEXES = scoped(
    'i.relname AS "name", pg_get_indexdef(i.oid) AS "definition"',
    'pg_index x JOIN pg_class i ON i.oid = x.indexrelid JOIN pg_class c ON c.oid = x.indrelid',
    'NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conindid = x.indexrelid AND k.conrelid = x.indrelid AND k.contype IN (\'p\', \'u\', \'x\'))',
);

const TRIGGERS = scoped(
    'g.tgname AS "name", pg_get_triggerdef(g.oid) AS "definition", g.tgenabled AS "state"',
    'pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid',
    'NOT g.tgisinternal',
);

const RULES = scoped(
    'r.rulename AS "name", pg_get_ruledef(r.oid) AS "definition", r.ev_enabled AS "state"',
    'pg_rewrite r JOIN pg_class c ON c.oid = r.ev_class',
    'r.rulename <> \'_RETURN\'',
);

const POLICIES = scoped(
    'p.polname AS "name", concat_ws(\' \', CASE WHEN p.polpermissive THEN \'AS PERMISSIVE\' ELSE \'AS RESTRICTIVE\' END, ' +
    '\'FOR \' || CASE p.polcmd WHEN \'r\' THEN \'SELECT\' WHEN \'a\' THEN \'INSERT\' WHEN \'w\' THEN \'UPDATE\' WHEN \'d\' THEN \'DELETE\' ELSE \'ALL\' END, ' +
    '\'TO \' || (SELECT string_agg(r, \', \' ORDER BY r) FROM (SELECT CASE WHEN o = 0 THEN \'PUBLIC\' ELSE quote_ident(pg_get_userbyid(o)) END AS r ' +
    'FROM unnest(p.polroles) o) roles), \'USING (\' || pg_get_expr(p.polqual, p.polrelid) || \')\', ' +
    '\'WITH CHECK (\' || pg_get_expr(p.polwithcheck, p.polrelid) || \')\') AS "definition"',
    'pg_policy p JOIN pg_class c ON c.oid = p.polrelid',
    'true',
);

/**
 * Functions and procedures, keyed `name(identity arguments)`.
 */
const ROUTINES = 'SELECT p.proname || \'(\' || pg_get_function_identity_arguments(p.oid) || \')\' AS "name", ' +
    'pg_get_functiondef(p.oid) AS "definition" FROM pg_proc p ' +
    `WHERE p.pronamespace = ${SCHEMA} AND p.prokind IN ('f', 'p') AND ${own('pg_proc', 'p.oid')}`;

/**
 * `select` from the table and column owning a serial sequence `c` (always in its schema), or
 * with `identity` an identity column's sequence too.
 */
function sequenceOwner(select: string, identity = false): string {
    return `(SELECT ${select} FROM pg_depend d JOIN pg_class r ON r.oid = d.refobjid ` +
        'JOIN pg_attribute a ON a.attrelid = r.oid AND a.attnum = d.refobjsubid WHERE d.classid = \'pg_class\'::regclass ' +
        `AND d.objid = c.oid AND d.refclassid = 'pg_class'::regclass AND d.deptype IN ('a'${identity ? ', \'i\'' : ''}))`;
}

/**
 * Sequences but those of an identity column, with the column a serial one is owned by.
 */
const SEQUENCES = 'SELECT c.relname AS "name", concat_ws(\' \', CASE WHEN c.relpersistence = \'u\' THEN \'UNLOGGED\' END, ' +
    `${SEQUENCE_OPTIONS}, ${sequenceOwner('\'OWNED BY \' || quote_ident(r.relname) || \'.\' || quote_ident(a.attname)')}) AS "definition", ` +
    `${sequenceOwner('r.relname')} AS "owner" FROM pg_class c JOIN pg_sequence s ON s.seqrelid = c.oid ` +
    `WHERE c.relnamespace = ${SCHEMA} AND c.relkind = 'S' AND ${own('pg_class', 'c.oid')} AND NOT EXISTS ` +
    '(SELECT 1 FROM pg_depend i WHERE i.classid = \'pg_class\'::regclass AND i.objid = c.oid AND i.deptype = \'i\')';

/**
 * Enum (labels in their order), domain, composite (not a table's row type) and range types; the
 * multirange type (postgres 14 or later) of a range is part of the range's definition, as
 * postgres creates and drops it with the range.
 */
function types(version: number): string {
    const multirange = version >= 140000 ? ', \'MULTIRANGE_TYPE_NAME = \' || format_type(r.rngmultitypid, NULL)' : '';

    return 'SELECT t.typname AS "name", t.typtype AS "type", ' +
        '(SELECT string_agg(quote_literal(l.enumlabel), \', \' ORDER BY l.enumsortorder) FROM pg_enum l WHERE l.enumtypid = t.oid) AS "labels", ' +
        'format_type(t.typbasetype, t.typtypmod) AS "base", ' +
        `${collation('t.typcollation', '(SELECT b.typcollation FROM pg_type b WHERE b.oid = t.typbasetype)')} AS "collation", ` +
        't.typnotnull AS "notNull", pg_get_expr(t.typdefaultbin, 0) AS "default", ' +
        '(SELECT string_agg(\'CONSTRAINT \' || quote_ident(k.conname) || \' \' || pg_get_constraintdef(k.oid), \' \' ORDER BY k.conname) ' +
        'FROM pg_constraint k WHERE k.contypid = t.oid AND k.contype = \'c\') AS "checks", ' +
        '(SELECT string_agg(concat_ws(\' \', quote_ident(a.attname), format_type(a.atttypid, a.atttypmod), ' +
        `'COLLATE ' || ${collation('a.attcollation', 'at.typcollation')}), ', ' ORDER BY a.attnum) ` +
        'FROM pg_attribute a JOIN pg_type at ON at.oid = a.atttypid WHERE a.attrelid = t.typrelid AND a.attnum > 0 AND NOT a.attisdropped) AS "attributes", ' +
        '(SELECT concat_ws(\', \', \'SUBTYPE = \' || format_type(r.rngsubtype, NULL), ' +
        '\'SUBTYPE_OPCLASS = \' || (SELECT quote_ident(n.nspname) || \'.\' || quote_ident(o.opcname) FROM pg_opclass o ' +
        'JOIN pg_namespace n ON n.oid = o.opcnamespace WHERE o.oid = r.rngsubopc), ' +
        `'COLLATION = ' || ${collation('r.rngcollation', '(SELECT s.typcollation FROM pg_type s WHERE s.oid = r.rngsubtype)')}, ` +
        '\'CANONICAL = \' || NULLIF(r.rngcanonical::oid, 0)::regproc::text, \'SUBTYPE_DIFF = \' || NULLIF(r.rngsubdiff::oid, 0)::regproc::text' +
        `${multirange}) FROM pg_range r WHERE r.rngtypid = t.oid) AS "range" ` +
        `FROM pg_type t WHERE t.typnamespace = ${SCHEMA} AND ${own('pg_type', 't.oid')} AND (t.typtype IN ('e', 'd', 'r') ` +
        'OR (t.typtype = \'c\' AND EXISTS (SELECT 1 FROM pg_class r WHERE r.oid = t.typrelid AND r.relkind = \'c\')))';
}

/**
 * Collations with every property the catalogue has (they vary by version), but the version of
 * the library which provides them.
 */
const COLLATIONS = 'SELECT o.collname AS "name", ' +
    '(to_jsonb(o) - ARRAY[\'oid\', \'collname\', \'collnamespace\', \'collowner\', \'collversion\'])::text AS "definition" ' +
    `FROM pg_collation o WHERE o.collnamespace = ${SCHEMA} AND ${own('pg_collation', 'o.oid')}`;

/**
 * Every extension of the database but plpgsql, which every database has from the start.
 */
const EXTENSIONS = 'SELECT extname AS "name", \'\' AS "definition" FROM pg_extension WHERE extname <> \'plpgsql\'';

/**
 * Comments, named by what they are on (see `readPostgresSnapshot`).
 */
function commented(catalog: string, table: string, name: string, from: string, where: string): string {
    return `SELECT ${table} AS "table", ${name} AS "name", d.description AS "definition" FROM pg_description d ${from} ` +
        `WHERE d.classoid = '${catalog}'::regclass AND ${where}`;
}

const COMMENTS = [
    commented(
        'pg_class',
        `CASE WHEN c.relkind = 'S' THEN ${sequenceOwner('r.relname', true)} WHEN c.relkind = 'c' THEN NULL WHEN c.relkind IN ('i', 'I') THEN ` +
        '(SELECT t.relname FROM pg_index x JOIN pg_class t ON t.oid = x.indrelid WHERE x.indexrelid = c.oid) ELSE c.relname END',
        'CASE WHEN c.relkind = \'c\' THEN \'type.\' || quote_ident(c.relname) || \'.column.\' || a.attname ' +
        'WHEN d.objsubid > 0 THEN \'column.\' || a.attname WHEN c.relkind = \'S\' THEN \'sequence.\' || c.relname ' +
        'WHEN c.relkind IN (\'i\', \'I\') THEN \'index.\' || c.relname WHEN c.relkind IN (\'v\', \'m\') THEN \'view\' ELSE \'table\' END',
        'JOIN pg_class c ON c.oid = d.objoid LEFT JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = d.objsubid',
        `c.relnamespace = ${SCHEMA} AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'i', 'I', 'c') AND ${own('pg_class', 'c.oid')} ` +
        `AND ${own('pg_type', 'c.reltype')}`,
    ),
    commented(
        'pg_constraint',
        'NULL',
        '\'type.\' || quote_ident(t.typname) || \'.constraint.\' || k.conname',
        'JOIN pg_constraint k ON k.oid = d.objoid JOIN pg_type t ON t.oid = k.contypid',
        `t.typnamespace = ${SCHEMA} AND ${own('pg_type', 't.oid')}`,
    ),
    ...[
        ['pg_constraint', 'constraint', 'k.conname', 'k.conrelid'],
        ['pg_trigger', 'trigger', 'k.tgname', 'k.tgrelid'],
        ['pg_rewrite', 'rule', 'k.rulename', 'k.ev_class'],
        ['pg_policy', 'policy', 'k.polname', 'k.polrelid'],
    ].map(([catalog, kind, name, table]) => commented(
        catalog,
        'c.relname',
        `'${kind}.' || ${name}`,
        `JOIN ${catalog} k ON k.oid = d.objoid JOIN pg_class c ON c.oid = ${table}`,
        `c.relnamespace = ${SCHEMA} AND ${own('pg_class', 'c.oid')}`,
    )),
    ...[
        ['pg_proc', '\'routine.\' || k.proname || \'(\' || pg_get_function_identity_arguments(k.oid) || \')\'', 'k.pronamespace'],
        ['pg_type', '\'type.\' || quote_ident(k.typname)', 'k.typnamespace'],
        ['pg_collation', '\'collation.\' || k.collname', 'k.collnamespace'],
    ].map(([catalog, name, namespace]) => commented(
        catalog,
        'NULL',
        name,
        `JOIN ${catalog} k ON k.oid = d.objoid`,
        `${namespace} = ${SCHEMA} AND ${own(catalog, 'k.oid')}`,
    )),
].join(' UNION ALL ');

/**
 * Objects of the kinds the reader does not read: kind, catalogue, name and schema column, and a
 * condition. A schema holding one is refused rather than read without it.
 */
const UNREAD: [string, string, string, string, string][] = [
    ['aggregate', 'pg_proc', 'proname', 'pronamespace', 'prokind = \'a\''],
    ['window function', 'pg_proc', 'proname', 'pronamespace', 'prokind = \'w\''],
    ['operator', 'pg_operator', 'oprname', 'oprnamespace', 'true'],
    ['operator class', 'pg_opclass', 'opcname', 'opcnamespace', 'true'],
    ['operator family', 'pg_opfamily', 'opfname', 'opfnamespace', 'true'],
    ['statistics object', 'pg_statistic_ext', 'stxname', 'stxnamespace', 'true'],
    ['foreign table', 'pg_class', 'relname', 'relnamespace', 'relkind = \'f\''],
    ['text search configuration', 'pg_ts_config', 'cfgname', 'cfgnamespace', 'true'],
    ['text search dictionary', 'pg_ts_dict', 'dictname', 'dictnamespace', 'true'],
    ['text search parser', 'pg_ts_parser', 'prsname', 'prsnamespace', 'true'],
    ['text search template', 'pg_ts_template', 'tmplname', 'tmplnamespace', 'true'],
    ['conversion', 'pg_conversion', 'conname', 'connamespace', 'true'],
    ['shell type', 'pg_type', 'typname', 'typnamespace', 'NOT typisdefined'],
    // not the array type postgres creates for every type
    ['base type', 'pg_type', 'typname', 'typnamespace', 'typtype = \'b\' AND NOT EXISTS (SELECT 1 FROM pg_type el WHERE el.typarray = o.oid)'],
];

const UNREAD_OBJECTS = UNREAD.map(([kind, catalog, name, namespace, condition]) => `SELECT '${kind}' AS "kind", ${name}::text AS "name" ` +
    `FROM ${catalog} o WHERE ${namespace} = ${SCHEMA} AND ${own(catalog, 'o.oid')} AND ${condition}`).join(' UNION ALL ');

/**
 * Indexes which are not valid or not ready (a failed `CREATE INDEX CONCURRENTLY`, an index on
 * only a partitioned table), with their table: `pg_get_indexdef` prints one like a valid index.
 */
const INVALID_INDEXES = 'SELECT \'invalid index\' AS "kind", i.relname::text AS "name", c.relname AS "table" FROM pg_index x ' +
    'JOIN pg_class i ON i.oid = x.indexrelid JOIN pg_class c ON c.oid = x.indrelid ' +
    `WHERE i.relnamespace = ${SCHEMA} AND ${own('pg_class', 'i.oid')} AND NOT (x.indisvalid AND x.indisready)`;

export const POSTGRES_VERSION_STATEMENT: SnapshotStatement = {
    query: 'SELECT current_setting(\'server_version_num\')::int AS "version"',
    parameters: [],
};

/**
 * The catalogue statements of the postgres reader for a server of `version`
 * (`server_version_num`), each bound to the target schema (but the extensions, which belong to
 * the database).
 */
export function buildPostgresStatements(schema: string, version: number) {
    const bound = (query: string): SnapshotStatement => ({ query, parameters: [schema] });
    const unbound = (query: string): SnapshotStatement => ({ query, parameters: [] });

    return {
        unread: bound(UNREAD_OBJECTS),
        invalidIndexes: bound(INVALID_INDEXES),
        relations: bound(RELATIONS),
        columns: bound(COLUMNS),
        constraints: bound(CONSTRAINTS),
        indexes: bound(INDEXES),
        triggers: bound(TRIGGERS),
        rules: bound(RULES),
        policies: bound(POLICIES),
        routines: bound(ROUTINES),
        sequences: bound(SEQUENCES),
        types: bound(types(version)),
        collations: bound(COLLATIONS),
        extensions: unbound(EXTENSIONS),
        comments: bound(COMMENTS),
    };
}
