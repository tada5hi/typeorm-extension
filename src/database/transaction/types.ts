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
     * The callback is done, what follows is the commit or rollback.
     */
    finished: boolean,
    stop: () => void,
};
