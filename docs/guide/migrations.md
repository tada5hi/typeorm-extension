# Migrations

::: warning Experimental

The migration runner and the baselines API (`MigrationBaseline`, `planDatabaseMigrations`, `runDatabaseMigrations`,
`undoDatabaseMigration` and their types) may change in a minor release. `synchronizeDatabaseSchema` without a baseline
behaves like typeorm's `runMigrations`.

:::

This page covers running migrations through the library: a runner which plans before it executes, and baselines,
which replace a long migration chain with one migration that creates the schema in a single step.

## Running Migrations

`runDatabaseMigrations` runs the pending migrations like `dataSource.runMigrations()`, with two differences. It reads
every migration and the migrations table first and refuses an inconsistent state before a statement runs. And it
holds a database lock while it plans and runs:

```typescript
import type { DataSource } from 'typeorm';
import { runDatabaseMigrations } from 'typeorm-extension';

declare const dataSource: DataSource;

const executed = await runDatabaseMigrations(dataSource);
console.log(executed.map((migration) => migration.name));
```

- Without a baseline the behaviour is typeorm's: a migration is pending when its name has no row, and the pending
  ones run in timestamp order. Under `transaction: 'all'` a migration with its own `transaction` setting is refused,
  as typeorm refuses it.
- `transaction` defaults to the `migrationsTransactionMode` of the data source, else `'all'`.
- The lock is `MIGRATION_LOCK_NAME` (`typeorm-extension:migrations`). Pass `lock: 'name'` for another one or
  `lock: false` to run unlocked.
- The lock exists for postgres, mysql and mariadb. On every other driver (sqlite, cockroachdb, mssql, oracle, ...)
  the run proceeds unlocked, so two processes adopting a baseline at the same time can insert two baseline rows
  there. Run the migrations from one process on those drivers.
- An uninitialized data source with `migrationsRun`, `synchronize` or `dropSchema` set is refused with a
  `MigrationPlanError`, since `initialize()` would run them before the lock is taken and without the runner. Initialize
  it first or unset them.
- The runner logs through the logger of the data source, with typeorm's messages.

`synchronizeDatabaseSchema` and `createDatabase({ synchronize: true })` run through this runner, so a baseline is
honoured there without further configuration. `synchronizeDatabaseSchema` runs unlocked unless `lock` is set
(`true` takes `MIGRATION_LOCK_NAME`, a string takes that name), so a project running baselines through it on several
replicas must pass `lock: true`. It accepts `transaction` and `ignoreTables`, and initializes a data source passed in with
`migrationsRun` turned off. On a project with a baseline it refuses `synchronize` and `dropSchema` (options or an
uninitialized data source) with a `MigrationPlanError` before initializing, since `initialize()` would apply them
before the baseline checks run. Without a baseline they behave as before.

### With a query runner

A caller which holds the lock itself passes its query runner. The runner then uses it as is, takes no lock and never
releases it:

```typescript
import type { DataSource } from 'typeorm';
import {
    MIGRATION_LOCK_NAME,
    runDatabaseMigrations,
    withDatabaseLock,
} from 'typeorm-extension';

declare const dataSource: DataSource;

const queryRunner = dataSource.createQueryRunner();
try {
    await withDatabaseLock(queryRunner, MIGRATION_LOCK_NAME, async () => {
        await runDatabaseMigrations(dataSource, { queryRunner });
    });
} finally {
    await queryRunner.release();
}
```

