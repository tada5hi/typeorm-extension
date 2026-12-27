import { AsyncLocalStorage } from 'node:async_hooks';
import type { DataSourceOptions, EntityManager, QueryRunner } from 'typeorm';
import { DriverError } from '../../errors';
import { readDatabaseErrorCode } from '../error';
import type { SavepointStatement, StatementWatch } from './types';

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
 * What a statement does to a savepoint, as typeorm spells it: mssql saves
 * and rolls back a `TRANSACTION`, and has no release.
 */
const SAVEPOINT = /^(SAVEPOINT|SAVE TRANSACTION|RELEASE SAVEPOINT|ROLLBACK TO SAVEPOINT|ROLLBACK TRANSACTION) (\S+)$/;

export function readSavepointStatement(sql: string) : SavepointStatement | undefined {
    const match = SAVEPOINT.exec(sql);

    if (!match) {
        return undefined;
    }

    let action : SavepointStatement['action'] = 'rollback';

    if (match[1].startsWith('SAVE')) {
        action = 'create';
    } else if (match[1].startsWith('RELEASE')) {
        action = 'release';
    }

    return { action, name: match[2] };
}

/**
 * The watches open on a query runner, the innermost last. They are kept on
 * the query runner itself, so they go with it. Not in its `data`: typeorm
 * replaces that object for the time of a save() with a `data` option.
 */
function readStatementWatches(queryRunner: QueryRunner) : StatementWatch[] {
    const key = Symbol.for('typeorm-extension:statement-watches');
    const holder = queryRunner as QueryRunner & { [key: symbol]: StatementWatch[] | undefined };

    if (!holder[key]) {
        Object.defineProperty(holder, key, { value: [], enumerable: false });
    }

    return holder[key] as StatementWatch[];
}

/**
 * The watch of the innermost transaction the helper has open on the query
 * runner, which a joined call aborts.
 */
export function findStatementWatch(queryRunner: QueryRunner | undefined) : StatementWatch | undefined {
    return queryRunner ? readStatementWatches(queryRunner).at(-1) : undefined;
}

/**
 * Watch the statements of an open transaction until stop(). Once the
 * transaction is over, every further statement is refused before it is sent:
 * after the server ended it, after abort(), and with `abortOnFailure` after
 * any failed statement. A rollback is still sent, and one to a savepoint
 * leaves the transaction usable again, if the failure happened inside of it.
 *
 * Where the server goes on in autocommit mode, and with `abortOnFailure`, a
 * statement is only sent when the one before is answered: a failure could
 * not hold back one which is already on its way. The connection runs them
 * one by one anyway.
 *
 * typeorm sends all but streams through `queryRunner.query`, and has no hook
 * which could refuse one, so the method is replaced for that time (and
 * `stream` with `abortOnFailure`). On a driver on which a failure leaves the
 * transaction usable, or which refuses to go on by itself (mssql), that
 * only happens with `abortOnFailure`, or once abort() is called.
 *
 * typeorm's mongodb manager has no query runner: nothing is replaced there.
 */
