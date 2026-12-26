import { AsyncLocalStorage } from 'node:async_hooks';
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
 * Where the server goes on in autocommit mode, a statement is only sent when
 * the one before is answered: a deadlock could not hold back one which is
 * already on its way. The connection runs them one by one anyway.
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
    const send = query as (sql: string, ...args: any[]) => Promise<any>;

    // Set while a statement runs. One sent from within it (by a subscriber
    // typeorm awaits) must not wait for it.
    const running = new AsyncLocalStorage<boolean>();
    let last : Promise<unknown> = Promise.resolve();
    let stopped = false;

    const execute = async (sql: string, ...args: any[]) : Promise<any> => {
        // The end of the transaction itself. What follows is no part of it.
        if (sql === 'ROLLBACK' && watch.finished) {
            stop();
        }

        if (stopped) {
            return send.call(queryRunner, sql, ...args);
        }

        if (watch.ended) {
            // Nothing is left to roll back, but typeorm has to count its
            // savepoints down.
            if (sql.startsWith('ROLLBACK')) {
                return undefined;
            }

            throw DriverError.transactionAborted(watch.failure);
        }

        // typeorm answers a savepoint it could not create with a rollback of
        // the whole transaction.
        if (sql === 'ROLLBACK') {
            watch.ended = true;
        }

        try {
            const output = await send.call(queryRunner, sql, ...args);

            // the savepoint confined the failure
            if (sql.startsWith('ROLLBACK TO')) {
                watch.failure = undefined;
            }

            return output;
        } catch (e) {
            const code = readDatabaseErrorCode(e);

            if (code && codes.includes(code)) {
                watch.ended = true;
                watch.failure = e;
            } else if (code && code !== TRANSACTION_ABORTED) {
                // The first one aborted the transaction. A later one can still
                // have its own code, e.g. a syntax error.
                watch.failure ??= e;
            }

            throw e;
        }
    };

    const watched = (sql: string, ...args: any[]) : Promise<any> => {
        // still in place if a nested call which overlaps stopped later
        if (stopped) {
            return send.call(queryRunner, sql, ...args);
        }

        if (codes.length === 0 || running.getStore()) {
            return execute(sql, ...args);
        }

        const output = last.then(() => running.run(true, () => execute(sql, ...args)));

        last = output.catch(() => undefined);

        return output;
    };

    const stop = () => {
        stopped = true;

        if (queryRunner.query === watched) {
            queryRunner.query = query;
        }
    };

    const watch : StatementWatch = {
        ended: false,
        finished: false,
        stop,
    };

    queryRunner.query = watched;

    return watch;
}
