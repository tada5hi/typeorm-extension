import { useDatabaseConnectionOnce } from '../connection';
import type {
    DatabaseCreateOperation,
    DatabaseDropOperation,
    IDatabaseConnectionFactory,
    IDatabaseDialect,
} from '../types';
import {
    buildCockroachDBCreateDatabaseQuery,
    buildCockroachDBDropDatabaseQuery,
} from './statements';

export class CockroachDBDialect implements IDatabaseDialect {
    constructor(protected connectionFactory: IDatabaseConnectionFactory) {
        this.connectionFactory = connectionFactory;
    }

    async create(operation: DatabaseCreateOperation): Promise<unknown> {
        const connection = this.connectionFactory.create(operation.initialDatabase);

        return useDatabaseConnectionOnce(connection, () => connection.execute(
            buildCockroachDBCreateDatabaseQuery(
                operation.params.database as string,
                operation.ifNotExist,
            ),
        ));
    }

    async drop(operation: DatabaseDropOperation): Promise<unknown> {
        const connection = this.connectionFactory.create(operation.initialDatabase);

        return useDatabaseConnectionOnce(connection, () => connection.execute(
            buildCockroachDBDropDatabaseQuery(
                operation.params.database as string,
                operation.ifExist,
            ),
        ));
    }
}
