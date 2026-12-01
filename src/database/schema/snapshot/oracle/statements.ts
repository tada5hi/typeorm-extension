/**
 * Session transforms of `DBMS_METADATA`: every one back to its default first (a caller's own
 * `CONSTRAINTS` or `EMIT_SCHEMA` would hide parts of a definition), then storage, segment
 * attributes, tablespace and the `;` left out.
 */
const SETUP = `BEGIN DBMS_METADATA.SET_TRANSFORM_PARAM(DBMS_METADATA.SESSION_TRANSFORM, 'DEFAULT'); ${
    ['SEGMENT_ATTRIBUTES', 'STORAGE', 'TABLESPACE', 'SQLTERMINATOR']
        .map((name) => `DBMS_METADATA.SET_TRANSFORM_PARAM(DBMS_METADATA.SESSION_TRANSFORM, '${name}', false); `)
        .join('')
}END;`;

/**
 * Every session transform back to its default.
 */
const RESET = 'BEGIN DBMS_METADATA.SET_TRANSFORM_PARAM(DBMS_METADATA.SESSION_TRANSFORM, \'DEFAULT\'); END;';

/**
 * The object types of `user_objects` the reader reads, or which are part of an object it reads
 * (partitions, lob segments, package and type bodies); synonyms are not compared.
 */
const READ_TYPES = [
    'TABLE',
    'TABLE PARTITION',
    'TABLE SUBPARTITION',
    'INDEX',
    'INDEX PARTITION',
    'INDEX SUBPARTITION',
    'LOB',
    'LOB PARTITION',
    'LOB SUBPARTITION',
    'VIEW',
    'MATERIALIZED VIEW',
    'SEQUENCE',
    'TRIGGER',
    'FUNCTION',
    'PROCEDURE',
    'PACKAGE',
    'PACKAGE BODY',
    'TYPE',
    'TYPE BODY',
    'SYNONYM',
].map((type) => `'${type}'`).join(', ');

/**
 * Objects of the kinds the reader does not read (`kind`, `name`): an object of any other type
 * (cluster, java, dimension, queue, database link, domain, the refresh job of a materialized
 * view, ...), nested tables, the overflow and mapping tables of an index-organized table,
 * external and object tables, materialized view logs, and objects of an editions-enabled user.
 */
const UNREAD = [
    `SELECT LOWER(object_type) AS "kind", object_name AS "name" FROM user_objects WHERE object_type NOT IN (${READ_TYPES})`,
    'SELECT CASE WHEN nested = \'YES\' THEN \'nested table\' ELSE \'index-organized table part\' END, table_name FROM user_tables ' +
    'WHERE nested = \'YES\' OR iot_type IN (\'IOT_OVERFLOW\', \'IOT_MAPPING\')',
    'SELECT \'external table\', table_name FROM user_external_tables',
    'SELECT \'object table\', table_name FROM user_object_tables',
    'SELECT \'materialized view log\', log_table FROM user_mview_logs',
    'SELECT \'editioned object\', object_name FROM user_objects_ae WHERE edition_name IS NOT NULL',
].join(' UNION ALL ');

/**
 * The names the server generated, each numbered per database: constraints flagged
 * `GENERATED NAME` (`SYS_C<n>`), objects flagged `Y` (the index of such a constraint,
 * `SYS_IL...`/`SYS_LOB...` lob segments, `ISEQ$$_<id>` identity sequences, ...), and partitions
 * flagged `Y` (`SYS_P<n>`; the object name of a partition row is its table's or index's).
 */
const GENERATED = 'SELECT constraint_name AS "name" FROM user_constraints WHERE generated = \'GENERATED NAME\' ' +
    'UNION ALL SELECT NVL(subobject_name, object_name) FROM user_objects WHERE generated = \'Y\'';

/**
 * The generated names (see `GENERATED`) a user also gave to a column or an object of their own:
 * the scrub of generated names can not tell the two apart.
 */
const AMBIGUOUS = `SELECT DISTINCT g."name" FROM (${GENERATED}) g WHERE g."name" IN (SELECT column_name FROM user_tab_cols ` +
    'UNION ALL SELECT object_name FROM user_objects WHERE generated = \'N\')';

/**
 * Tables with their definition; the secondary tables of a domain index (`DR$...`) are part of
 * the index.
 */