The query runner of a lock must not be in a transaction, see [Locks](./locks#transactions).

## Planning

`planDatabaseMigrations` is the read-only part: it raises every refusal and writes nothing, not even the migrations
table. Use it for a dry run, or for a process which must not migrate but needs to know whether anything is pending
(`dataSource.showMigrations()` knows nothing of baselines):

```typescript
import type { DataSource } from 'typeorm';
import { isMigrationPlanEmpty, planDatabaseMigrations } from 'typeorm-extension';

declare const dataSource: DataSource;

const plan = await planDatabaseMigrations(dataSource);

if (!isMigrationPlanEmpty(plan)) {
    console.log(plan.legacy.map((migration) => migration.name));
    console.log(plan.adopt);
    console.log(plan.pending.map((migration) => migration.name));
}
```

- `legacy` holds the legacy migrations still to run, `adopt` says the baseline is recorded without running it, and
  `pending` holds the migrations to run, in timestamp order. The plan is empty when all three are empty.
- A plan made outside the lock can be stale when it is used. `runDatabaseMigrations` therefore plans again under the
  lock, instead of executing a given plan.

## Baselines

A baseline is a migration which creates the whole schema in one step. A fresh install runs it instead of the chain.
A database which already ran the chain gets the baseline recorded as executed, without running it.

Extend `MigrationBaseline` and keep the class in the `migrations` list of the data source options:

```typescript
import type { QueryRunner } from 'typeorm';
import { MigrationBaseline } from 'typeorm-extension';

export class Baseline1795000000000 extends MigrationBaseline {
    // The chain this baseline replaces: classes or globs, the shape of DataSourceOptions.migrations.
    static override legacy = ['src/migrations/legacy/*.ts'];

    // Appended to every refusal which needs an upgrade path.
    static override upgradeHint = 'Upgrade through any 1.x release first.';

    async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query('CREATE TABLE "user" ("id" integer PRIMARY KEY)');
    }
}
```

- The runner finds the baseline in the migration list. Pass `baseline` (the class) to the run or plan functions to
  name it explicitly, which wins over discovery.
- `legacy` and `upgradeHint` are static members which override the ones of `MigrationBaseline`, so a project with
  `noImplicitOverride` needs the `override` modifier.
- A class is a baseline by its static `baseline` marker, which `MigrationBaseline` sets, never by `instanceof`
  (`isMigrationBaselineClass`). Its `down()` throws a `MigrationPlanError`.
- `legacy` globs resolve through the library's path resolver, like `DataSourceOptions.migrations` loaded through the
  library. Classes work too. The legacy migrations must not be in the `migrations` list of the data source.
- Remove `legacy` when the project drops the chain (its next major). The class stays a baseline, and a database
  which never adopted it is refused with `upgradeHint`.
- Only one baseline is allowed in the migration list, also when one is passed explicitly. Every legacy migration must
  be older than the baseline, and every other migration must be strictly newer than it (the same timestamp is refused).
- A migration with a static `baseline`, `legacy` or `upgradeHint` which does not extend `MigrationBaseline` is
  refused, rather than run as an ordinary migration.
- Baselines need the empty-schema check, which exists for postgres, cockroachdb, mysql, mariadb, better-sqlite3,
  mssql and oracle. MongoDB is refused with a `MigrationPlanError`; without a baseline it runs as before.

### Generating a baseline

`generateMigration` against an empty database writes a migration with the full schema, which is the body of the
baseline:

```typescript
import type { DataSource } from 'typeorm';
import { generateMigration } from 'typeorm-extension';

declare const emptyDataSource: DataSource;

await generateMigration({
    dataSource: emptyDataSource,
    name: 'baseline',
    directoryPath: 'src/migrations',
});
```

Make the generated class extend `MigrationBaseline`, move the chain it replaces into the `legacy` location and
declare it as above.

### Checking a baseline

A baseline replaces the chain, so a test should prove that both build the same schema. Build it three ways and
compare the snapshots:

- A: an empty database, the legacy chain run by typeorm's own runner.
- B: an empty database, the baseline run by `runDatabaseMigrations`.
- C: an empty database, the legacy chain, then `runDatabaseMigrations` adopts the baseline. Adoption only inserts
  the baseline row, so the schema must stay as the chain left it.

```typescript
import { DataSource } from 'typeorm';
import type { DataSourceOptions } from 'typeorm';
import { describe, expect, it } from 'vitest';
import {
    assertSchemaSnapshotsEqual,
    compareSchemaSnapshots,
    getSchemaSnapshot,
    runDatabaseMigrations,
} from 'typeorm-extension';
import { Baseline1795000000000 } from '../src/migrations/baseline';

// Drop and create the test database (postgres: a database, not a schema, of its own).
declare function resetDatabase(): Promise<void>;
// The options of the test database, with the given migrations.
declare function createOptions(migrations: DataSourceOptions['migrations']): DataSourceOptions;
declare const legacyMigrations: NonNullable<DataSourceOptions['migrations']>;

async function withDataSource<T>(
    migrations: DataSourceOptions['migrations'],
    fn: (dataSource: DataSource) => Promise<T>,
): Promise<T> {
    const dataSource = new DataSource(createOptions(migrations));
    await dataSource.initialize();

    try {
        return await fn(dataSource);
    } finally {
        await dataSource.destroy();
    }
}

describe('baseline', () => {
    it('creates the schema of the legacy chain', async () => {
        // A: the legacy chain
        await resetDatabase();
        const expected = await withDataSource(legacyMigrations, async (dataSource) => {
            await dataSource.runMigrations();
            return getSchemaSnapshot(dataSource);
        });

        // B: a fresh install from the baseline
        await resetDatabase();
        const installed = await withDataSource([Baseline1795000000000], async (dataSource) => {
            await runDatabaseMigrations(dataSource);
            return getSchemaSnapshot(dataSource);
        });

        expect(compareSchemaSnapshots(expected, installed)).toEqual([]);

        // C: the legacy chain, then the baseline adopted
        await resetDatabase();
        await withDataSource(legacyMigrations, (dataSource) => dataSource.runMigrations());
        const adopted = await withDataSource([Baseline1795000000000], async (dataSource) => {
            await runDatabaseMigrations(dataSource);
            return getSchemaSnapshot(dataSource);
        });

        // or throw a SchemaSnapshotError listing the differences
        assertSchemaSnapshotsEqual(expected, adopted);
    });
});
```

#### What a snapshot holds

`getSchemaSnapshot(dataSourceOrOptions, { queryRunner?, ignoreTables? })` reads the schema from the database's own
catalogue and writes nothing. It returns `{ objects }`, one object per thing DDL created, sorted by kind, table and
name:

```typescript
type SchemaSnapshotObject = {
    kind: SchemaSnapshotObjectKind,
    table: string | null, // the table the object belongs to, null for one which belongs to none
    name: string,         // unqualified, unique per kind and table
    definition: string,   // the normalized definition text
};
```

| `kind`       | `table`                   | `name` and `definition`                                                       |
|--------------|---------------------------|-------------------------------------------------------------------------------|
| `table`      | null                      | the table; its table-level definition only (partitioning, engine and charset, system versioning, `WITHOUT ROWID`, ...), never its columns |
| `column`     | its table                 | the column; its full definition without the name (type, nullability, default, identity or generation, collation, visibility, ...) |
| `index`      | its table                 | an index which backs no constraint (oracle: every index)                     |
| `constraint` | its table                 | primary key, unique, foreign key, check and exclusion constraints           |
| `comment`    | the table it belongs to   | `table`, `view`, `column.<name>`, `index.<name>`, `routine.<signature>`, ...; the comment text |
| `view`       | null                      | a view or materialized view                                                   |
| `trigger`    | its table                 | a trigger                                                                     |
| `rule`, `policy` | its table             | a postgres rule or row level security policy                                  |
| `routine`    | null                      | a function, procedure or package (postgres and cockroachdb: keyed `name(arguments)`) |
| `sequence`   | null                      | a sequence, without its current value                                         |
| `type`       | null                      | a user-defined type (postgres enum, domain, composite and range types, cockroachdb enums, mssql alias types, oracle object types) |
| `collation`  | null                      | a postgres collation                                                          |
| `extension`  | null                      | a postgres extension, by name only. Extensions belong to the database, so every one but plpgsql counts, whatever schema it was installed into |

Column order does not count, since a column is an object of its own. `compareSchemaSnapshots(expected, actual)`
matches the objects by `kind`, `table` and `name` (identical duplicates pair off) and returns the differences, sorted
the same way:

```typescript
type SchemaSnapshotDifference = {
    kind: SchemaSnapshotObjectKind,
    table: string | null,
    name: string,
    type: 'missing' | 'extra' | 'changed',
    expected?: string, // the definition in the expected snapshot (missing, changed)
    actual?: string,   // the definition in the actual snapshot (extra, changed)
};
```

A baseline which forgets a hand-written index reports exactly that index as `missing`, with its definition in
`expected`.

The snapshot covers the current schema (postgres, cockroachdb and mssql: `options.schema` or the current one; mysql
and mariadb: the database; oracle: the session user; better-sqlite3: `main`). The migrations and metadata tables are
left out, with everything that belongs to them, and so is every table in `ignoreTables` (unqualified names), for a
database other projects share. `ignoreTables` never exempts an object of a kind the reader does not read: another
project's postgres foreign table, for instance, still refuses the snapshot. Objects an extension owns, objects the server ships and internal objects (oracle
`BIN$` and `SYS_` segments, postgres internal triggers, sqlite `sqlite_*`) are left out too.