export function watchStatements(
    manager: EntityManager,
    options: { abortOnFailure?: boolean, serialized?: boolean } = {},
) : StatementWatch {
    const { queryRunner } = manager;
    const { type } = manager.dataSource.options;
    const codes = CODES_ENDING[type] ?? [];
    const abortOnFailure = !!options.abortOnFailure;
    const queued = abortOnFailure || codes.length > 0;

    let stopped = false;

    // The savepoints opened since, and how many of them were open when the
    // failure happened: rolling back an older one does not undo it.
    let savepoints : string[] = [];
    let failedIn = 0;
    // An abort() is about the transaction of its call, whatever is nested in
    // it: no savepoint undoes it. Not all of them are seen here either,
    // while the query is not replaced.
    let own = false;

    const fail = (error: unknown) => {
        // the first failure wins
        if (!watch.aborted && !watch.ended) {
            watch.failure ??= error;
            failedIn = savepoints.length;
        }

        watch.aborted = true;
    };

    const abort = (error: unknown) => {
        fail(error);
        own = true;
    };

    const watch : StatementWatch = {
        ended: false,
        aborted: false,
        finished: false,
        streamed: false,
        abortOnFailure,
        serialized: !!options.serialized,
        abort,
        stop: () => {
            stopped = true;
        },
    };

    if (!queryRunner) {
        return watch;
    }

    const { query, stream } = queryRunner;
    const send = query as (sql: string, ...args: any[]) => Promise<any>;

    const track = (sql: string) => {
        const statement = readSavepointStatement(sql);

        if (!statement) {
            return;
        }

        // not found: the savepoint this watch was created in
        const index = savepoints.lastIndexOf(statement.name);

        // mssql never releases, so a name can come back
        savepoints = index === -1 ? savepoints : savepoints.slice(0, index);

        if (statement.action === 'create') {
            savepoints.push(statement.name);

            return;
        }

        if (!(statement.action === 'rollback')) {
            return;
        }

        if (index === -1) {
            savepoints = [];
        }

        // the savepoint confined the failure
        if (own || failedIn <= index) {
            return;
        }

        watch.failure = undefined;
        watch.aborted = false;
    };

    // Set while a statement runs. One sent from within it (by a subscriber
    // typeorm awaits) must not wait for it.
    const running = new AsyncLocalStorage<boolean>();
    let last : Promise<unknown> = Promise.resolve();

    const execute = async (sql: string, ...args: any[]) : Promise<any> => {
        // The end of the transaction itself. What follows is no part of it.
        if (sql === 'ROLLBACK' && watch.finished) {
            watch.stop();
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

        if (watch.aborted && !sql.startsWith('ROLLBACK')) {
            throw DriverError.transactionAborted(watch.failure);
        }

        // typeorm answers a savepoint it could not create with a rollback of
        // the whole transaction.
        if (sql === 'ROLLBACK') {
            watch.ended = true;
        }

        try {
            const output = await send.call(queryRunner, sql, ...args);

            track(sql);

            return output;
        } catch (e) {
            const code = readDatabaseErrorCode(e);

            if (code && codes.includes(code)) {
                watch.ended = true;
                watch.failure = e;
            } else if (abortOnFailure) {
                fail(e);
            } else if (code && code !== TRANSACTION_ABORTED) {
                // The first one aborted the transaction. A later one can still
                // have its own code, e.g. a syntax error.
                watch.failure ??= e;
                failedIn = savepoints.length;
            }

            throw e;
        }
    };

    const watched = (sql: string, ...args: any[]) : Promise<any> => {
        // still in place if a nested call which overlaps stopped later
        if (stopped) {
            return send.call(queryRunner, sql, ...args);
        }

        if (!queued || running.getStore()) {
            return execute(sql, ...args);
        }

        const output = last.then(() => running.run(true, () => execute(sql, ...args)));

        last = output.catch(() => undefined);

        return output;
    };

    // A stream reports its failure as an event, after it has been handed out.
    const streamed : QueryRunner['stream'] = async (...args) => {
        if (stopped) {
            return stream.apply(queryRunner, args);
        }

        if (watch.ended || watch.aborted) {
            throw DriverError.transactionAborted(watch.failure);
        }

        watch.streamed = true;

        if (!abortOnFailure) {
            return stream.apply(queryRunner, args);
        }

        try {
            const output = await stream.apply(queryRunner, args);

            output.once('error', (e) => {
                if (!stopped) {
                    fail(e);
                }

                // as if this listener was not there
                if (output.listenerCount('error') === 0) {
                    throw e;
                }
            });

            return output;
        } catch (e) {
            fail(e);

            throw e;
        }
    };

    const install = (streams: boolean) => {
        if (stopped) {
            return;
        }

        if (queryRunner.query !== watched) {
            queryRunner.query = watched;
        }

        if (streams && queryRunner.stream !== streamed) {
            queryRunner.stream = streamed;
        }
    };

    watch.abort = (error) => {
        install(true);
        abort(error);
    };

    watch.stop = () => {
        stopped = true;

        if (queryRunner.query === watched) {
            queryRunner.query = query;
        }

        if (queryRunner.stream === streamed) {
            queryRunner.stream = stream;
        }

        const watches = readStatementWatches(queryRunner);
        const index = watches.indexOf(watch);

        if (index !== -1) {
            watches.splice(index, 1);
        }
    };

    readStatementWatches(queryRunner).push(watch);

    if (queued || DRIVERS_ABORTING.includes(type)) {
        install(abortOnFailure);
    }

    return watch;
}
