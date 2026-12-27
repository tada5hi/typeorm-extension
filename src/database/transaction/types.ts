export type TransactionOptions = {
    /**
     * Join a transaction which is already open on the entity manager. Set to
     * false to nest a savepoint in it instead, so a failure inside does not
     * reach the outer transaction.
     *
     * default: true
     */
    join?: boolean,
    /**
     * Throw a DriverError on a driver whose connections can not isolate a
     * transaction (e.g. better-sqlite3). Set to false to run the callback
     * without opening a transaction there instead.
     *
     * default: true
     */
    strict?: boolean,
    /**
     * Any failed statement ends the transaction, on every driver: further
     * statements are refused before they are sent, and the call rejects with
     * a DriverError which has the first failure as `cause`, also if the
     * callback caught it. A savepoint (`join: false`) still confines a
     * failure. A joined call has no say in it. A nested call (`join: false`)
     * inherits it, and can switch it on for its savepoint.
     *
     * default: false
     */
    abortOnFailure?: boolean,
    /**
     * The caller runs one transaction at a time on this data source, so open
     * one on a driver with a single shared connection (the sqlite family)
     * too. Decided by the call which opens the transaction; calls inside
     * of it inherit it. No effect on mongodb, whose transactions are no-ops.
     *
     * default: false
     */
    serialized?: boolean,
};

export type TransactionContext = {
    /**
     * End the transaction for a failure no statement raised: further
     * statements are refused, and the call which opened the transaction
     * rejects with a DriverError which has `error` as `cause`. The first
     * failure wins. In a nested call (`join: false`) it ends the savepoint.
     */
    abort: (error: unknown) => void,
};

/**
 * Internal, not part of the barrel.
 */
export type StatementWatch = {
    /**
     * The first failure no savepoint confined.
     */
    failure?: unknown,
    /**
     * The transaction is over on the server.
     */
    ended: boolean,
    /**
     * The transaction is over for the helper (abort(), or a failed statement
     * with abortOnFailure), until a rollback to a savepoint.
     */
    aborted: boolean,
    /**
     * A stream was opened: its failure can arrive after the callback is done.
     */
    streamed: boolean,
    abortOnFailure: boolean,
    /**
     * Opened on a shared connection, on the caller's promise.
     */
    serialized: boolean,
    abort: (error: unknown) => void,
    /**
     * The callback is done, what follows is the commit or rollback.
     */
    finished: boolean,
    stop: () => void,
};

/**
 * Internal, not part of the barrel.
 */
export type SavepointStatement = {
    action: 'create' | 'release' | 'rollback',
    name: string,
};
