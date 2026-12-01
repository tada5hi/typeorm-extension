import { escapeMysqlIdentifier } from '../normalize';

/**
 * The server version, the session settings which change what `SHOW CREATE` prints, and
 * whether the server has JavaScript libraries (mysql 9.2 and later).
 */
const SESSION = 'SELECT VERSION() AS `version`, @@SESSION.sql_mode AS `mode`, @@SESSION.sql_quote_show_create AS `quoted`, ' +
    '(SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = \'information_schema\' AND table_name = \'LIBRARIES\') AS `libraries`';

/**
 * Whether mysql (8.0.30 and later) shows generated invisible primary keys in `SHOW CREATE TABLE`.
 */
const GIPK = 'SELECT @@SESSION.show_gipk_in_create_table_and_information_schema AS `shown`';

/**
 * Objects of the database the reader does not read: events, and routines other than
 * procedures and functions (mariadb packages).
 */
const UNREAD = 'SELECT \'event\' AS `kind`, event_name AS `name` FROM information_schema.events WHERE event_schema = DATABASE() ' +
    'UNION ALL SELECT LOWER(routine_type), routine_name FROM information_schema.routines ' +
    'WHERE routine_schema = DATABASE() AND routine_type NOT IN (\'PROCEDURE\', \'FUNCTION\')';

/**
 * JavaScript libraries (mysql 9.2 and later), which the reader does not read either.
 */
const LIBRARIES = 'SELECT \'library\' AS `kind`, library_name AS `name` FROM information_schema.libraries WHERE library_schema = DATABASE()';

/**
 * Every object of the database: tables (system versioned ones too), views and mariadb
 * sequences, triggers with their table and order, procedures and functions. The type is the
 * keyword of its `SHOW CREATE` statement; another table type is refused by the reader.
 * Temporary tables (which mariadb lists) belong to a session, not to the schema.
 */
const OBJECTS = 'SELECT CASE WHEN table_type IN (\'BASE TABLE\', \'SYSTEM VERSIONED\') THEN \'TABLE\' ELSE table_type END AS `type`, ' +
    'table_name AS `name`, NULL AS `table`, NULL AS `order` FROM information_schema.tables ' +
    'WHERE table_schema = DATABASE() AND table_type <> \'TEMPORARY\' ' +
    'UNION ALL SELECT \'TRIGGER\', trigger_name, event_object_table, action_order FROM information_schema.triggers ' +
    'WHERE trigger_schema = DATABASE() ' +
    'UNION ALL SELECT routine_type, routine_name, NULL, NULL FROM information_schema.routines WHERE routine_schema = DATABASE()';

/**
 * The catalogue statements of the mysql / mariadb reader, each scoped to the current database.
 */
export const MYSQL_STATEMENTS = {
    session: SESSION,
    gipk: GIPK,
    unread: UNREAD,
    libraries: LIBRARIES,
    objects: OBJECTS,
};

/**
 * The `SHOW CREATE <type>` statement of an object of the current database. It takes no
 * parameters: the name comes from the catalogue and is escaped here.
 */
export function buildMysqlShowStatement(type: string, name: string): string {
    return `SHOW CREATE ${type} ${escapeMysqlIdentifier(name)}`;
}
