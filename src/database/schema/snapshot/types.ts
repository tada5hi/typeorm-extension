import type { QueryRunner } from 'typeorm';

/**
 * What a snapshot object describes.
 *
 * @experimental The schema snapshot API may change in a minor release.
 */
export type SchemaSnapshotObjectKind = 'table' |
    'column' |
    'index' |
    'constraint' |
    'comment' |
    'view' |
    'trigger' |
    'rule' |
    'policy' |
    'routine' |
    'sequence' |
    'type' |
    'collation' |
    'extension';

/**
 * One object of a schema, as the database defines it.
 *
 * @experimental The schema snapshot API may change in a minor release.
 */
export type SchemaSnapshotObject = {
    kind: SchemaSnapshotObjectKind,
    /**
     * The table the object belongs to (column, index, constraint, trigger, rule, policy, the
     * comment of a table or column), null for one which belongs to no table (a table itself,
     * view, routine, sequence, type, collation, extension).
     */
    table: string | null,
    /**
     * The object's own, unqualified name, unique per kind and table (`routine(signature)` for a
     * routine). An object whose name the server generates is named `#` (its definition tells it
     * apart).
     */
    name: string,
    /**
     * The normalized definition text, without the own schema qualifier.
     */
    definition: string,
};

/**
 * A normalized, read-only description of a database schema: one object per table, column,
 * index, constraint, comment, view, trigger, rule, policy, routine, sequence, type, collation
 * and extension, sorted by kind, then table, then name.
 *
 * @experimental The schema snapshot API may change in a minor release.
 */
export type SchemaSnapshot = {
    objects: SchemaSnapshotObject[],
};

/**
 * @experimental The schema snapshot API may change in a minor release.
 */
export type SchemaSnapshotOptions = {
    /**
     * Query runner to read with. It is never released by the reader.
     */
    queryRunner?: QueryRunner,
    /**
     * Tables left out of the snapshot, with every object that belongs to them (the migrations
     * and metadata tables always are).
     */
    ignoreTables?: string[],
};

/**
 * One difference between two schema snapshots. `missing` means the object exists in the
 * expected snapshot only (`expected` holds its definition), `extra` in the actual one only
 * (`actual`), `changed` in both with another definition (both).
 *
 * @experimental The schema snapshot API may change in a minor release.
 */
export type SchemaSnapshotDifference = {
    kind: SchemaSnapshotObjectKind,
    table: string | null,
    name: string,
    type: 'missing' | 'extra' | 'changed',
    expected?: string,
    actual?: string,
};

// Internal: the barrel (index.ts) re-exports the public types above by name only.

/**
 * What a driver reader reads: the schema (postgres, cockroachdb, mssql), database (mysql,
 * mariadb), owner (oracle) or `main` (better-sqlite3), without the tables `isExcluded` tells.
 */
export type SnapshotReadContext = {
    queryRunner: QueryRunner,
    schema: string,
    isExcluded: (table: string) => boolean,
};

/**
 * A catalogue query and its parameters.
 */
export type SnapshotStatement = {
    query: string,
    parameters: unknown[],
};

/**
 * Read every object of the schema from the catalogue of one driver. An object kind the server
 * can not report throws `SchemaSnapshotError.notReadable`, never a smaller list.
 */
export type SnapshotReader = (context: SnapshotReadContext) => Promise<SchemaSnapshotObject[]>;

/**
 * One token of a definition: a string literal (postgres and cockroachdb: also a dollar-quoted
 * body; mysql and mariadb: also `"..."`), a quoted identifier (`"a"`, mssql and better-sqlite3
 * `[a]`, mysql, mariadb and better-sqlite3 `` `a` ``), a comment, a word, or any other single
 * character.
 */
export type SnapshotToken = {
    kind: 'literal' | 'identifier' | 'comment' | 'word' | 'other',
    text: string,
};
