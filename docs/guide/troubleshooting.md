# Troubleshooting

This page lists errors you may see, why they happen and how to fix them. Each heading is the message or symptom as you
see it.

## `OptionsError: The database options could not be located/loaded.`

The message goes on to list the accepted export shapes.

**Cause:** no data source file was found, or no file has an export in one of the
[accepted shapes](./data-source#accepted-export-shapes) (a `DataSource`, a promise of one, a default export function
without parameters returning one, or `DataSourceOptions`), and the environment names no driver (`DB_TYPE` or a `DB_URL` with a
scheme).

**Fix:**

- Export a `DataSource`, e.g. `export const dataSource = new DataSource(options)`, a default export factory function
  returning one, or the options object itself. Named functions, functions with a required parameter and classes are not
  called.
- Point the CLI at the file with `-d`, e.g. `-d src/config/orm.ts`. The path is relative to `--root`.
- Outside `tsx` and `ts-node`, `src` in the path is rewritten to your tsconfig `outDir` (default `dist`). The path as
  given is used only when the rewritten one does not exist, and a `.ts` file only when TypeScript support is
  detected (`tsx`, `ts-node`, or Node's type stripping: behind `--experimental-strip-types` on older Node 22 releases,
  on by default since Node 22.18, and off with `--no-experimental-strip-types`). Type stripping does not support
  decorators, so with `@Entity()` classes in `src` run the CLI with `tsx` or against a build. If a stale build in `outDir` shadows your sources, pass `--preserveFilePaths` or
  run the CLI with `tsx`.

