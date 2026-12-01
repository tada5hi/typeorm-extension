import type { DataSource } from 'typeorm';

/**
 * @experimental The schema snapshot API may change in a minor release.
 */
export type SchemaSnapshotObject = {
    kind: string,
    name: string,
    definition: string,
};

/**
 * Objects sorted by kind, name and definition.
 *
 * @experimental The schema snapshot API may change in a minor release.
 */
export type SchemaSnapshot = {
    objects: SchemaSnapshotObject[],
};

/**
 * @experimental The schema snapshot API may change in a minor release.
 */
export type SchemaSnapshotDifference = {
    kind: string,
    name: string,
    type: 'missing' | 'extra' | 'changed',
    expected?: string,
    actual?: string,
};

/**
 * @experimental The schema snapshot API may change in a minor release.
 */
export type SchemaSnapshotOptions = {
    /**
     * Tables left out with every object belonging to them. The migrations and the typeorm
     * metadata table are always left out.
     */
    ignoreTables?: string[],
    /**
     * Replaces the pg_dump executable, e.g. ['docker', 'run', '...', 'pg_dump'].
     * Used by postgres only.
     */
    command?: string[],
};

export type SnapshotReadContext = {
    dataSource: DataSource,
    schema: string | undefined,
    isExcluded: (table: string) => boolean,
    command?: string[],
};

export type SnapshotReader = (context: SnapshotReadContext) => Promise<SchemaSnapshotObject[]>;
