import type { DataSourceOptions, EntityManager } from 'typeorm';
import { DriverError } from '../../errors';
import { readDatabaseErrorCode } from '../error';
import type { StatementWatch } from './types';

/**
 * in_failed_sql_transaction (postgres family): the transaction is aborted by
 * an earlier failure.
 */
export const TRANSACTION_ABORTED = '25P02';

/**
 * Drivers on which a failed statement aborts the transaction. postgres then
 * answers a COMMIT with a rollback instead of an error.
 */
export const DRIVERS_ABORTING : DataSourceOptions['type'][] = ['postgres', 'aurora-postgres', 'cockroachdb'];

/**
 * Errors after which the server has rolled back the whole transaction and
 * goes on in autocommit mode, so the next write would be stored on its own.
 */
const CODES_ENDING : Partial<Record<DataSourceOptions['type'], string[]>> = {
    mysql: ['ER_LOCK_DEADLOCK'],
    // ER_CHECKREAD: a row changed since the snapshot (innodb_snapshot_isolation)
    mariadb: ['ER_LOCK_DEADLOCK', 'ER_CHECKREAD'],
};

/**
 * Watch the statements of an open transaction until stop(). Once the
 * transaction is over, every further statement is refused before it is sent.
 *
 * typeorm sends all but streams through `queryRunner.query`, and has no hook
 * which could refuse one, so the method is replaced for that time. Undefined
 * for a driver on which a failure leaves the transaction usable, or which
 * refuses to go on by itself (mssql).
 */
export function watchStatements(manager: EntityManager) : StatementWatch | undefined {
    const { queryRunner } = manager;
    const { type } = manager.dataSource.options;
    const codes = CODES_ENDING[type] ?? [];

    if (!queryRunner || (codes.length === 0 && !DRIVERS_ABORTING.includes(type))) {
        return undefined;
    }

    const { query } = queryRunner;

    const watch : StatementWatch = {
        ended: false,
        stop: () => {
            queryRunner.query = query;
        },
    };

    queryRunner.query = async (sql: string, ...args: any[]) : Promise<any> => {
        if (watch.ended) {
            // Nothing is left to roll back, but typeorm has to count its
            // savepoints down.
            if (sql.startsWith('ROLLBACK')) {
                return undefined;
            }

            throw DriverError.transactionAborted(watch.failure);
        }

        let output : unknown;

        try {
            output = await (query as (...input: any[]) => Promise<any>).call(queryRunner, sql, ...args);
        } catch (e) {
            const code = readDatabaseErrorCode(e);

            // the consequence of an earlier failure, which is the one to keep
            if (code !== TRANSACTION_ABORTED) {
                watch.failure = e;
            }

            if (code && codes.includes(code)) {
                watch.ended = true;
            }

            throw e;
        }

        // typeorm answers a savepoint it could not create with a rollback of
        // the whole transaction.
        if (sql === 'ROLLBACK') {
            watch.ended = true;
        }

        return output;
    };

    return watch;
}