How the definitions are normalized:

- The own schema, database or owner is stripped as a qualifier, outside literals, comments and quoted names, so the
  same DDL in two schemas (oracle: two users) compares equal. A text whose quoting can not be read for sure is left
  as it is, and so is a text naming the own schema other than right before a dot (an alias or a column named like
  it). Comments are free text and are never stripped.
- Volatile state is removed: sequence current values, the mysql and mariadb `AUTO_INCREMENT` counter, identity
  high-water marks, definers, owners, object ids and timestamps.
- Bodies the user wrote (views, triggers and routines on mysql, mariadb, mssql and better-sqlite3, sqlite table
  elements) have whitespace runs outside literals collapsed. Case and quoting are kept.
- A mysql or mariadb trigger or routine keeps the `sql_mode`, `collation_connection` and database collation it was
  created under, a view its `collation_connection`: each changes what the body means.

#### Generated names

A name the server marks as generated (mssql `is_system_named`, oracle `SYS_C...` constraints, partitions and lob
segments) or an unnamed sqlite constraint is recorded as `#`, so an unnamed constraint is matched by its definition.
An mssql comment on such a constraint is named `constraint.# <definition>` (a default: `DEFAULT <expression> FOR
<column>`). Oracle refuses a schema where a user gave a column or object a name the server also generated.
A name the server generates without marking it (postgres `t_a_check1`, mysql `t_ibfk_1` and `t_chk_1`, cockroachdb
defaults) is compared by name. Such names depend on the creation order, so a chain which adds constraints in another
order than the baseline shows a difference although the schemas agree. typeorm names its constraints, so a schema
typeorm builds is not affected. Name every constraint you write by hand.

