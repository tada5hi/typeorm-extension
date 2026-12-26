import { useDatabaseConnectionOnce } from '../connection';
import type {
    DatabaseCreateOperation,
    DatabaseDropOperation,
    IDatabaseConnectionFactory,
    IDatabaseDialect,
} from '../types';
import { hasResultRows } from '../utils';
import {
    buildPostgresCreateDatabaseQuery,
    buildPostgresCreateSchemaQuery,
    buildPostgresDatabaseExistsQuery,
    buildPostgresDropDatabaseQuery,
} from './statements';

export class PostgresDialect implements IDatabaseDialect {
    constructor(protected connectionFactory: IDatabaseConnectionFactory) {
        this.connectionFactory = connectionFactory;
    }

    async create(operation: DatabaseCreateOperation): Promise<unknown> {
        const { params } = operation;

        const connection = this.connectionFactory.create(operation.initialDatabase);

        let exists = false;
        let result: unknown;

        await useDatabaseConnectionOnce(connection, async () => {
            if (operation.ifNotExist) {
                const existsResult = await connection.execute(
                    buildPostgresDatabaseExistsQuery(params.database as string),
                );

                exists = hasResultRows(existsResult);
            }

            if (!exists) {
                result = await connection.execute(buildPostgresCreateDatabaseQuery(params));
            }
        });

        if (exists) {
            return undefined;
        }

        /**
         * CREATE DATABASE cannot run in a transaction, and the schema lives
         * inside the new database — hence a second connection, targeted at it.
         */
        if (typeof params.schema === 'string' && params.schema !== 'public') {
            const schemaConnection = this.connectionFactory.create(params.database);

            const query = buildPostgresCreateSchemaQuery(params.schema);

            await useDatabaseConnectionOnce(schemaConnection, () => schemaConnection.execute(query));
        }

        return result;
    }

    async drop(operation: DatabaseDropOperation): Promise<unknown> {
        const connection = this.connectionFactory.create(operation.initialDatabase);

        return useDatabaseConnectionOnce(connection, () => connection.execute(
            buildPostgresDropDatabaseQuery(operation.params.database as string, operation.ifExist),
        ));
    }
}