const TABLES = 'SELECT table_name AS "name", DBMS_METADATA.GET_DDL(\'TABLE\', table_name) AS "ddl" FROM user_tables ' +
    'WHERE secondary = \'N\' AND (iot_type IS NULL OR iot_type = \'IOT\')';

/**
 * Indexes with their definition and visibility (which `GET_DDL` leaves out without segment
 * attributes), without the lob indexes and the primary key of an index-organized table (both
 * part of their table) and the indexes of secondary tables.
 */
const INDEXES = 'SELECT i.table_name AS "table", i.index_name AS "name", i.visibility AS "visibility", ' +
    'DBMS_METADATA.GET_DDL(\'INDEX\', i.index_name) AS "ddl" ' +
    'FROM user_indexes i WHERE i.index_type NOT IN (\'LOB\', \'IOT - TOP\') AND NOT (i.table_owner = USER AND i.table_name IN ' +
    '(SELECT table_name FROM user_tables WHERE secondary = \'Y\'))';

/**
 * Views and materialized views (whose table is read as a table), sequences (not those of
 * identity columns), triggers (with their table or view when it is the user's own; not those
 * of a table in the recycle bin), routines (functions, procedures, packages with their bodies)
 * and types (with their bodies), each with its definition.
 */
const DEFINITIONS = [
    'SELECT \'view\' AS "kind", NULL AS "table", view_name AS "name", DBMS_METADATA.GET_DDL(\'VIEW\', view_name) AS "ddl" FROM user_views',
    'SELECT \'materialized view\', NULL, mview_name, DBMS_METADATA.GET_DDL(\'MATERIALIZED_VIEW\', mview_name) FROM user_mviews',
    'SELECT \'sequence\', NULL, s.sequence_name, DBMS_METADATA.GET_DDL(\'SEQUENCE\', s.sequence_name) FROM user_sequences s ' +
    'WHERE NOT EXISTS (SELECT 1 FROM user_tab_identity_cols c WHERE c.sequence_name = s.sequence_name)',
    'SELECT \'trigger\', CASE WHEN table_owner = USER THEN table_name END, trigger_name, DBMS_METADATA.GET_DDL(\'TRIGGER\', trigger_name) ' +
    'FROM user_triggers t WHERE NOT EXISTS (SELECT 1 FROM user_recyclebin r WHERE r.object_name = t.trigger_name)',
    'SELECT CASE WHEN object_type = \'TYPE\' THEN \'type\' ELSE \'routine\' END, NULL, object_name, ' +
    'DBMS_METADATA.GET_DDL(object_type, object_name) FROM user_objects ' +
    'WHERE object_type IN (\'FUNCTION\', \'PROCEDURE\', \'PACKAGE\', \'TYPE\') AND generated = \'N\'',
].join(' UNION ALL ');

/**
 * Comments on tables, views, materialized views and their columns, named like those of
 * postgres: `table`, `view`, `column.<name>`.
 */
const COMMENTS = 'SELECT c.table_name AS "table", LOWER(c.table_type) AS "name", c.comments AS "definition" FROM user_tab_comments c ' +
    'WHERE c.comments IS NOT NULL AND c.table_type IN (\'TABLE\', \'VIEW\') ' +
    'AND NOT EXISTS (SELECT 1 FROM user_mviews m WHERE m.container_name = c.table_name) ' +
    // without the server's own comment, which names the owner
    'UNION ALL SELECT mview_name, \'view\', comments FROM user_mview_comments WHERE comments IS NOT NULL ' +
    'AND comments <> \'snapshot table for snapshot \' || USER || \'.\' || mview_name ' +
    'UNION ALL SELECT table_name, \'column.\' || column_name, comments FROM user_col_comments WHERE comments IS NOT NULL';

/**
 * The catalogue statements of the oracle reader. None takes a value: each reads the objects of
 * the session user (`USER_*` views), and `DBMS_METADATA.GET_DDL` gets each name from a
 * catalogue column.
 */
export const ORACLE_STATEMENTS = {
    setup: SETUP,
    reset: RESET,
    unread: UNREAD,
    generated: GENERATED,
    ambiguous: AMBIGUOUS,
    tables: TABLES,
    indexes: INDEXES,
    definitions: DEFINITIONS,
    comments: COMMENTS,
};