#### Refusals

A snapshot is complete or it is refused: when the reader can not read part of the schema, `getSchemaSnapshot` throws
a [`SchemaSnapshotError`](./errors#schema-snapshot-errors) naming the object kind instead of comparing less. It
throws for:

- postgres: an aggregate, window function, operator, operator class or family, statistics object, foreign table,
  text search object, conversion, shell or base type in the schema; an index which is not valid or not ready (a
  failed `CREATE INDEX CONCURRENTLY`, an index on only a partitioned table) of a table not in `ignoreTables`; postgres
  before 12.
- cockroachdb: a comment on another object kind than a table, column, index, constraint, type, schema or database
  (checked cluster-wide); a trigger whose name needs quotes (v24.3 can not show it); triggers of a table the user
  has no privilege on; a cluster lacking a catalogue table, column or function the reader needs (procedure
  statements arrived in v23.2).
- mysql and mariadb: an event, a mariadb package or a mysql JavaScript library; a session with `ANSI_QUOTES`,
  `NO_FIELD_OPTIONS`, `NO_KEY_OPTIONS`, `NO_TABLE_OPTIONS`, `MYSQL323`, `MYSQL40` or `NO_BACKSLASH_ESCAPES` in its
  `sql_mode`, or with `sql_quote_show_create` off; a trigger or routine created under `NO_BACKSLASH_ESCAPES` or
  `ANSI_QUOTES`; a temporary table or sequence of the session with the name of a permanent one; mysql with
  `show_gipk_in_create_table_and_information_schema` off; a definition the user can not see; a server lacking a
  catalogue column the reader needs.
- mssql: an object kind it does not read (memory-optimized, external, graph, file and partitioned tables, xml,
  spatial and hash indexes, full-text indexes, numbered procedures, table and CLR types, xml schema collections,
  stand-alone defaults and rules); a user without `VIEW DEFINITION` on the schema; an encrypted module, or a
  module, computed column, default, check or index filter whose text the user can not see; an encrypted, typed
  xml or ledger column; SQL Server before 2017.
- oracle: an object kind it does not read (nested, external and object tables, materialized view logs, editioned
  objects, and every object type besides tables, indexes, views, materialized views, triggers, routines, packages,
  types, sequences and synonyms); a column or object named like a name the server generated; a server lacking a
  catalogue view.
- better-sqlite3: sqlite before 3.37 (no `pragma_table_list`).
- every driver: a definition whose quoting or elements can not be told apart for sure.

Read as the schema owner or an admin: a user who can not see a definition gets a refusal (or, where the server
silently hides objects from such a user, a snapshot of what it may see). mssql checks for `VIEW DEFINITION` on the
schema first and refuses without it.

#### Supported drivers

postgres (12 or later), cockroachdb, mysql, mariadb, better-sqlite3, mssql (SQL Server 2017 or later) and oracle.
Any other driver throws a `DriverError` before connecting. Tested on postgres 18, cockroachdb v24.3, mysql 9,
mariadb 11, SQL Server 2022 and oracle 23 (integration suite) and better-sqlite3 (unit suite). Other versions are
untested.

#### What is not compared

- Data (seed rows), grants, roles, users and synonyms (mssql, oracle), database-level settings and tablespaces.
- Storage options: fill factor, compression, segment and partition storage. Oracle prints `COMPRESS` in a table
  definition, so a compression difference still shows there.
- Statistics: postgres statistics objects are refused, mssql statistics and oracle extended statistics are left
  out.
- The original start of a mysql or mariadb `AUTO_INCREMENT` and of an oracle identity: the catalogue keeps only the
  current counter or high-water mark.
- Cockroachdb zone configurations, and whether a cockroachdb materialized view is populated (`WITH NO DATA`).
  Postgres compares the populated state.

Known spurious differences (never a false equal):

- better-sqlite3 keeps the text as written: a hand-written and a typeorm-written equivalent definition (case,
  quoting, `INTEGER` against `integer`) differ.
- A cockroachdb routine is keyed by its arguments as printed, parameter names and defaults included, so renaming a
  parameter is reported as one routine missing and one extra rather than changed.
- Oracle compares `BUILD DEFERRED` against `BUILD IMMEDIATE` of a materialized view.
- A postgres collation copied from another (`FROM "C"`) differs from an explicitly written equivalent.
- Dropping a user column named `rowid` on cockroachdb leaves the implicit key column named `rowid_1`, which differs
  from a table built without it.
- A qualifier strip which can not read the quoting leaves the text alone, as does one which finds the own schema
  name other than right before a dot (an alias or a column named `app` in schema `app`): such a routine, trigger or
  view body keeps its qualifiers and differs from the same body in another schema. Keep the own schema name out of
  routine, trigger and view bodies to compare across schemas.

Known gap (a false equal is possible): mysql and mariadb record no `sql_mode` for a view, and its text is read with
backslash escapes. A view created under `NO_BACKSLASH_ESCAPES` with a literal ending in `\` can have whitespace in a
later literal collapsed, so two views differing only there compare equal. Create views without that mode.

Session notes: a query runner is one session, so a second snapshot on a runner which still reads one throws a
`SchemaSnapshotError`. A given query runner is used and never released; a transaction on it is neither committed nor
rolled back. The postgres read sets `search_path` to the target schema and puts the previous value back. The oracle
read sets `DBMS_METADATA` session transforms and resets them to their defaults afterwards, so a transform the caller
had set is not restored.

The snapshot API is experimental and may change in a minor release.

### States

| State of the database                                    | The runner                                                              |
|----------------------------------------------------------|-------------------------------------------------------------------------|
| No executed rows, no user tables                         | runs the baseline, then every migration after it                        |
| No executed rows, user tables exist                      | refuses, naming the tables                                              |
| Baseline row present                                     | runs what is pending, nothing else changes                              |
| Legacy rows, no baseline row, chain complete             | records the baseline row without running it, then runs what follows     |
| Legacy rows, no baseline row, chain incomplete           | runs the missing legacy migrations, then as above                       |
| Legacy rows, no baseline row, chain not declared         | refuses with the `upgradeHint`                                          |
| Legacy rows, no baseline row, rows the code does not know | refuses, listing them                                                   |

- A baseline never runs against a populated schema, whatever the migrations table says.
- The migrations table and the metadata table do not count as user tables. `ignoreTables` lists further ones, for
  several data sources sharing one database. The names are unqualified and refer to the current schema.
- Unknown rows are refused only when adopting. Otherwise they are ignored, as typeorm ignores them.
- Every refusal is a `MigrationPlanError` (see [Errors](./errors)) whose `names` lists the tables or migrations
  concerned.

### Transactions

- `all`: the legacy migrations and the baseline row run in one transaction, the pending migrations in a second one.
  A failing later migration does not roll back a correct adoption.
- `each`: one transaction per migration, and one for the baseline row.
- `none`: no transaction.

Every step is resumable: after a failure, a new plan from the rows which exist leads to the same end state.

One case needs a hand: the baseline of a fresh install failing where DDL is not transactional (mysql and mariadb, or
`transaction: 'none'`). The tables it created stay, without a row, and the next run refuses the populated schema,
naming them. Drop the listed tables and run again.

### Rollback

Adoption only inserts a row and never deletes the legacy ones. An older release of the project still sees every
legacy row it knows and ignores the baseline row, so rolling the image back after an upgrade keeps working. Its
`migration:revert` (typeorm's `undoLastMigration`) fails after the adoption, though: the newest row is the baseline,
which that release does not know.

A database created fresh from the baseline has no legacy rows. Rolling it back to a release from before the baseline
is not supported: that release sees the whole legacy chain as pending.

`undoDatabaseMigration` reverts the newest executed migration like `undoLastMigration` does, in the transaction mode
`options.transaction ?? 'all'`:

```typescript
import type { DataSource } from 'typeorm';
import { undoDatabaseMigration } from 'typeorm-extension';

declare const dataSource: DataSource;

const reverted = await undoDatabaseMigration(dataSource);
console.log(reverted?.name);
```

It refuses with a `MigrationPlanError` when the newest row is the baseline or older, before any `down()` runs. A
round-trip in CI therefore reverts down to the baseline and runs again.

### A second squash

A later baseline lists the previous baseline and the migrations after it as its `legacy` chain. A database which
adopted the previous baseline adopts the newer one: the rows older than the previous baseline are its history and are
kept. The previous baseline itself is never run. A database still on the first chain, without the previous baseline's
row, is refused with the `upgradeHint` of the newer baseline. Each baseline is a required upgrade stop: name the
release line which carries the previous adoption in the hint.

### The typeorm CLI

typeorm's own `migration:run` and `migration:revert` know nothing of baselines. On a database with a baseline they
run the baseline as an ordinary migration, and fail on its `CREATE TABLE`. Run the migrations through the library
(the functions above, `synchronizeDatabaseSchema` or `createDatabase`) wherever a baseline exists.
