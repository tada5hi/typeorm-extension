import type { DataSource, DatabaseType } from 'typeorm';
import { DriverError } from '../../../errors';
import { readCockroachSnapshot } from './cockroachdb';
import { readMysqlSnapshot } from './mysql';
import { readPostgresSnapshot } from './postgres';
import { readSqliteSnapshot } from './sqlite';
import { compareText } from './text';
import type {
    SchemaSnapshot, 
    SchemaSnapshotObject, 
    SchemaSnapshotOptions, 
    SnapshotReader,
} from './types';

const READERS: Partial<Record<DatabaseType, SnapshotReader>> = {
    'better-sqlite3': readSqliteSnapshot,
    cockroachdb: readCockroachSnapshot,
    mariadb: readMysqlSnapshot,
    mysql: readMysqlSnapshot,
    postgres: readPostgresSnapshot,
};

/**
 * Read the schema of an initialized data source as a sorted list of objects (tables, indexes,
 * constraints, ...), each with a normalized definition. Compare two snapshots with
 * {@link compareSchemaSnapshots}. A kind of object the reader can not read throws a
 * `SchemaSnapshotError`; it is never skipped.
 *
 * @experimental The schema snapshot API may change in a minor release.
 *
 * @throws DriverError for a driver without a reader, before any query.
 */
export async function getSchemaSnapshot(
    dataSource: DataSource,
    options: SchemaSnapshotOptions = {},
): Promise<SchemaSnapshot> {
    const { type } = dataSource.options;
    const reader = READERS[type];

    if (!reader) {
        throw DriverError.notSupported(type);
    }

    const excluded = new Set([
        dataSource.options.migrationsTableName ?? 'migrations',
        (dataSource.options as { metadataTableName?: string }).metadataTableName ?? 'typeorm_metadata',
        ...(options.ignoreTables ?? []),
    ]);

    const objects: SchemaSnapshotObject[] = await reader({
        dataSource,
        schema: (dataSource.options as { schema?: string }).schema,
        isExcluded: (table) => excluded.has(table),
        command: options.command,
    });

    return {
        objects: objects.map((object) => ({ ...object, kind: object.kind.toLowerCase() })).sort((a, b) => compareText(a.kind, b.kind) ||
            compareText(a.name, b.name) ||
            compareText(a.definition, b.definition)),
    };
}
