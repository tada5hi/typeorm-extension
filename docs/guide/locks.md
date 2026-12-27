# Locks

This page covers two locks: a named advisory lock that lets one process at a time run a piece of work, and a row
lock for a read-modify-write on a single entity. It also covers [`runInTransaction`](#transaction), for a transaction
that is not about one locked row.

## Database Lock

`withDatabaseLock` runs a callback while holding a named advisory lock, so only one session at a time runs it, across
processes. A typical case is running the migrations on startup across several replicas:

```typescript
import type { DataSource } from 'typeorm';
import { withDatabaseLock } from 'typeorm-extension';

declare const dataSource: DataSource;

await withDatabaseLock(dataSource, 'migrations', () => dataSource.runMigrations(), { timeout: 60_000 });
```

- Keep `migrationsRun` off in the data source options. `initialize()` would run the migrations before the lock is
  taken. Run them inside the callback instead.
- The lock belongs to a session. Given a data source, the helper creates a query runner for the call, hands it to the
  callback and releases it afterwards (also on a driver without a lock, if not `strict`). Queries run on that query
  runner belong to the locked session. Queries the callback runs through the data source (like `runMigrations()`)
  use another connection, so the pool then needs at least two. Do not release the query runner in the callback.
- To hold the lock on a session of your own, pass a `QueryRunner` instead. Keep it for the whole call and release it
  afterwards:

```typescript
import type { DataSource } from 'typeorm';
import { withDatabaseLock } from 'typeorm-extension';

declare const dataSource: DataSource;

const queryRunner = dataSource.createQueryRunner();
try {
    await withDatabaseLock(queryRunner, 'migrations', () => dataSource.runMigrations());
} finally {
    await queryRunner.release();
}
```

- By default the call waits until the lock is free. Pass `{ timeout }` in milliseconds to throw a
  `DatabaseLockError` instead; `0` tries once.
- The lock is released afterwards, also when the callback throws. The callback's error is then rethrown.
- Nested calls with the same name on the same query runner do not block each other.
- The lock is scoped to the database, so other databases on the same server use their own.

### Transactions

A lock outlives a rollback, so the call is refused with a `DatabaseLockError` on a query runner which is already in a
transaction. If the callback leaves a transaction open on that query runner, the helper rolls it back before the
release. A callback which returned normally then throws a `DatabaseLockError`, since committing after the release
would defeat the lock.

### Failed release

If the release statement fails, the session is ended instead of going back to the pool still holding the lock. The
query runner then counts as released and can not be used any further (one the helper created is not released a
second time). Ending the session also frees the locks of enclosing calls on the same query runner.

- A callback which returned normally then throws a `DatabaseLockError` with the release error as `cause`.
- The error of a callback which threw is rethrown unchanged.

### Drivers

Only `postgres`, `mysql` and `mariadb` are supported. Every other driver throws a `DriverError`: cockroachdb accepts
the postgres advisory lock functions, but they do not lock anything. Pass `{ strict: false }` to run the callback
without a lock there instead, for example in a test suite on sqlite. Only do that where a second process can not
exist.

For the options, see [withDatabaseLock](./database-api-reference#withdatabaselock) and
[DatabaseLockOptions](./database-api-reference#databaselockoptions). The recipe
[Deploying with several replicas](./recipes/deploy) shows the lock in a full startup sequence.

## Locked Entity

`withLockedEntity` is a read-modify-write on one row. It reads the row with a write lock (`FOR UPDATE`, an `UPDLOCK`
hint on mssql) inside a transaction and hands it to the callback. A second caller for the same row waits until the
first transaction ends, and then reads the row as the first one left it. A typical case is a status transition which
only one of several concurrent requests may make:

```typescript
import type { DataSource } from 'typeorm';
import { withLockedEntity } from 'typeorm-extension';

declare const dataSource: DataSource;
declare class Post { id: number; status: string; }
declare const id: number;

const published = await withLockedEntity(dataSource, Post, { id }, async (post, manager) => {
    if (post.status !== 'draft') {
        return false;
    }

    post.status = 'published';
    await manager.save(post);

    return true;
});
```

- The helper does not save anything. The callback checks and writes through the manager it is handed, so entity
  subscribers fire as usual.
- It resolves what the callback returns, or `null` without calling it when no row matches.
- A throw rolls back the transaction the helper opened.
- An `EntityManager` which is already in a transaction is reused, and no transaction of its own is opened. That is how
  calls nest: inside the callback, `withLockedEntity(manager, Child, ...)` locks a second row in the same transaction.
- `{ onLocked: 'nowait' }` fails at once instead of waiting for a locked row. The error is the driver's own, and
  `isDatabaseLockConflictError` recognizes it. typeorm ignores that option on mssql, so it throws a `DriverError`
  there.

### What is locked

Only the row itself. Relations of the entity, eager ones included, are loaded in separate queries without a lock.
For the same reason `where` must not look the row up through a relation with a nested object (`{ owner: { id } }`),
which would join and lock the related row too: that throws an `OptionsError`. Use a find operator on the relation
instead (`{ owner: Equal(id) }`), which compares the join column.

### Rules

- Change the entity you were handed. Saving a copy read before the call writes stale values over the locked row.
- Inside the callback, pass the manager you were handed, not the data source. A call on the data source opens a
  second transaction on another connection, and waits forever for a row the first one holds.
- When nesting, lock rows in the same order everywhere. The server detects a deadlock, and
  `isDatabaseLockConflictError` recognizes the error, so the whole call can be retried (see [Errors](./errors#retrying-a-lock-conflict)).
- Do slow work (sending a message, an HTTP call) after the call returns, not inside the callback: the row stays
  locked until the transaction ends.
- The options of a nested call apply only to the row it locks, but its failure is the transaction's. On postgres and
  cockroachdb a failed statement (a `nowait` miss included) aborts the whole transaction, so catching the error inside
  the callback does not let it carry on there: the call which opened the transaction rejects with a `DriverError`. To
  confine a failure you expect, nest [`runInTransaction`](#transaction) with `join: false`.
- The second caller reading the row as the first left it assumes the default `READ COMMITTED`. In a transaction with
  a stricter isolation level postgres raises a serialization failure instead, which `isDatabaseLockConflictError`
  recognizes as well.

### Drivers

Supported are `postgres`, `cockroachdb`, `mysql`, `mariadb`, `oracle` and `mssql`. Every other driver throws a
`DriverError` before a transaction is opened. Pass `{ strict: false }` to run the callback without a lock there
instead, for example in a test suite on sqlite (still within a transaction). On mongodb typeorm has no transactions,
so a throw does not roll anything back there.

### Row lock in your own query

For a locked read of your own, `isRowLockSupported(source)` tells whether the driver gets a row lock. It takes a data
source, an entity manager or a driver type and never throws, so you can leave the `lock` find option out where
typeorm would throw `LockNotSupportedOnGivenDriverError` (for example on better-sqlite3):

```typescript
import type { EntityManager } from 'typeorm';
import { isRowLockSupported } from 'typeorm-extension';

declare const manager: EntityManager;
declare class Post { id: number; status: string; }
declare const id: number;

// a pessimistic lock needs an open transaction
await manager.transaction(async (transaction) => {
    const post = await transaction.findOne(Post, {
        where: { id },
        ...(isRowLockSupported(transaction) ? { lock: { mode: 'pessimistic_write' } } : {}),
    });

    // work that depends on the lock goes here
});
```

For the options, see [withLockedEntity](./database-api-reference#withlockedentity),
[EntityLockOptions](./database-api-reference#entitylockoptions) and
[isRowLockSupported](./database-api-reference#isrowlocksupported).

## Transaction

`runInTransaction` runs a callback in a transaction and resolves what it returns. A throw rolls the transaction back.

On postgres and cockroachdb a failed statement aborts the whole transaction. When the callback catches the error and
returns, postgres answers the commit with a rollback, and typeorm's `transaction()` resolves although nothing was
stored. `runInTransaction` rejects with a `DriverError` instead, and so does `withLockedEntity`. The `cause` is
the error of the statement which failed, so `isDatabaseUniqueViolationError(error.cause)` and its siblings can classify
it.

On mysql and mariadb a deadlock (on mariadb also a snapshot conflict, `ER_CHECKREAD`) ends the transaction: the server
rolls it back and stores whatever follows right away. When the callback catches that error, its further statements are
refused with a `DriverError` before they are sent, and the call rejects in the same way. That includes a deadlock inside
a nested savepoint. Statements sent with `queryRunner.stream()` are not covered: do not write through a stream after a
caught deadlock.

On postgres and cockroachdb the check runs before typeorm calls its `beforeTransactionCommit` subscribers. A subscriber
which catches a failed statement there is not noticed: do not catch database errors in it.

To run the transaction again after a lock conflict the callback may have caught, check the `cause` as well:
`isDatabaseLockConflictError(error) || isDatabaseLockConflictError(error.cause)`.

Otherwise a failed statement usually undoes only itself on the other drivers, and the other writes are committed. A lock
wait timeout is such a failure on mysql and mariadb, unless the server runs with `innodb_rollback_on_timeout`, which the
helper does not notice.

### Abort on any failure

Pass `abortOnFailure: true` to get one behaviour on every driver: any failed statement ends the transaction. An error
the callback lets through is rethrown as it is. When the callback catches it, further statements are refused with a
`DriverError` before they are sent, and the call rejects with one once the callback returns. Its `cause` is the first
failure. The callback gets an `abort` to end the transaction the same way
for a failure no statement raised:

```typescript
import type { DataSource } from 'typeorm';
import { runInTransaction } from 'typeorm-extension';

declare const dataSource: DataSource;
declare class Order { id: number; customerId: number; }
declare class Tag { name: string; }

await runInTransaction(dataSource, async (manager, { abort }) => {
    await manager.insert(Order, { id: 1, customerId: 7 });

    try {
        await manager.insert(Tag, { name: 'taken' });
    } catch {
        // swallowed: the call still rejects, and order 1 is not stored
    }

    // a check of your own
    abort(new Error('Customer 7 does not exist.'));
}, { abortOnFailure: true });
```

- Statements are sent one at a time: of several started together, those behind a failed one are refused.
- A savepoint still confines a failure. Pass the option to a nested call (`join: false`) as well: it then rejects
  when its callback caught a failure, and the outer transaction goes on. Without it, a failure caught inside the
  nested call still ends the outer transaction, unless the savepoint is rolled back.
- The option belongs to the call which opens the transaction or the savepoint. A joined call opens nothing, so the
  option has no effect there, and its `abort` only makes the joined call reject, as if it had thrown. To end the
  outer transaction from a joined call, let that error propagate.
- `abort` works without `abortOnFailure` too. In a nested call it ends the savepoint only, and a savepoint never undoes
  an `abort` of the call around it.
- The errors of `queryRunner.stream()` count as well.
- The `SELECT 1` before the commit is left out on the postgres family: the helper has seen every failure. It stays
  when the callback opened a stream, whose failure can arrive late.
- Statements sent on the raw client of `queryRunner.connect()` are not seen.
- Without a transaction (`strict: false` on sqlite), `abort` only makes the call reject. Nothing is rolled back for
  you.

### On sqlite

The sqlite drivers share one connection, so `runInTransaction` refuses them by default. If your code runs nothing
else on the data source while a transaction is open, for example through a queue of its own, pass `serialized: true`: a
transaction is opened there as well, a throw rolls back and a result commits. Calls inside of it need the option
too, to join or nest. Anything else sent on the data source meanwhile ends up in the same transaction.

Without `abortOnFailure` a caught failure does not stop the commit on sqlite: the other writes are stored.

### Nesting

An entity manager already in a transaction is joined by default. Pass `join: false` to nest a savepoint, so a failure
can be caught without losing the outer transaction:

```typescript
import type { DataSource } from 'typeorm';
import { isDatabaseUniqueViolationError, runInTransaction } from 'typeorm-extension';

declare const dataSource: DataSource;
declare class Order { id: number; }
declare class Tag { name: string; }

await runInTransaction(dataSource, async (manager) => {
    await manager.insert(Order, { id: 1 });

    try {
        await runInTransaction(manager, async (nested) => {
            await nested.insert(Tag, { name: 'new' });
        }, { join: false });
    } catch (e) {
        // the tag exists already, the order is still stored
        if (!isDatabaseUniqueViolationError(e)) {
            throw e;
        }
    }
});
```

- Catch the error outside the nested call, not inside its callback.
- A joined call does not commit or roll back by itself. If you catch its error, its writes stay part of the outer
  transaction, which on postgres and cockroachdb still rejects if a statement failed.
- Only the call which opened the transaction checks it. When you pass the manager of typeorm's own `transaction()`, the
  helpers join it and nothing checks its commit.
- The check costs one `SELECT 1` per transaction, on the postgres family only (postgres, cockroachdb, aurora-postgres),
  and with `abortOnFailure` only after a stream.
- `join: false` throws a `DriverError` inside an open transaction on sap and spanner, where typeorm has no savepoints.
- `better-sqlite3` and the other sqlite drivers share one connection, so a transaction would mix with whatever else
  runs on it, and typeorm has no transactions on mongodb. Both throw a `DriverError` before the callback is called.
  Pass `{ strict: false }` to run the callback without opening one there, for example in a test suite: a throw then
  does not undo earlier writes. A manager already in a transaction stays in it, also with `join: false`. On the sqlite
  drivers `{ serialized: true }` opens one instead, see [On sqlite](#on-sqlite).

For the options, see [runInTransaction](./database-api-reference#runintransaction) and
[TransactionOptions](./database-api-reference#transactionoptions).

## Driver support

| Helper             | Drivers                                                                                                               |
|--------------------|-----------------------------------------------------------------------------------------------------------------------|
| `withDatabaseLock` | `postgres`, `mysql`, `mariadb` (otherwise throws, or runs unlocked if not `strict`)                                   |
| `withLockedEntity` | `postgres`, `cockroachdb`, `mysql`, `mariadb`, `oracle`, `mssql` (otherwise throws, or runs unlocked if not `strict`) |
| `runInTransaction` | all but `mongodb`, the sqlite family with `serialized` (otherwise throws, or runs without opening one if not `strict`) |
