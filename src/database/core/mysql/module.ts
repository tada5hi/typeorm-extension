import { useDatabaseConnectionOnce } from '../connection';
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

        return useDatabaseConnectionOnce(connection, () => connection.execute(
            buildMySQLCreateDatabaseQuery(operation.params, operation.ifNotExist),
        ));
    }

    async drop(operation: DatabaseDropOperation): Promise<unknown> {
        const connection = this.connectionFactory.create(operation.initialDatabase);

        return useDatabaseConnectionOnce(connection, async () => {
            await connection.execute(MYSQL_FOREIGN_KEY_CHECKS_OFF);

            let output : unknown;

            try {
                output = await connection.execute(
                    buildMySQLDropDatabaseQuery(operation.params.database as string, operation.ifExist),
                );
            } catch (e) {
                // must not hide why the drop failed
                await connection.execute(MYSQL_FOREIGN_KEY_CHECKS_ON).catch(() => undefined);

                throw e;
            }

            // a supplied connection stays open, so its caller has to know if this fails
            await connection.execute(MYSQL_FOREIGN_KEY_CHECKS_ON);

            return output;
        });
    }
}
