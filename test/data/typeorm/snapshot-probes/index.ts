import type { IntegrationDriver } from '../integration';
import { COCKROACHDB_PROBES } from './cockroachdb';
import { MARIADB_PROBES } from './mariadb';
import { MSSQL_PROBES } from './mssql';
import { MYSQL_PROBES } from './mysql';
import { ORACLE_PROBES } from './oracle';
import { POSTGRES_PROBES } from './postgres';
import type { SnapshotProbe } from './types';

export type { SnapshotProbe } from './types';

export const SNAPSHOT_PROBES: Record<Exclude<IntegrationDriver, 'mongodb'>, SnapshotProbe[]> = {
    postgres: POSTGRES_PROBES,
    cockroachdb: COCKROACHDB_PROBES,
    mysql: MYSQL_PROBES,
    mariadb: MARIADB_PROBES,
    mssql: MSSQL_PROBES,
    oracle: ORACLE_PROBES,
};
