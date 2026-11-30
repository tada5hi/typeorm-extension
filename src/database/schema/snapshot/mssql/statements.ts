import type { SnapshotStatement } from '../types';

/**
 * The id of the target schema, bound as `@0`.
 */
const SCHEMA = 'SCHEMA_ID(@0)';

/**
 * An object of the schema the user created.
 */
function own(alias: string): string {
    return `${alias}.schema_id = ${SCHEMA} AND ${alias}.is_ms_shipped = 0`;
}

/**
 * The quoted name of object `name` in schema `schemaId`, qualified when that is not the target
 * schema.
 */
function qualified(schemaId: string, name: string): string {
    return `CASE WHEN ${schemaId} <> ${SCHEMA} THEN QUOTENAME(SCHEMA_NAME(${schemaId})) + '.' ELSE '' END + QUOTENAME(${name})`;
}

/**
 * The quoted names of the columns `[objectId, columnId]` of the rows `ic` of `rows` which match
 * `where`, each followed by `suffix`, in `order`; unbounded (`nvarchar(max)`), as a list of many
 * long names outgrows the `nvarchar(4000)` of a bounded input.
 */
function columnList(rows: string, [objectId, columnId]: [string, string], where: string, order: string, suffix = '\'\''): string {
    return `(SELECT STRING_AGG(CAST(QUOTENAME(c.name) + ${suffix} AS nvarchar(max)), ', ') WITHIN GROUP (ORDER BY ${order}) FROM ${rows} ic ` +
        `JOIN sys.columns c ON c.object_id = ${objectId} AND c.column_id = ${columnId} WHERE ${where})`;
}

/**
 * The server's major version; Azure SQL (engine edition 5 and 8) reports 12, but runs the
 * newest engine.
 */
const VERSION = 'SELECT CASE WHEN CAST(SERVERPROPERTY(\'EngineEdition\') AS int) IN (5, 8) THEN 99 ' +
    'ELSE CAST(SERVERPROPERTY(\'ProductMajorVersion\') AS int) END AS [version]';

/**
 * Whether the session sees every definition of the schema: the catalogue views leave out the
 * rows of objects the user holds no permission on and hide the text of a definition without
 * `VIEW DEFINITION`, both silently. NULL for a schema the user can not see either.
 */
const VISIBILITY = 'SELECT HAS_PERMS_BY_NAME(@0, \'SCHEMA\', \'VIEW DEFINITION\') AS [visible]';

/**
 * Objects of the kinds the reader does not read (`kind`, `name`): any object but a table, view,
 * module, constraint, sequence or synonym (a synonym is not compared), a stand-alone default,
 * memory-optimized, external, graph, file and partitioned tables, indexes but rowstore and
 * columnstore ones (xml, spatial, hash, ...), full-text indexes, numbered procedures, table and
 * CLR types, xml schema collections.
 */
const UNREAD = [
    'SELECT CASE WHEN o.type = \'D\' THEN \'default object\' ELSE LOWER(REPLACE(o.type_desc, \'_\', \' \')) END AS [kind], ' +
    'o.name AS [name] FROM sys.objects o ' +
    `WHERE ${own('o')} AND (o.type NOT IN ('U', 'V', 'P', 'FN', 'IF', 'TF', 'TR', 'PK', 'UQ', 'F', 'C', 'D', 'SO', 'SN') ` +
    'OR (o.type = \'D\' AND o.parent_object_id = 0))',
    'SELECT CASE WHEN t.is_memory_optimized = 1 THEN \'memory-optimized table\' WHEN t.is_external = 1 THEN \'external table\' ' +
    'WHEN t.is_node = 1 OR t.is_edge = 1 THEN \'graph table\' WHEN t.is_filetable = 1 THEN \'file table\' ELSE \'partitioned table\' END, t.name ' +
    `FROM sys.tables t WHERE ${own('t')} AND (t.is_memory_optimized = 1 OR t.is_external = 1 OR t.is_node = 1 OR t.is_edge = 1 ` +
    'OR t.is_filetable = 1 OR EXISTS (SELECT 1 FROM sys.indexes i JOIN sys.partition_schemes p ON p.data_space_id = i.data_space_id ' +
    'WHERE i.object_id = t.object_id))',
    'SELECT LOWER(i.type_desc) + \' index\', o.name + \'.\' + i.name FROM sys.indexes i JOIN sys.objects o ON o.object_id = i.object_id ' +
    `WHERE ${own('o')} AND i.type NOT IN (0, 1, 2, 5, 6)`,
    `SELECT 'full-text index', o.name FROM sys.fulltext_indexes f JOIN sys.objects o ON o.object_id = f.object_id WHERE ${own('o')}`,
    'SELECT \'numbered procedure\', o.name + \';\' + CAST(n.procedure_number AS varchar(10)) FROM sys.numbered_procedures n ' +
    `JOIN sys.objects o ON o.object_id = n.object_id WHERE ${own('o')}`,
    'SELECT CASE WHEN t.is_table_type = 1 THEN \'table type\' ELSE \'clr type\' END, t.name FROM sys.types t ' +
    `WHERE t.schema_id = ${SCHEMA} AND (t.is_table_type = 1 OR t.is_assembly_type = 1)`,
    `SELECT 'xml schema collection', x.name FROM sys.xml_schema_collections x WHERE x.schema_id = ${SCHEMA}`,
].join(' UNION ALL ');

