/**
 * Every table, index, view and trigger of the main database as written, without the internal
 * `sqlite_*` objects (autoindexes, `sqlite_sequence`, `sqlite_stat*`), whose name sqlite reserves,
 * and without the shadow tables of a virtual table (and what is on them), whose shape the virtual
 * table's own text determines. `pragma_table_list` needs sqlite 3.37: an older one refuses the read.
 */
export const SQLITE_OBJECTS = 'SELECT "type", "name", "tbl_name" AS "table", "sql" FROM "main"."sqlite_master" ' +
    'WHERE "sql" IS NOT NULL AND "name" NOT LIKE \'sqlite\\_%\' ESCAPE \'\\\' AND "tbl_name" NOT IN ' +
    '(SELECT "name" FROM pragma_table_list WHERE "schema" = \'main\' AND "type" = \'shadow\')';

/**
 * The columns of a table (bound by name) in declaration order, generated ones included.
 */
export const SQLITE_COLUMNS = 'SELECT "name" FROM pragma_table_xinfo(?, \'main\') ORDER BY "cid"';
