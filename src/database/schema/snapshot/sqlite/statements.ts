/**
 * Every table, index, view and trigger of the main database as written, without the internal
 * `sqlite_*` objects (autoindexes, `sqlite_sequence`, `sqlite_stat*`), whose name sqlite reserves.
 */
export const SQLITE_OBJECTS = 'SELECT "type", "name", "tbl_name" AS "table", "sql" FROM "main"."sqlite_master" ' +
    'WHERE "sql" IS NOT NULL AND "name" NOT LIKE \'sqlite\\_%\' ESCAPE \'\\\'';

/**
 * The columns of a table (bound by name) in declaration order, generated ones included.
 */
export const SQLITE_COLUMNS = 'SELECT "name" FROM pragma_table_xinfo(?, \'main\') ORDER BY "cid"';