/**
 * Tables with their system-time period, system versioning (the history table's schema when it
 * is another, its name, whether the server named it after the table's object id, also with the
 * suffix it adds when that name is taken, and the retention), change tracking and lock
 * escalation.
 */
const TABLES = 'SELECT t.name AS [name], t.temporal_type AS [temporal], t.lock_escalation_desc AS [lockEscalation], ' +
    `CASE WHEN h.schema_id <> ${SCHEMA} THEN SCHEMA_NAME(h.schema_id) END AS [historySchema], h.name AS [historyName], ` +
    'CASE WHEN h.name = CONCAT(\'MSSQL_TemporalHistoryFor_\', t.object_id) ' +
    'OR h.name LIKE CONCAT(\'MSSQL[_]TemporalHistoryFor[_]\', t.object_id, \'[_]%\') THEN 1 ELSE 0 END AS [historyGenerated], ' +
    'ct.is_track_columns_updated_on AS [changeTracking], t.history_retention_period AS [retention], ' +
    't.history_retention_period_unit_desc AS [retentionUnit], ' +
    '(SELECT QUOTENAME(s.name) + \', \' + QUOTENAME(e.name) FROM sys.periods p ' +
    'JOIN sys.columns s ON s.object_id = p.object_id AND s.column_id = p.start_column_id ' +
    'JOIN sys.columns e ON e.object_id = p.object_id AND e.column_id = p.end_column_id WHERE p.object_id = t.object_id) AS [period] ' +
    'FROM sys.tables t LEFT JOIN sys.tables h ON h.object_id = t.history_table_id ' +
    `LEFT JOIN sys.change_tracking_tables ct ON ct.object_id = t.object_id WHERE ${own('t')}`;

/**
 * The columns of the tables and views (the server keeps a view's columns as they were when the
 * view was created): the type (an alias type by its name, qualified when it is not in the
 * schema), collation, identity, computation (and whether the column is computed), default
 * constraint (its id), the column flags (a character or binary column created with
 * `ANSI_PADDING OFF` too) and what the reader refuses (encryption, a typed xml, a bound rule
 * or default).
 */
