# NestJS

What a NestJS app with TypeORM needs in production: one configuration for the app and the CLI, migrations which run once
although several replicas start, services which write together or not at all, and a `409` for a duplicate key.

No module has to be registered. The helpers take the `DataSource` which `@nestjs/typeorm` injects.

::: info NOTE
The examples for migrations, transactions and errors are the files of a small app which the test suite runs with NestJS
12 on postgres, mysql and mariadb. The others are not run by it.
:::

## Share the configuration

Put the configuration in a plain function which reads `process.env`, so it works without Nest's dependency injection:

```typescript
// src/database/options.ts
import type { DataSourceOptions } from 'typeorm';
import type { SeederOptions } from 'typeorm-extension';

export function buildDatabaseOptions(): DataSourceOptions & SeederOptions {
    return {
        type: 'postgres',
        host: process.env.DB_HOST,
        port: Number(process.env.DB_PORT ?? 5432),
        username: process.env.DB_USERNAME,
        password: process.env.DB_PASSWORD,
        database: process.env.DB_DATABASE,
        entities: ['src/**/*.entity.ts'],
        migrations: ['src/database/migrations/*.ts'],
        seeds: ['src/database/seeds/*.ts'],
        factories: ['src/database/factories/*.ts'],
    };
}
```

The CLI gets a `data-source.ts` of its own, which the Nest app never imports:

```typescript
// src/database/data-source.ts
import { DataSource } from 'typeorm';
import { buildDatabaseOptions } from './options';

export const dataSource = new DataSource(buildDatabaseOptions());
```

```shell
npx tsx ./node_modules/typeorm-extension/bin/cli.mjs db create -d src/database/data-source.ts
npx tsx ./node_modules/typeorm-extension/bin/cli.mjs seed run -d src/database/data-source.ts
```

## Migrate at startup

With `migrationsRun: true` every replica runs the migrations when it starts, at the same time. Create the data source
yourself instead, and run them under a [lock](../locks#database-lock). The first replica migrates, the others wait and
find nothing left to do:

<<< @/../test/data/nestjs/create-data-source.ts#example{ts} [create-data-source.ts]

Pass it to the module as `dataSourceFactory`:

<<< @/../test/data/nestjs/app.module.ts#example{ts} [app.module.ts]

The lock works on postgres, mysql and mariadb. On another driver, run the migrations in a release step (see
[Deploy](./deploy)).

## Write in one transaction

[`runInTransaction`](../locks#transaction) commits when the callback returns, and rolls back when it throws. Pass its
`manager` to the other services, so their queries belong to the same transaction:

<<< @/../test/data/nestjs/orders.service.ts#example{ts} [orders.service.ts]

<<< @/../test/data/nestjs/payments.service.ts#example{ts} [payments.service.ts]

When the card is declined, neither the order nor the payment is stored. An injected repository
(`@InjectRepository()`) does not take part in the transaction: use `manager.getRepository(Order)` inside the callback.

If you prefer a `@Transactional()` decorator and repositories which join by themselves, look at
[typeorm-transactional](https://github.com/Aliheym/typeorm-transactional) or
[@nestjs-cls/transactional](https://www.npmjs.com/package/@nestjs-cls/transactional).

## Answer a duplicate with 409

A duplicate key is a `500` by default. [`isDatabaseUniqueViolationError`](../errors) recognizes it on every driver:

<<< @/../test/data/nestjs/database-exception.filter.ts#example{ts} [database-exception.filter.ts]

The module above registers the filter with `APP_FILTER`, so it covers every controller.

## Seed

Seed from code once the app has started:

```typescript
// src/app.module.ts
import { Injectable, Module } from '@nestjs/common';
import type { OnApplicationBootstrap } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { runSeeders } from 'typeorm-extension';
import { buildDatabaseOptions } from './database/options';

@Injectable()
export class SeedService implements OnApplicationBootstrap {
    constructor(private readonly dataSource: DataSource) {}

    async onApplicationBootstrap() {
        if (process.env.DB_SEED === 'true') {
            await runSeeders(this.dataSource, { seedTracking: true });
        }
    }
}

@Module({
    imports: [TypeOrmModule.forRootAsync({ useFactory: () => buildDatabaseOptions() })],
    providers: [SeedService],
})
export class AppModule {}
```

In an e2e test, seed the started app the same way: `await runSeeders(app.get(DataSource), { seeds: [OrderSeeder] })`.

## Why it works

- `ConfigService` only exists inside the Nest container, and the CLI runs outside it. A plain function reading
  `process.env` works in both. `typeorm-extension` does not load `.env`, so load it yourself (for example
  `tsx --env-file=.env ...`).
- `runSeeders` reads `seeds` and `factories` from the options of the injected `DataSource`, which
  `@nestjs/typeorm` built from the same function. `seedTracking: true` runs each seeder once per database, so a
  restart does not seed again.
- The paths in `buildDatabaseOptions` point at the sources. On a build, the CLI rewrites all of them to the
  `outDir`, and `runSeeders` rewrites `seeds` and `factories` (see [Running from a build](./production-build)).
  typeorm does not rewrite `entities` and `migrations` inside the Nest app, so give the app compiled paths or classes
  there (for example `autoLoadEntities: true` with `TypeOrmModule.forFeature`).

## Links

- [Data Source](../data-source)
- [CLI](../cli)
- [Locks and transactions](../locks)
- [Errors](../errors)
- [runSeeders](../seeding-api-reference#runseeders)