See [Discovery](./data-source#discovery).

## `SyntaxError: The requested module 'typeorm' does not provide an export named 'DataSourceOptions'`

**Cause:** Node loads your `.ts` file itself (type stripping, behind `--experimental-strip-types` on older Node 22
releases and on by default since Node 22.18). It removes type annotations but keeps every import, so an import of
a type fails at runtime.

**Fix:** import types with `import type`:

```typescript
import { DataSource } from 'typeorm';
import type { DataSourceOptions } from 'typeorm';
```

See [Discovery](./data-source#discovery).

## `SyntaxError: Invalid or unexpected token` at a decorator

**Cause:** Node's type stripping does not support decorators such as `@Entity()`, so plain Node cannot load your
entity files.

A data source, seed or factory file may get past this error, since the library retries such a file with a fallback
transpiler. It then fails later, when an entity is created, with `Decorating class property failed. Please ensure that
transform-class-properties is enabled and runs after the decorators transform.` The cause and the fix are the same.

**Fix:** run the CLI with `tsx` (`tsx ./node_modules/typeorm-extension/bin/cli.mjs ...`), or run it against your build.

See [CLI](./cli).

## `Error: Cannot find module 'src/...'`

**Cause:** your code imports through a tsconfig path alias or `baseUrl` (e.g. `from 'src/common/base.entity'`). Node
does not read tsconfig, so it cannot resolve the import when the seeder or the data source file is loaded.

**Fix:** use relative imports, or a runtime that resolves tsconfig paths (`tsx` does). For a build, use relative
imports or a build step that rewrites the aliases.

See [Running from a build](./recipes/production-build).

## Seeders, factories or entities are not found when you run the build

**Cause:** outside `tsx` and `ts-node`, the library assumes compiled code. It replaces `src` in string paths
(`entities`, `migrations`, `subscribers`, `seeds`, `factories`, `-d`) with the tsconfig `outDir` and `.ts` with `.js`.
If your build does not mirror `src` below `outDir` (e.g. a monorepo that builds to `dist/apps/<name>`), the globs
match nothing. A glob falls back to the original `src` pattern only when every file it matches can be loaded by the runtime.

**Fix:** point the globs at the build output, pass `--preserveFilePaths` with paths that are already correct, or
pass classes instead of globs.

See [Running from a build](./recipes/production-build).

## `EntityMetadataNotFoundError: No metadata for "User" was found.`

**Cause:** the entity is not part of the data source. Its class is missing from `entities`, or the `entities` glob
matches no file (see the build rewrite above).

**Fix:** add the entity class to `entities`, or fix the glob. A data source that uses the entity must list it, also
when only a seeder or factory uses it.

See [Data Source](./data-source).

## `Error: No seeder factory is registered for the entity: User`

**Cause:** `factoryManager.get(User)` found no factory for the entity name. The `factories` glob matched no file, so
no `setSeederFactory()` call ran. Without configuration, the glob is `src/database/factories/**/*{.ts,.js}`.

**Fix:** set `factories` in the data source options (or `DB_FACTORIES`) to the files that call `setSeederFactory()`,
or pass the factories themselves: `factories: [userFactory]`.

See [Factories](./seeding#factories).

## `error: database "app" does not exist` when you create a postgres database

**Cause:** postgres needs a database to connect to before it can run `CREATE DATABASE`. Without an initial database,
the postgres client connects to the database named like the user (or `PGDATABASE`).

**Fix:** name an existing database, usually `postgres`:

```shell
typeorm-extension db create --initialDatabase postgres
```

In code, pass `initialDatabase: 'postgres'` to `createDatabase()` or `dropDatabase()`.

See [Database](./database#create).

## `PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED` when you connect to mysql

`PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED` is the error's `code`. The message starts with `Server requested authentication using
caching_sha2_password, which needs the server's RSA public key.`

**Cause:** the account logs in with `caching_sha2_password` or `sha256_password`, and the connection has no TLS. The
first login after the account or the server changed (later ones may be answered from the server's cache) encrypts the
password with the server's RSA key. Since version 3.26, `mysql2` no longer fetches that key from the server unasked,
because anyone between client and server could answer with their own key and read the password. `mysql2` is installed by
your project, not by this library, so the error can appear after you update it.

**Fix:**

- Preferred: connect with TLS, through the `ssl` data source option.
- Without TLS, pin the server's key in `extra.serverPublicKey`. It is a PEM string, which you copy from the server
  over a connection you trust (`SHOW STATUS LIKE 'Caching_sha2_password_rsa_public_key'`, or `'Rsa_public_key'` for `sha256_password`):

```typescript
import { readFileSync } from 'node:fs';
import type { DataSourceOptions } from 'typeorm';

export const options: DataSourceOptions = {
    type: 'mysql',
    host: 'db.internal',
    username: 'app',
    password: process.env.DB_PASSWORD,
    database: 'app',
    extra: { serverPublicKey: readFileSync('certs/mysql-public-key.pem', 'utf8') },
};
```

Do not use `extra.allowPublicKeyRetrieval: true` in production. It restores the unverified fetch, so it only fits a local
or test server.

See [Driver options in `extra`](./data-source#driver-options-in-extra).

## Variables from `.env` are ignored

**Cause:** the library reads `process.env` only. It does not load `.env` files.

**Fix:** load the file when the process starts, e.g. `node --env-file=.env ...` or `tsx --env-file=.env ...`, or
load it at the top of your data source file (e.g. with `dotenv`). The environment is read once and cached: in tests,
call `resetEnv()` after you change `process.env`.

See [Environment variables](./data-source#environment-variables).

## `Error: Duplicate seeds: <name>`

**Cause:** two seeders have the same class name. The class name is the seeder's name, so anonymous classes
(`export default class implements Seeder`) can end up with the same name, e.g. `default`.

**Fix:** give each seeder class its own name.

See [Tracking](./seeding#tracking).

## Can I revert seeds?

No. A seeder has only `run()`, no `down()` step, so the library cannot undo what it wrote. Seeders run on every
`seed run` unless tracking is on (`seedTracking: true` or `track = true` on the class). A tracked seeder is recorded
by class name in the `seeds` table and skipped from then on. To run it again, delete its row. To remove the data,
write a migration, or in development drop and create the database (`db drop`, then `db create`).

See [Tracking](./seeding#tracking).
