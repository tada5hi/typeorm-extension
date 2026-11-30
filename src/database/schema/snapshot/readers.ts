import type { DataSourceOptions } from 'typeorm';
import { readCockroachSnapshot } from './cockroachdb/module';
import { readMssqlSnapshot } from './mssql/module';
import { readMysqlSnapshot } from './mysql/module';
import { readOracleSnapshot } from './oracle/module';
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
    mssql: readMssqlSnapshot,
    mysql: readMysqlSnapshot,
    oracle: readOracleSnapshot,
    postgres: readPostgresSnapshot,
};
