import { useDatabaseConnectionOnce } from '../connection';
import type {
    DatabaseCreateOperation,
    DatabaseDropOperation,
    IDatabaseConnectionFactory,
    IDatabaseDialect,
} from '../types';
import {
    buildMsSQLCreateDatabaseQuery,
    buildMsSQLDropDatabaseQuery,
} from './statements';

export class MsSQLDialect implements IDatabaseDialect {
    constructor(protected connectionFactory: IDatabaseConnectionFactory) {
        this.connectionFactory = connectionFactory;
    }

    async create(operation: DatabaseCreateOperation): Promise<unknown> {
        const connection = this.connectionFactory.create(operation.initialDatabase);

        return useDatabaseConnectionOnce(connection, () => connection.execute(
            buildMsSQLCreateDatabaseQuery(operation.params, operation.ifNotExist),
        ));
    }

    async drop(operation: DatabaseDropOperation): Promise<unknown> {
        const connection = this.connectionFactory.create(operation.initialDatabase);

        return useDatabaseConnectionOnce(connection, () => connection.execute(
            buildMsSQLDropDatabaseQuery(operation.params.database as string, operation.ifExist),
        ));
    }
}
