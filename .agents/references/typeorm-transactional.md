# Reference: typeorm-transactional

- **Project:** [Aliheym/typeorm-transactional](https://github.com/Aliheym/typeorm-transactional) (MIT): `@Transactional()` and `runInTransaction()` with the transaction carried through `AsyncLocalStorage`.
- **Compared against:** `v1.0.0-rc.1` (`c2d07c1`).
- **Why referenced:** source of the idea behind `watchStatements`. The implementation here is our own.

| typeorm-transactional | here | Difference |
|---|---|---|
| `src/dialect.ts` (`isMysqlConflict`, `endsTransactionOnError`) | `CODES_ENDING` in `src/database/transaction/watch.ts` | It treats errno 1213 and 1020 alike on mysql and mariadb. Here `ER_CHECKREAD` (1020) counts on mariadb only. |
| `src/dialect.ts` (`isTransactionConflict`) | `isDatabaseLockConflictError` in `src/database/error/module.ts` | It counts 1020 as a conflict worth a retry. |
| `src/connection.ts` (`recordFailedStatement`, `assertNotAbortedByFailedStatement`) | `watchStatements`, and the `SELECT 1` in `openTransaction` | It wraps the query runner in a proxy. Here `queryRunner.query` is replaced until the commit or rollback. |
| `src/savepoint-layer.ts`, `src/savepoint-stack.ts` | `join: false` | Typeorm's own savepoints are used here. |
| `src/rollback-unit.ts` | none | There a failed joined call dooms the transaction, also when caught. Here only a failure the database acts on does. |

**Left out on purpose:** the implicit transaction, the decorator and the propagation modes. The entity manager is passed explicitly, so nothing has to be patched into the data source.

**Not adopted, open to a use case:** `retry` (`src/retry.ts`), after-commit hooks (`src/hooks.ts`), isolation level and read-only options.

**On a new release:** check the changes about deadlocks, aborted transactions, savepoints and the commit in the files above, then update the version here. Fixes to context propagation, NestJS or testing do not apply.
