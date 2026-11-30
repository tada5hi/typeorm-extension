import type { DatabaseType } from 'typeorm/driver/types/DatabaseType';
import type { LoggerOptions } from 'typeorm/logger/LoggerOptions';
import type { DataSourceCacheOption } from '../data-source';
import type { EnvironmentName } from './constants';

// Public interface name supports downstream declaration merging.
// eslint-disable-next-line @typescript-eslint/naming-convention
export interface Environment {
    env: `${EnvironmentName}`,

    // Seeder
    seeds: string[],
    factories: string[],

    // DataSource
    type?: DatabaseType,
    url?: string,
    host?: string,
    port?: number,
    username?: string,
    password?: string,
    database?: string,
    sid?: string, // string ??
    schema?: string, // string ??
    /**
     * dropSchema
     */
    schemaDrop?: boolean,
    extra?: any,
    synchronize?: boolean,
    migrations: string[],
    migrationsRun?: boolean,
    migrationsTableName?: string,
    entities: string[],
    entityPrefix?: string,
    metadataTableName?: string,
    subscribers: string[],
    /**
     * Undefined when DB_LOGGING (TYPEORM_LOGGING) is unset, or when it
     * holds a list with an unknown log level.
     */
    logging?: LoggerOptions,
    logger?: string,
    maxQueryExecutionTime?: number,
    debug?: string,
    cache?: DataSourceCacheOption,
    /**
     * Pin the database session and the driver to this timezone
     * (only `UTC` is supported), see `pinTimezone`.
     */
    pinTimezone?: string,
    uuidExtension?: string
}
