import { useDatabaseConnectionOnce } from '../connection';
import type {
    DatabaseCreateOperation,
    DatabaseDropOperation,
    IDatabaseConnectionFactory,
    IDatabaseDialect,
} from '../types';
import { buildOracleCreateDatabaseQuery } from './statements';

export class OracleDialect implements IDatabaseDialect {
    constructor(protected connectionFactory: IDatabaseConnectionFactory) {
        this.connectionFactory = connectionFactory;
    }

    async create(operation: DatabaseCreateOperation): Promise<unknown> {
        const connection = this.connectionFactory.create(operation.initialDatabase);

        return useDatabaseConnectionOnce(connection, () => connection.execute(
            buildOracleCreateDatabaseQuery(operation.params.database as string),
        ));
    }

    /**
     * Dropping a database is not supported for oracle
     * (preserved behaviour of the previous implementation).
     */
    async drop(_operation: DatabaseDropOperation): Promise<unknown> {
        return Promise.resolve();
    }
}
