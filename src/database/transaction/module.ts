import type { DataSource, DataSourceOptions, EntityManager } from 'typeorm';
import { InstanceChecker } from 'typeorm';
import { DriverError } from '../../errors';
import { readDatabaseErrorCode } from '../error';
import type { StatementWatch, TransactionContext, TransactionOptions } from './types';
import {
    DRIVERS_ABORTING,
    TRANSACTION_ABORTED,
    findStatementWatch,
    watchStatements,
} from './watch';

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
 * Run the callback where the helper has no transaction of its own to end:
 * an abort can only make the call reject.
 */
async function runUnopened<O>(
    manager: EntityManager,
    fn: (manager: EntityManager, context: TransactionContext) => Promise<O>,
) : Promise<O> {
    let aborted = false;
    let failure : unknown;

    const output = await fn(manager, {
        abort: (error) => {
            if (aborted) {
                return;
            }

            aborted = true;
            failure = error;
        },
    });

    if (aborted) {
        throw DriverError.transactionAbortedUnopened(failure);
    }

    return output;
}

/**
 * Open a transaction (a savepoint, if one is already open on the manager)
 * and refuse to commit it after a failure aborted or ended it.
 */
export async function openTransaction<O>(
    manager: EntityManager,
    fn: (manager: EntityManager, context: TransactionContext) => Promise<O>,
    options: Pick<TransactionOptions, 'abortOnFailure' | 'serialized'> = {},
) : Promise<O> {
    // a savepoint in a transaction which ends on any failure does so too
    const abortOnFailure = !!options.abortOnFailure ||
        !!findStatementWatch(manager.queryRunner)?.abortOnFailure;
    const serialized = !!options.serialized;

    const probe = DRIVERS_ABORTING.includes(manager.dataSource.options.type) &&
        !manager.queryRunner?.isTransactionActive;

    let watch : StatementWatch | undefined;
    let failure : unknown;
    let finished = false;

    try {
        return await manager.transaction(async (transaction) => {
            const current = watchStatements(transaction, { abortOnFailure, serialized });

            watch = current;

            let output : O;

            try {
                output = await fn(transaction, { abort: current.abort });
            } finally {
                current.finished = true;
            }

            finished = true;
            // rolling back this call's own savepoint clears it
            failure = current.failure;

            if (current.ended || current.aborted) {
                throw DriverError.transactionAborted(current.failure);
            }

            // A savepoint needs no probe: its release fails when aborted. With
            // abortOnFailure every failure has been seen, but that of a
            // stream which is still open.
            if (probe && (!abortOnFailure || current.streamed)) {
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
 * With `abortOnFailure` any failed statement ends the transaction, on every
 * driver: further statements are refused before they are sent, and the call
 * rejects. The callback can end it the same way for a failure no statement
 * raised, through the `abort` of its second argument.
 *
 * A transaction open on the entity manager is joined: the callback runs in
 * it, and only the call which opened it commits, checks or rolls back. Pass
 * `join: false` to nest a savepoint, which confines a failure.
 *
 * @throws DriverError if a failure aborted the transaction (it is the
 * `cause`), and on a driver whose connections can not isolate a transaction
 * (the sqlite family, mongodb), unless `strict` is false: no transaction is
 * opened then, and `join` has no effect. `serialized` opens one on the
 * sqlite family.
 * @throws DriverError for `join: false` in an open transaction on sap and
 * spanner, which have no savepoints in typeorm.
 */
export async function runInTransaction<O>(
    source: DataSource | EntityManager,
    fn: (manager: EntityManager, context: TransactionContext) => Promise<O>,
    options: TransactionOptions = {},
) : Promise<O> {
    const manager = InstanceChecker.isDataSource(source) ? source.manager : source;
    const { type } = manager.dataSource.options;

    const enclosing = findStatementWatch(manager.queryRunner);
    const serialized = !!options.serialized || !!enclosing?.serialized;

    // mongodb has nothing to open, whatever the caller promises
    if (!isTransactionIsolated(type) && (!serialized || type === 'mongodb')) {
        if (options.strict !== false) {
            throw DriverError.transactionNotSupported(type);
        }

        return runUnopened(manager, fn);
    }

    if (manager.queryRunner?.isTransactionActive) {
        if (options.join !== false) {
            // the transaction is not the helper's: only this call can reject
            return enclosing ? fn(manager, { abort: enclosing.abort }) : runUnopened(manager, fn);
        }

        if (DRIVERS_WITHOUT_SAVEPOINT.includes(type)) {
            throw DriverError.savepointNotSupported(type);
        }
    }

    return openTransaction(manager, fn, { abortOnFailure: options.abortOnFailure, serialized });
}
