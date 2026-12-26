import { withCleanup, withDatabaseConnection } from '../connection';
import type {
    DatabaseCreateOperation,
    DatabaseDropOperation,
    IDatabaseConnectionFactory,
    IDatabaseDialect,
} from '../types';
import {
    MYSQL_FOREIGN_KEY_CHECKS_OFF,
    MYSQL_FOREIGN_KEY_CHECKS_ON,
    buildMySQLCreateDatabaseQuery,
    buildMySQLDropDatabaseQuery,
} from './statements';

/**
 * Serves mysql AND mariadb.
 */
export class MySQLDialect implements IDatabaseDialect {
    constructor(protected connectionFactory: IDatabaseConnectionFactory) {
        this.connectionFactory = connectionFactory;
    }

    async create(operation: DatabaseCreateOperation): Promise<unknown> {
        const connection = this.connectionFactory.create(operation.initialDatabase);

        return withDatabaseConnection(connection, () => connection.execute(
            buildMySQLCreateDatabaseQuery(operation.params, operation.ifNotExist),
        ));
    }

    async drop(operation: DatabaseDropOperation): Promise<unknown> {
        const connection = this.connectionFactory.create(operation.initialDatabase);

        return withDatabaseConnection(connection, async () => {
            await connection.execute(MYSQL_FOREIGN_KEY_CHECKS_OFF);

            return withCleanup(
                () => connection.execute(
                    buildMySQLDropDatabaseQuery(operation.params.database as string, operation.ifExist),
                ),
                () => connection.execute(MYSQL_FOREIGN_KEY_CHECKS_ON),
            );
        });
    }
}
