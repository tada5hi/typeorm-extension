import type { SchemaSnapshotTable } from '../types';

/**
 * A catalogue statement with its bound parameters.
 */
export type SnapshotCatalogueStatement = {
    sql: string,
    parameters: unknown[],
};

export type SnapshotCatalogueColumn = {
    /**
     * The expression of a generated column, as the server prints it.
     */
    expression: string | null,
    generatedType: string | null,
    /**
     * `ALWAYS`, `BY DEFAULT` or `BY DEFAULT ON NULL` (oracle); undefined where the driver
     * reader does not read it (mysql, mariadb, mssql, better-sqlite3).
     */
    identity?: string | null,
    /**
     * Oracle `DEFAULT ON NULL` of a column without identity.
     */
    defaultOnNull: boolean,
    /**
     * Column options typeorm does not model: `INVISIBLE` (mysql, mariadb, oracle),
     * `NOT VISIBLE` (cockroachdb), `SPARSE` or `COLUMN_SET` (mssql).
     */
    options: string | null,
    /**
     * The labels of an enum (or mysql set) column in declaration order, null for another
     * column; undefined where the reader does not read them (mssql, oracle, better-sqlite3).
     */
    enum?: string[] | null,
    /**
     * The cockroachdb `ON UPDATE` expression; undefined elsewhere.
     */
    onUpdate?: string | null,
    /**
     * A column the server adds on its own (cockroachdb implicit key, hash shard column) or an
     * unused oracle column: not part of the schema, typeorm may or may not read it.
     */
    system?: boolean,
};

export type SnapshotCatalogueComments = {
    comment: string | null,
    columns: Map<string, string>,
};

export type SnapshotCatalogueKey = {
    name: string,
    columns: string[],
    deferrable: string | null,
};

export type SnapshotCatalogueKeys = {
    primary?: SnapshotCatalogueKey,
    uniques: Map<string, SnapshotCatalogueKey>,
    /**
     * The catalogue definition of each constraint by name (postgres, cockroachdb).
     */
    definitions: Map<string, string>,
};

export type SnapshotConstraintPart = 'primaryKey' | 'uniques' | 'checks' | 'foreignKeys';

export type SnapshotCatalogueConstraints = Pick<SchemaSnapshotTable, SnapshotConstraintPart>;

/**
 * One token of a catalogue expression: a string literal, a quoted identifier (`"a"`, mssql
 * `[a]`, mysql `` `a` ``), a word, or any other single character.
 */
export type SnapshotToken = {
    kind: 'literal' | 'identifier' | 'word' | 'other',
    text: string,
};
