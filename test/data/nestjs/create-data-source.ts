// #region example
import { DataSource } from 'typeorm';
import type { DataSourceOptions } from 'typeorm';
import { withDatabaseLock } from 'typeorm-extension';

export async function createDataSource(options?: DataSourceOptions): Promise<DataSource> {
    if (!options) {
        throw new Error('The database options are missing.');
    }

    // initialize() must not touch the schema: that happens under the lock
    const dataSource = new DataSource({
        ...options,
        migrationsRun: false,
        synchronize: false,
        dropSchema: false,
    });

    await dataSource.initialize();

    try {
        await withDatabaseLock(dataSource, 'migrations', () => dataSource.runMigrations());
    } catch (e) {
        // Nest tries again with a new data source
        await dataSource.destroy();

        throw e;
    }

    return dataSource;
}
// #endregion example
