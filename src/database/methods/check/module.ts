import { isMigrationPlanEmpty, planDatabaseMigrations } from '../../schema/migration';
import { buildMigrationsTablePath, inspectDatabase } from './inspect';
import type { DatabaseCheckContext, DatabaseCheckResult, DatabaseExistenceContext } from './types';

/**
 * Check whether the database exists. It reads nothing of its schema
 * or migrations, creates nothing (a missing better-sqlite3 file stays
 * missing), and never throws for the state of the database: one which
 * is missing, can not be connected to or does not answer the probe
 * is reported as false. Resolving the data source (alias, discovery)
 * can still throw.
 *
 * @param context
 */
export async function hasDatabase(context: DatabaseExistenceContext = {}) : Promise<boolean> {
    const inspection = await inspectDatabase(context, async (dataSource, queryRunner) => {
        // mongodb creates a database lazily, a connection is all there is to check.
        if (dataSource.options.type === 'mongodb') {
            return true;
        }

        // An initialized data source skips initialize(), so the probe is the connection check.
        // cockroachdb connects to a missing database and fails on the first query.
        try {
            await queryRunner.hasTable(buildMigrationsTablePath(dataSource));

            return true;
        } catch {
            return false;
        }
    }, { readOnly: true });

    return inspection.exists && inspection.value;
}

/**
 * Check database setup progress.
 *
 * @throws MigrationPlanError when the migration runner would refuse the database state.
 * Use hasDatabase() to only check whether the database exists.
 *
 * @param context
 */
export async function checkDatabase(context: DatabaseCheckContext = {}) : Promise<DatabaseCheckResult> {
    const inspection = await inspectDatabase(context, async (dataSource, queryRunner) => {
        const result : DatabaseCheckResult = {
            exists: true,
            schema: false,
            migrationsPending: [],
        };

        if (
            dataSource.migrations &&
            dataSource.migrations.length > 0
        ) {
            // the runner's plan: a baseline to adopt is not pending, a refused state throws.
            const plan = await planDatabaseMigrations(dataSource, {
                queryRunner,
                ignoreTables: context.ignoreTables,
            });

            result.migrationsPending = [...plan.legacy, ...plan.pending];

            // false while the baseline marker is still to be recorded.
            result.schema = isMigrationPlanEmpty(plan);

            return result;
        }

        if (dataSource.options.type === 'mongodb') {
            // mongodb has no tables to probe, collections appear on first write.
            result.schema = true;

            return result;
        }

        const migrationsTableExists = await queryRunner.hasTable(buildMigrationsTablePath(dataSource));

        if (migrationsTableExists) {
            result.schema = dataSource.entityMetadatas.length === 0;

            return result;
        }

        const tableNames = dataSource.entityMetadatas.map(
            (entityMetadata) => entityMetadata.tablePath,
        );
        const tables = await queryRunner.getTables(tableNames);

        if (tables.length === dataSource.entityMetadatas.length) {
            const { upQueries } = await dataSource.driver.createSchemaBuilder()
                .log();

            result.schema = upQueries.length === 0;
        }

        return result;
    });

    if (!inspection.exists) {
        return {
            exists: false,
            schema: false,
            migrationsPending: [],
        };
    }

    return inspection.value;
}