const COLUMNS = 'SELECT o.name AS [table], c.name AS [name], ' +
    `CASE WHEN y.is_user_defined = 1 THEN ${qualified('y.schema_id', 'y.name')} ELSE y.name END AS [type], ` +
    'y.is_user_defined AS [alias], c.max_length AS [maxLength], c.precision AS [precision], c.scale AS [scale], ' +
    'c.is_nullable AS [nullable], c.collation_name AS [collation], CAST(i.seed_value AS nvarchar(64)) AS [seed], ' +
    'CAST(i.increment_value AS nvarchar(64)) AS [increment], i.is_not_for_replication AS [identityNotForReplication], ' +
    'c.is_computed AS [isComputed], k.definition AS [computed], k.is_persisted AS [persisted], c.is_sparse AS [sparse], c.is_column_set AS [columnSet], ' +
    'c.is_filestream AS [filestream], c.is_rowguidcol AS [rowguidcol], c.generated_always_type AS [generatedAlways], ' +
    'c.is_hidden AS [hidden], m.masking_function AS [mask], d.definition AS [default], CASE WHEN c.is_ansi_padded = 0 ' +
    'AND TYPE_NAME(c.system_type_id) IN (\'char\', \'varchar\', \'binary\', \'varbinary\') THEN 1 ELSE 0 END AS [unpadded], ' +
    'd.object_id AS [defaultId], CASE WHEN d.is_system_named = 0 THEN QUOTENAME(d.name) END AS [defaultName], c.encryption_type AS [encryption], ' +
    'c.xml_collection_id AS [xmlCollection], c.rule_object_id AS [rule], ' +
    'CASE WHEN c.default_object_id <> 0 AND d.object_id IS NULL THEN 1 ELSE 0 END AS [boundDefault] ' +
    'FROM sys.columns c JOIN sys.objects o ON o.object_id = c.object_id JOIN sys.types y ON y.user_type_id = c.user_type_id ' +
    'LEFT JOIN sys.identity_columns i ON i.object_id = c.object_id AND i.column_id = c.column_id ' +
    'LEFT JOIN sys.computed_columns k ON k.object_id = c.object_id AND k.column_id = c.column_id ' +
    'LEFT JOIN sys.masked_columns m ON m.object_id = c.object_id AND m.column_id = c.column_id ' +
    `LEFT JOIN sys.default_constraints d ON d.object_id = c.default_object_id WHERE ${own('o')} AND o.type IN ('U', 'V')`;

/**
 * The columns of foreign key `f` on its `parent` or `referenced` side, in order.
 */
function foreignKeyColumns(side: 'parent' | 'referenced'): string {
    return columnList(
        'sys.foreign_key_columns',
        [`ic.${side}_object_id`, `ic.${side}_column_id`],
        'ic.constraint_object_id = f.object_id',
        'ic.constraint_column_id',
    );
}

/**
 * Check constraints and foreign keys (`definition`), named `null` when the server named them,
 * with their object id and whether the text of a check is hidden.
 */
const CONSTRAINTS = 'SELECT o.name AS [table], CASE WHEN k.is_system_named = 0 THEN k.name END AS [name], k.object_id AS [id], ' +
    'CASE WHEN k.definition IS NULL THEN 1 ELSE 0 END AS [hidden], ' +
    'CONCAT(\'CHECK (\', k.definition, \')\', CASE WHEN k.is_not_for_replication = 1 THEN \' NOT FOR REPLICATION\' END, ' +
    'CASE WHEN k.is_not_trusted = 1 THEN \' NOT TRUSTED\' END, CASE WHEN k.is_disabled = 1 THEN \' DISABLED\' END) AS [definition] ' +
    `FROM sys.check_constraints k JOIN sys.objects o ON o.object_id = k.parent_object_id WHERE ${own('o')} ` +
    'UNION ALL SELECT o.name, CASE WHEN f.is_system_named = 0 THEN f.name END, f.object_id, 0, ' +
    `CONCAT('FOREIGN KEY (', ${foreignKeyColumns('parent')}, ') REFERENCES ', ` +
    `${qualified('r.schema_id', 'r.name')}, ' (', ${foreignKeyColumns('referenced')}, ` +
    '\') ON DELETE \', ' +
    // the catalogue's own columns (`*_desc`) have another collation than the names of the database
    'REPLACE(f.delete_referential_action_desc COLLATE DATABASE_DEFAULT, \'_\', \' \'), \' ON UPDATE \', ' +
    'REPLACE(f.update_referential_action_desc COLLATE DATABASE_DEFAULT, \'_\', \' \'), ' +
    'CASE WHEN f.is_not_for_replication = 1 THEN \' NOT FOR REPLICATION\' END, CASE WHEN f.is_not_trusted = 1 THEN \' NOT TRUSTED\' END, ' +
    'CASE WHEN f.is_disabled = 1 THEN \' DISABLED\' END) ' +
    'FROM sys.foreign_keys f JOIN sys.objects o ON o.object_id = f.parent_object_id JOIN sys.objects r ON r.object_id = f.referenced_object_id ' +
    `WHERE ${own('o')}`;

/**
 * Indexes of tables and views (no heaps, xml, spatial or hash indexes, no hypothetical ones),
 * with the primary key or unique constraint they back (and its object id): the key columns in
 * order, included columns (all of a columnstore) by name, the columnstore order (SQL Server
 * 2022), the filter (and whether there is one) and options.
 */
