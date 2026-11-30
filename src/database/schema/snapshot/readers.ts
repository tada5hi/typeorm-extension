import type { DataSourceOptions } from 'typeorm';
import { readCockroachSnapshot } from './cockroachdb/module';
import { readMysqlSnapshot } from './mysql/module';
import { readPostgresSnapshot } from './postgres/module';
import { readSqliteSnapshot } from './sqlite/module';
import type { SnapshotReader } from './types';

/**
 * The reader of each supported driver; a driver without one is refused before connecting.
 */
export const READERS: Partial<Record<DataSourceOptions['type'], SnapshotReader>> = {
    'better-sqlite3': readSqliteSnapshot,
    cockroachdb: readCockroachSnapshot,
    mariadb: readMysqlSnapshot,
    mysql: readMysqlSnapshot,
    postgres: readPostgresSnapshot,
};
