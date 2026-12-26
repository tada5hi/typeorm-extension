import { describe, expect, it } from 'vitest';
import type { IDatabaseConnectionFactory, IDatabaseDialect } from '../../../../src/database/core';
import {
    CockroachDBDialect,
    MongoDBDialect,
    MsSQLDialect,
    MySQLDialect,
    OracleDialect,
    PostgresDialect,
} from '../../../../src/database/core';
import { MemoryDatabaseConnectionFactory } from '../../../data/database';

type DialectClass = new (connectionFactory: IDatabaseConnectionFactory) => IDatabaseDialect;

const DIALECTS : Record<string, DialectClass> = {
    cockroachdb: CockroachDBDialect,
    mongodb: MongoDBDialect,
    mssql: MsSQLDialect,
    mysql: MySQLDialect,
    oracle: OracleDialect,
    postgres: PostgresDialect,
};

function run(dialect: IDatabaseDialect, method: 'create' | 'drop') {
    return method === 'create' ?
        dialect.create({ params: { database: 'app' }, ifNotExist: false }) :
        dialect.drop({ params: { database: 'app' }, ifExist: true });
}

// mongodb creates without a statement, oracle does not drop at all
const EXECUTING = Object.keys(DIALECTS).flatMap((name) => (['create', 'drop'] as const)
    .filter((method) => !(name === 'mongodb' && method === 'create') && !(name === 'oracle' && method === 'drop'))
    .map((method) => [name, method] as const));

describe('src/database/core (close)', () => {
    it.each(EXECUTING)('should not let a failing close hide why %s could not %s', async (name, method) => {
        const connectionFactory = new MemoryDatabaseConnectionFactory(() => {
            throw new Error('boom');
        });

        connectionFactory.closeError = new Error('closed state');

        await expect(run(new DIALECTS[name](connectionFactory), method)).rejects.toThrow('boom');
        expect(connectionFactory.openConnections.size).toEqual(0);
    });

    it('should not let a close which throws synchronously hide it either', async () => {
        const dialect = new MySQLDialect({
            create: () => ({
                open: async () => undefined,
                execute: async () => {
                    throw new Error('boom');
                },
                close: () => {
                    throw new Error('closed state');
                },
            }),
        });

        await expect(run(dialect, 'create')).rejects.toThrow('boom');
    });

    it.each(EXECUTING)('should report a failing close when %s could %s', async (name, method) => {
        const connectionFactory = new MemoryDatabaseConnectionFactory();

        connectionFactory.closeError = new Error('close failed');

        await expect(run(new DIALECTS[name](connectionFactory), method)).rejects.toThrow('close failed');
    });
});