function indexes(version: number): string {
    const list = (where: string, order: string, suffix?: string) => columnList(
        'sys.index_columns',
        ['i.object_id', 'ic.column_id'],
        `ic.object_id = i.object_id AND ic.index_id = i.index_id AND ${where}`,
        order,
        suffix,
    );

    return 'SELECT o.name AS [table], i.name AS [name], i.type_desc AS [type], i.is_unique AS [unique], ' +
        'k.type AS [constraint], k.is_system_named AS [systemNamed], k.object_id AS [constraintId], ' +
        `${list('ic.key_ordinal > 0', 'ic.key_ordinal', 'CASE WHEN ic.is_descending_key = 1 THEN \' DESC\' ELSE \'\' END')} AS [keys], ` +
        `${list('ic.is_included_column = 1', 'c.name')} AS [included], ` +
        `${version >= 16 ? list('ic.column_store_order_ordinal > 0', 'ic.column_store_order_ordinal') : 'NULL'} AS [order], ` +
        'i.has_filter AS [hasFilter], i.filter_definition AS [filter], i.ignore_dup_key AS [ignoreDupKey], i.allow_row_locks AS [rowLocks], ' +
        `i.allow_page_locks AS [pageLocks], ${version >= 15 ? 'i.optimize_for_sequential_key' : '0'} AS [sequentialKey], i.is_disabled AS [disabled] ` +
        'FROM sys.indexes i JOIN sys.objects o ON o.object_id = i.object_id ' +
        'LEFT JOIN sys.key_constraints k ON k.parent_object_id = i.object_id AND k.unique_index_id = i.index_id ' +
        `WHERE ${own('o')} AND o.type IN ('U', 'V') AND i.type IN (1, 2, 5, 6) AND i.is_hypothetical = 0`;
}

/**
 * Views, triggers (with the table or view, whether disabled and its first or last events) and
 * routines, with their text (null when encrypted) and the settings it was created under.
 */
const MODULES = 'SELECT RTRIM(o.type) AS [type], o.name AS [name], OBJECT_NAME(o.parent_object_id) AS [table], ' +
    'm.definition AS [definition], m.uses_ansi_nulls AS [ansiNulls], m.uses_quoted_identifier AS [quotedIdentifier], ' +
    'g.is_disabled AS [disabled], (SELECT STRING_AGG(e.type_desc + CASE WHEN e.is_first = 1 THEN \' FIRST\' ELSE \' LAST\' END, \', \') ' +
    'WITHIN GROUP (ORDER BY e.type_desc) FROM sys.trigger_events e WHERE e.object_id = o.object_id AND (e.is_first = 1 OR e.is_last = 1)) AS [order] ' +
    'FROM sys.objects o LEFT JOIN sys.sql_modules m ON m.object_id = o.object_id LEFT JOIN sys.triggers g ON g.object_id = o.object_id ' +
    `WHERE ${own('o')} AND o.type IN ('V', 'TR', 'P', 'FN', 'IF', 'TF')`;

/**
 * Sequences without their current value.
 */
const SEQUENCES = 'SELECT s.name AS [name], CONCAT(\'AS \', CASE WHEN y.is_user_defined = 1 THEN ' +
    `${qualified('y.schema_id', 'y.name')} ELSE y.name END, ` +
    'CASE WHEN y.name IN (\'decimal\', \'numeric\') THEN CONCAT(\'(\', s.precision, \', \', s.scale, \')\') END, ' +
    '\' START WITH \', CAST(s.start_value AS nvarchar(64)), \' INCREMENT BY \', CAST(s.increment AS nvarchar(64)), ' +
    '\' MINVALUE \', CAST(s.minimum_value AS nvarchar(64)), \' MAXVALUE \', CAST(s.maximum_value AS nvarchar(64)), ' +
    'CASE WHEN s.is_cycling = 1 THEN \' CYCLE\' ELSE \' NO CYCLE\' END, CASE WHEN s.is_cached = 0 THEN \' NO CACHE\' ' +
    'WHEN s.cache_size IS NOT NULL THEN CONCAT(\' CACHE \', s.cache_size) ELSE \' CACHE\' END) AS [definition] ' +
    `FROM sys.sequences s JOIN sys.types y ON y.user_type_id = s.user_type_id WHERE ${own('s')}`;

/**
 * Alias types, with their base type and what the reader refuses (a bound rule or default).
 */
