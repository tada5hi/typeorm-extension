import fs from 'node:fs';
import type { DataSourceOptions, QueryRunner } from 'typeorm';
import { DataSource } from 'typeorm';
import { useDataSourceOptions } from '../../../data-source';
import { useRuntimeRegistry } from '../../../runtime';
import { hasStringProperty } from '../../../utils';
import { resolveSQLiteDatabasePath } from '../../core/sqlite/path';
import { isDatabaseNotFoundError } from '../../error/module';
import type { DatabaseExistenceContext } from './types';

type DatabaseInspection<T> = { exists: false } | { exists: true, value: T };

/**
 * A data source for the inspection alone. typeorm's initialize() would
 * otherwise synchronize, run migrations, drop the schema or
 * (postgres) install extensions.
 */
function createInspectionDataSource(options: DataSourceOptions) : DataSource {
    return new DataSource({
        ...options,
        synchronize: false,
        migrationsRun: false,
        dropSchema: false,
        // a postgres / cockroachdb option, which the options union does not carry for every driver.
        installExtensions: false,
    } as DataSourceOptions);
}

async function resolveInspectionDataSource(
    context: DatabaseExistenceContext,
) : Promise<{ dataSource: DataSource, cleanup: boolean }> {
    let candidate = context.dataSource;

    if (
        typeof candidate === 'undefined' &&
        typeof context.options === 'undefined'
    ) {
        // read the registry without initializing: useDataSource() would.
        candidate = useRuntimeRegistry().dataSources.get(context.alias || 'default');
    }

    if (candidate) {
        if (candidate.isInitialized) {
            return { dataSource: candidate, cleanup: false };
        }

        // the candidate is never touched, the inspection runs on a copy.
        return { dataSource: createInspectionDataSource(candidate.options), cleanup: true };
    }

    const options = context.options ?? await useDataSourceOptions(context.alias);

    return {
        dataSource: createInspectionDataSource(options),
        cleanup: context.dataSourceCleanup ?? true,
    };
}

/**
 * The migrations table, qualified like typeorm qualifies it.
 */
export function buildMigrationsTablePath(dataSource: DataSource) : string {
    let schema : string | undefined;

    if (hasStringProperty(dataSource.driver.options, 'schema')) {
        schema = dataSource.driver.options.schema;
    }

    return dataSource.driver.buildTableName(
        dataSource.options.migrationsTableName || 'migrations',
        schema,
        dataSource.driver.database,
    );
}

/**
 * Whether opening the data source would create its database:
 * better-sqlite3 creates a missing database file.
 */
function wouldCreateDatabase(dataSource: DataSource) : boolean {
    const { type, database } = dataSource.options;

    // '' is a temporary and ':memory:' an in-memory database, neither has a file.
    if (
        type !== 'better-sqlite3' ||
        typeof database !== 'string' ||
        database === '' ||
        database === ':memory:'
    ) {
        return false;
    }

    return !fs.existsSync(resolveSQLiteDatabasePath(database, process.cwd()));
}

type DatabaseInspectionOptions = {
    /**
     * Report a database which opening would create
     * (a missing better-sqlite3 file) as missing, without opening it.
     */
    readOnly?: boolean
};

/**
 * Connect to the database of the context and run fn against it.
 * A database which can not be connected to, or which the first query
 * reports as missing (cockroachdb connects to a missing database),
 * does not exist. Any other error of fn propagates.
 */
export async function inspectDatabase<T>(
    context: DatabaseExistenceContext,
    fn: (dataSource: DataSource, queryRunner: QueryRunner) => Promise<T>,
    options: DatabaseInspectionOptions = {},
) : Promise<DatabaseInspection<T>> {
    const { dataSource, cleanup } = await resolveInspectionDataSource(context);

    try {
        if (!dataSource.isInitialized) {
            if (options.readOnly && wouldCreateDatabase(dataSource)) {
                return { exists: false };
            }

            await dataSource.initialize();
        }
    } catch {
        return { exists: false };
    }

    const queryRunner = dataSource.createQueryRunner();

    try {
        return { exists: true, value: await fn(dataSource, queryRunner) };
    } catch (e) {
        if (isDatabaseNotFoundError(e)) {
            return { exists: false };
        }

        throw e;
    } finally {
        try {
            await queryRunner.release();
        } finally {
            if (cleanup) {
                await dataSource.destroy();
            }
        }
    }
}
