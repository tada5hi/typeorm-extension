import type { DataSource, DataSourceOptions, EntityManager } from 'typeorm';
import { InstanceChecker } from 'typeorm';
import { DriverError } from '../../errors';
import { readDatabaseErrorCode } from '../error';
import type { StatementWatch, TransactionOptions } from './types';
import { DRIVERS_ABORTING, TRANSACTION_ABORTED, watchStatements } from './watch';

/**
 * Drivers which can not isolate a transaction: typeorm runs the sqlite family
 * on one shared connection, where a transaction nests as a savepoint in
 * whatever else is running, and its mongodb transactions are no-ops.
 */
const DRIVERS_NOT_ISOLATED : DataSourceOptions['type'][] = [
    'better-sqlite3',
    'capacitor',
    'cordova',
    'expo',
    'nativescript',
    'react-native',
    'sqljs',
    'mongodb',
];

/**
 * Drivers typeorm has no savepoints for. It would end the open transaction
 * instead: a refused nesting rolls it back on sap, and on spanner the nested
 * commit commits it.
 */
const DRIVERS_WITHOUT_SAVEPOINT : DataSourceOptions['type'][] = ['sap', 'spanner'];

export function isTransactionIsolated(type: DataSourceOptions['type']) : boolean {
    return !DRIVERS_NOT_ISOLATED.includes(type);
}

/**
 * Open a transaction (a savepoint, if one is already open on the manager)
 * and refuse to commit it after a failed statement aborted or ended it.
 */
export async function openTransaction<O>(
    manager: EntityManager,
    fn: (manager: EntityManager) => Promise<O>,
) : Promise<O> {
    const probe = DRIVERS_ABORTING.includes(manager.dataSource.options.type) &&
        !manager.queryRunner?.isTransactionActive;

    let watch : StatementWatch | undefined;
    let failure : unknown;
    let finished = false;

    try {
        return await manager.transaction(async (transaction) => {
            watch = watchStatements(transaction);

            let output : O;

            try {
                output = await fn(transaction);
            } finally {
                if (watch) {
                    watch.finished = true;
                }
            }

            finished = true;
            // rolling back this call's own savepoint clears it
            failure = watch?.failure;

            if (watch?.ended) {
                throw DriverError.transactionAborted(watch.failure);
            }

            // A savepoint needs no probe: its release fails when aborted.
            if (probe) {
                await transaction.query('SELECT 1');
            }

            return output;
        });
    } catch (e) {
        // An error of fn itself is the caller's, whatever its code is.
        if (finished && readDatabaseErrorCode(e) === TRANSACTION_ABORTED) {
            throw DriverError.transactionAborted(failure ?? e);
        }

        throw e;
    } finally {
        // not earlier: subscribers still run before the commit
        watch?.stop();
    }
}

/**
 * Run the callback in a transaction and resolve what it returns. A throw
 * rolls the transaction back.
 *
 * On postgres and cockroachdb a failed statement aborts the transaction, and
 * postgres answers the commit with a rollback nobody reports. The helper
 * rejects there, also when the callback caught the error. The same holds for
 * a deadlock on mysql and mariadb, which ends the transaction: further
 * statements of the callback are refused, as they would be stored outside of
 * it. Elsewhere a failed statement usually undoes only itself, and the other
 * writes are committed.
 *
 * A transaction open on the entity manager is joined: the callback runs in
 * it, and only the call which opened it commits, checks or rolls back. Pass
 * `join: false` to nest a savepoint, which confines a failure.
 *
 * @throws DriverError if a failed statement aborted the transaction (its
 * error is the `cause`), and on a driver whose connections can not
 * isolate a transaction (the sqlite family, mongodb), unless `strict` is false:
 * no transaction is opened then, and `join` has no effect.
 * @throws DriverError for `join: false` in an open transaction on sap and
 * spanner, which have no savepoints in typeorm.
 */
export async function runInTransaction<O>(
    source: DataSource | EntityManager,
    fn: (manager: EntityManager) => Promise<O>,
    options: TransactionOptions = {},
) : Promise<O> {
    const manager = InstanceChecker.isDataSource(source) ? source.manager : source;
    const { type } = manager.dataSource.options;

    if (!isTransactionIsolated(type)) {
        if (options.strict !== false) {
            throw DriverError.transactionNotSupported(type);
        }

        return fn(manager);
    }

    if (manager.queryRunner?.isTransactionActive) {
        if (options.join !== false) {
            return fn(manager);
        }

        if (DRIVERS_WITHOUT_SAVEPOINT.includes(type)) {
            throw DriverError.savepointNotSupported(type);
        }
    }

    return openTransaction(manager, fn);
}