const TYPES = 'SELECT t.name AS [name], TYPE_NAME(t.system_type_id) AS [type], t.max_length AS [maxLength], ' +
    't.precision AS [precision], t.scale AS [scale], t.is_nullable AS [nullable], t.collation_name AS [collation], ' +
    't.rule_object_id AS [rule], ' +
    't.default_object_id AS [boundDefault] FROM sys.types t ' +
    `WHERE t.schema_id = ${SCHEMA} AND t.is_user_defined = 1 AND t.is_table_type = 0 AND t.is_assembly_type = 0`;

/**
 * `MS_Description` properties, named like the comments of postgres: `table` is the table or
 * view the commented object is or belongs to (null for a routine, sequence or type), `name` is
 * `table` or `view` for the relation itself, `column.<name>`, `index.<name>`,
 * `constraint.<name>`, `trigger.<name>`, `routine.<name>`, `sequence.<name>`, `type.<name>`;
 * a column or parameter of a routine is `routine.<[name]>.column.<name>` or
 * `routine.<[name]>.parameter.<name>`. `constraintId` is the object id of a commented
 * constraint (the reader names one the server named by its definition).
 */
const COMMENTS = 'SELECT CASE WHEN o.type IN (\'U\', \'V\') THEN o.name ELSE OBJECT_NAME(NULLIF(o.parent_object_id, 0)) END AS [table], ' +
    'CASE WHEN o.type IN (\'U\', \'V\') THEN CASE WHEN p.minor_id > 0 THEN \'column.\' + COL_NAME(o.object_id, p.minor_id) ' +
    'WHEN o.type = \'U\' THEN \'table\' ELSE \'view\' END ' +
    'ELSE CASE WHEN o.type = \'TR\' THEN \'trigger.\' WHEN o.type = \'SO\' THEN \'sequence.\' WHEN o.type IN (\'P\', \'FN\', \'IF\', \'TF\') ' +
    'THEN \'routine.\' ELSE \'constraint.\' END + CASE WHEN p.class = 2 AND p.minor_id > 0 ' +
    'THEN QUOTENAME(o.name) + \'.parameter.\' + (SELECT a.name FROM sys.parameters a WHERE a.object_id = o.object_id AND a.parameter_id = p.minor_id) ' +
    'WHEN p.class = 1 AND p.minor_id > 0 THEN QUOTENAME(o.name) + \'.column.\' + COL_NAME(o.object_id, p.minor_id) ELSE o.name END END AS [name], ' +
    'CAST(p.value AS nvarchar(max)) AS [definition], ' +
    'CASE WHEN o.type IN (\'PK\', \'UQ\', \'F\', \'C\', \'D\') THEN o.object_id END AS [constraintId] FROM sys.extended_properties p JOIN sys.objects o ON o.object_id = p.major_id ' +
    `WHERE p.class IN (1, 2) AND p.name = 'MS_Description' AND ${own('o')} AND o.type <> 'SN' ` +
    'UNION ALL SELECT o.name, \'index.\' + i.name, CAST(p.value AS nvarchar(max)), NULL FROM sys.extended_properties p ' +
    'JOIN sys.indexes i ON i.object_id = p.major_id AND i.index_id = p.minor_id JOIN sys.objects o ON o.object_id = i.object_id ' +
    `WHERE p.class = 7 AND p.name = 'MS_Description' AND ${own('o')} ` +
    'UNION ALL SELECT NULL, \'type.\' + t.name, CAST(p.value AS nvarchar(max)), NULL FROM sys.extended_properties p ' +
    `JOIN sys.types t ON t.user_type_id = p.major_id WHERE p.class = 6 AND p.name = 'MS_Description' AND t.schema_id = ${SCHEMA}`;

/**
 * The catalogue statements of the mssql reader for a server of the major `version`, each bound
 * to the target schema (but the version itself).
 */
export function buildMssqlStatements(schema: string, version: number) {
    const bound = (query: string): SnapshotStatement => ({ query, parameters: [schema] });

    return {
        visibility: bound(VISIBILITY),
        unread: bound(UNREAD),
        tables: bound(TABLES),
        columns: bound(COLUMNS),
        constraints: bound(CONSTRAINTS),
        indexes: bound(indexes(version)),
        modules: bound(MODULES),
        sequences: bound(SEQUENCES),
        types: bound(TYPES),
        comments: bound(COMMENTS),
    };
}

export const MSSQL_VERSION_STATEMENT: SnapshotStatement = { query: VERSION, parameters: [] };
