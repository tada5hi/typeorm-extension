## [3.7.1](https://github.com/tada5hi/typeorm-extension/compare/v3.7.0...v3.7.1) (2025-04-15)


### Bug Fixes

* isUnique check - use indicies if ownUniques columns are not populated ([7f4aed4](https://github.com/tada5hi/typeorm-extension/commit/7f4aed42f72de4bb40a8540858d9576bfc3c365c))

# [3.7.0](https://github.com/tada5hi/typeorm-extension/compare/v3.6.3...v3.7.0) (2025-02-27)


### Bug Fixes

* **deps:** bump the minorandpatch group across 1 directory with 12 updates ([#1284](https://github.com/tada5hi/typeorm-extension/issues/1284)) ([f32f812](https://github.com/tada5hi/typeorm-extension/commit/f32f812cad3f8f9166c08d183bbc65a65cd05736))


### Features

* add create database  template support for postgres ([#1244](https://github.com/tada5hi/typeorm-extension/issues/1244)) ([d4d66d3](https://github.com/tada5hi/typeorm-extension/commit/d4d66d3eeb4477dcc15eacf2bbf4549f36906c01)), closes [#1226](https://github.com/tada5hi/typeorm-extension/issues/1226)
* **postgres:** allow schema creation for postgres ([#1247](https://github.com/tada5hi/typeorm-extension/issues/1247)) ([986ff58](https://github.com/tada5hi/typeorm-extension/commit/986ff5883865a01c3a57ad742197e08aae80fbc7))

## [4.10.1](https://github.com/tada5hi/typeorm-extension/compare/v4.10.0...v4.10.1) (2026-12-28)


### Bug Fixes

* **deps:** bump codecov/codecov-action from 7.1.1 to 7.2.0 ([#1561](https://github.com/tada5hi/typeorm-extension/issues/1561)) ([0aaaa58](https://github.com/tada5hi/typeorm-extension/commit/0aaaa58ce15bc05cd6cb5a192eaaceecb393b3cb))

## [4.10.0](https://github.com/tada5hi/typeorm-extension/compare/v4.9.0...v4.10.0) (2026-12-27)


### Features

* let runInTransaction abort on any failure, on every driver ([#1555](https://github.com/tada5hi/typeorm-extension/issues/1555)) ([a557d27](https://github.com/tada5hi/typeorm-extension/commit/a557d27110eb8363781ebe0198001b6c38af3653)), refs [#1554](https://github.com/tada5hi/typeorm-extension/issues/1554)


### Bug Fixes

* do not rely on the capture groups of a savepoint statement being set ([#1557](https://github.com/tada5hi/typeorm-extension/issues/1557)) ([3f7356d](https://github.com/tada5hi/typeorm-extension/commit/3f7356d9a358782fd638fe140a05d713a366ce6f))

## [4.9.0](https://github.com/tada5hi/typeorm-extension/compare/v4.8.0...v4.9.0) (2026-12-26)


### Features

* add runInTransaction, reject instead of committing an aborted transaction ([#1547](https://github.com/tada5hi/typeorm-extension/issues/1547)) ([3432e2f](https://github.com/tada5hi/typeorm-extension/commit/3432e2f95b5f2da2098e9228571e3cd83c252f55)), refs [#1542](https://github.com/tada5hi/typeorm-extension/issues/1542)


### Bug Fixes

* **deps:** bump the minorandpatch group across 1 directory with 13 updates ([#1545](https://github.com/tada5hi/typeorm-extension/issues/1545)) ([006b149](https://github.com/tada5hi/typeorm-extension/commit/006b149aacc8e18f7c7267f9fc9d85e22489c527))
* recognise postgres 18 restrict violations and report why mysql closed a connection ([#1546](https://github.com/tada5hi/typeorm-extension/issues/1546)) ([717d2cd](https://github.com/tada5hi/typeorm-extension/commit/717d2cd0be8f4fa416c6d9ef380e00c050e0c667))
* refuse to go on after a deadlock ended the transaction, and report the failure as cause ([#1550](https://github.com/tada5hi/typeorm-extension/issues/1550)) ([4a524e7](https://github.com/tada5hi/typeorm-extension/commit/4a524e7a9edcfd691869f2f86bc2fb3bbc0b2037))

## [4.8.0](https://github.com/tada5hi/typeorm-extension/compare/v4.7.0...v4.8.0) (2026-12-07)


### Features

* accept a DataSource in withDatabaseLock ([#1534](https://github.com/tada5hi/typeorm-extension/issues/1534)) ([1480d7f](https://github.com/tada5hi/typeorm-extension/commit/1480d7fa858fd046c28fcc90f27a20a0a5e5034e))
* add hasDatabase, align checkDatabase with the migration runner ([#1537](https://github.com/tada5hi/typeorm-extension/issues/1537)) ([7b216ad](https://github.com/tada5hi/typeorm-extension/commit/7b216adcc9038f9f511e92472f607d7bd3ee3b4c))
* hand the locked query runner to the withDatabaseLock callback ([6162f47](https://github.com/tada5hi/typeorm-extension/commit/6162f472b7fe2f7aae77bf2d7f38326f15a7da5e))
* remove the rows a cascade would take through the repository, so subscribers fire ([#1536](https://github.com/tada5hi/typeorm-extension/issues/1536)) ([dcc9092](https://github.com/tada5hi/typeorm-extension/commit/dcc90927a72ad294b0d7e0c4f2f6f41428c140e1))


### Bug Fixes

* report a missing better-sqlite3 file as no database in checkDatabase ([d84b5cd](https://github.com/tada5hi/typeorm-extension/commit/d84b5cdaf62b31097cb82de7558fbc1ec7d515fb))

## [4.7.0](https://github.com/tada5hi/typeorm-extension/compare/v4.6.0...v4.7.0) (2026-11-30)


### Features

* generate migrations without the default schema qualifier (schemaQualified option) ([8b204df](https://github.com/tada5hi/typeorm-extension/commit/8b204df7c5f5eee111829621074ec9b62a2cabb2))
* migration runner that plans before it runs, with baselines ([#1522](https://github.com/tada5hi/typeorm-extension/issues/1522)) ([e657a93](https://github.com/tada5hi/typeorm-extension/commit/e657a930c03e08fad573e769d7dfd9bb6993ffaf))


### Bug Fixes

* a set env variable that does not parse no longer falls back to its alias ([8b204df](https://github.com/tada5hi/typeorm-extension/commit/8b204df7c5f5eee111829621074ec9b62a2cabb2))
* **deps:** bump envix to v2, boolean env variables are read case-insensitively and trimmed ([8b204df](https://github.com/tada5hi/typeorm-extension/commit/8b204df7c5f5eee111829621074ec9b62a2cabb2))
* ignore a DB_LOGGING list with an unknown log level ([#1526](https://github.com/tada5hi/typeorm-extension/issues/1526)) ([7c3c921](https://github.com/tada5hi/typeorm-extension/commit/7c3c921c3c36f498751f987292df6095e571943b)), closes [#1524](https://github.com/tada5hi/typeorm-extension/issues/1524)
* read int env variables strictly (5432abc, 0x10 or 1e3 count as unset) ([8b204df](https://github.com/tada5hi/typeorm-extension/commit/8b204df7c5f5eee111829621074ec9b62a2cabb2))

## [4.6.0](https://github.com/tada5hi/typeorm-extension/compare/v4.5.0...v4.6.0) (2026-11-20)


### Features

* export hasRowLock driver predicate ([c63f142](https://github.com/tada5hi/typeorm-extension/commit/c63f142165d41359617426e2aa2392d8aaadb443)), closes [#1496](https://github.com/tada5hi/typeorm-extension/issues/1496)


### Bug Fixes

* accept data-source option and factory exports ([#1510](https://github.com/tada5hi/typeorm-extension/issues/1510)) ([1d8d5c9](https://github.com/tada5hi/typeorm-extension/commit/1d8d5c9967ee13f7a119cf57042acf501625e7b1))
* apply factory params and await promises before saving ([#1509](https://github.com/tada5hi/typeorm-extension/issues/1509)) ([eeaba32](https://github.com/tada5hi/typeorm-extension/commit/eeaba3247cb3c64c2ea9edd398248a37e79bb148))
* follow tsconfig extends and fall back to source paths ([#1511](https://github.com/tada5hi/typeorm-extension/issues/1511)) ([8c61f73](https://github.com/tada5hi/typeorm-extension/commit/8c61f73dc3f4556f318741da8620486bab9a4117))
* keep env globs and data-source file options intact ([#1508](https://github.com/tada5hi/typeorm-extension/issues/1508)) ([aa161cd](https://github.com/tada5hi/typeorm-extension/commit/aa161cd244ccce52b94fc666e7e1abae62d5ec99))
* rename hasRowLock to isRowLockSupported ([c584842](https://github.com/tada5hi/typeorm-extension/commit/c584842e1f32c22cb984dca089cbc352cfed4c3c))
* resolve tsconfig extends parents with the export conditions of tsc ([#1514](https://github.com/tada5hi/typeorm-extension/issues/1514)) ([e2e93d6](https://github.com/tada5hi/typeorm-extension/commit/e2e93d6ccbc3a26148b3d189d73de6245f568176))
* skip unique groups whose columns are all null in isEntityUnique ([#1515](https://github.com/tada5hi/typeorm-extension/issues/1515)) ([a758104](https://github.com/tada5hi/typeorm-extension/commit/a758104ab686e8e9743ff398c14c60b4eafd74a8))

## [4.5.0](https://github.com/tada5hi/typeorm-extension/compare/v4.4.0...v4.5.0) (2026-11-19)


### Features

* add hasEnvDataSourceOptions strict mode and assertEnvDataSourceOptions ([#1493](https://github.com/tada5hi/typeorm-extension/issues/1493)) ([b46328a](https://github.com/tada5hi/typeorm-extension/commit/b46328ac26484102f1d3b73a603a705e9c104acc))
* add readDatabaseErrorCode to read a driver error code as a plain token ([#1492](https://github.com/tada5hi/typeorm-extension/issues/1492)) ([b46328a](https://github.com/tada5hi/typeorm-extension/commit/b46328ac26484102f1d3b73a603a705e9c104acc))


### Bug Fixes

* classify a sqlite RESTRICT foreign key as a foreign key violation ([#1491](https://github.com/tada5hi/typeorm-extension/issues/1491)) ([b46328a](https://github.com/tada5hi/typeorm-extension/commit/b46328ac26484102f1d3b73a603a705e9c104acc))
* end the session when withDatabaseLock fails to release its lock ([#1490](https://github.com/tada5hi/typeorm-extension/issues/1490)) ([b46328a](https://github.com/tada5hi/typeorm-extension/commit/b46328ac26484102f1d3b73a603a705e9c104acc))
* take the driver type only from a DB_URL with a scheme ([b46328a](https://github.com/tada5hi/typeorm-extension/commit/b46328ac26484102f1d3b73a603a705e9c104acc))

## [4.4.0](https://github.com/tada5hi/typeorm-extension/compare/v4.3.0...v4.4.0) (2026-11-15)


### Features

* add withLockedEntity for row-level locked read-modify-write ([#1471](https://github.com/tada5hi/typeorm-extension/issues/1471)) ([d18deba](https://github.com/tada5hi/typeorm-extension/commit/d18deba51b70b4a88ddc35cf11704a7bd3923862))


### Bug Fixes

* **ci:** use available MongoDB 8.0 service image ([#1476](https://github.com/tada5hi/typeorm-extension/issues/1476)) ([efdea96](https://github.com/tada5hi/typeorm-extension/commit/efdea96c1563cde77f8d23edb98efb77fff27c65))
* **deps:** bump tada5hi/monoship from 2 to 2.1.0 ([#1427](https://github.com/tada5hi/typeorm-extension/issues/1427)) ([eefd680](https://github.com/tada5hi/typeorm-extension/commit/eefd6801d527c4fb4af43d311b4045d08ebca115))
* **deps:** bump the minorandpatch group across 1 directory with 10 updates ([#1483](https://github.com/tada5hi/typeorm-extension/issues/1483)) ([d6ae064](https://github.com/tada5hi/typeorm-extension/commit/d6ae06490275a2fac061948a81735ea50502ecd8))
* make checkDatabase safe and usable on cockroachdb and mongodb ([#1486](https://github.com/tada5hi/typeorm-extension/issues/1486)) ([400cf58](https://github.com/tada5hi/typeorm-extension/commit/400cf5857761ecf1f5844b3c9dd4b08b63c4fac6))
* omit COLLATE for plain mysql character set names ([#1485](https://github.com/tada5hi/typeorm-extension/issues/1485)) ([5c9caa3](https://github.com/tada5hi/typeorm-extension/commit/5c9caa35cac0af277fe077c0e6e4381574120512)), closes [#1484](https://github.com/tada5hi/typeorm-extension/issues/1484)

## [4.3.0](https://github.com/tada5hi/typeorm-extension/compare/v4.2.0...v4.3.0) (2026-10-14)


### Features

* classify driver errors across drivers ([#1456](https://github.com/tada5hi/typeorm-extension/issues/1456)) ([7fdd9d2](https://github.com/tada5hi/typeorm-extension/commit/7fdd9d236ebee95e6eb3cf770a5d21171304b558))


### Bug Fixes

* pin mysql/mariadb replication instead of refusing it ([#1467](https://github.com/tada5hi/typeorm-extension/issues/1467)) ([e745511](https://github.com/tada5hi/typeorm-extension/commit/e74551179e98261e5c259b0e42dc9145f8fe507b))

## [4.2.0](https://github.com/tada5hi/typeorm-extension/compare/v4.1.0...v4.2.0) (2026-09-23)


### Features

* add withDatabaseLock, a cross-dialect advisory lock ([#1450](https://github.com/tada5hi/typeorm-extension/issues/1450)) ([c4a7ffa](https://github.com/tada5hi/typeorm-extension/commit/c4a7ffa80b400f696c4fb923d46be7a7905393be))
* **data-source:** pin the database session and the driver to UTC ([#1449](https://github.com/tada5hi/typeorm-extension/issues/1449)) ([4f31971](https://github.com/tada5hi/typeorm-extension/commit/4f31971a8089eea744615f2233de13d26051804e))


### Bug Fixes

* **deps:** bump the minorandpatch group across 1 directory with 16 updates ([#1445](https://github.com/tada5hi/typeorm-extension/issues/1445)) ([b470b2e](https://github.com/tada5hi/typeorm-extension/commit/b470b2ed6b885435887273f1ef0038f532c47b81))

## [4.1.0](https://github.com/tada5hi/typeorm-extension/compare/v4.0.0...v4.1.0) (2026-08-18)


### Features

* generate javascript migration files ([#1434](https://github.com/tada5hi/typeorm-extension/issues/1434)) ([f1805b3](https://github.com/tada5hi/typeorm-extension/commit/f1805b3b9eab8048c224b7be24e12205e71e0440))


### Bug Fixes

* accept findOptions in the database context input types ([dc37957](https://github.com/tada5hi/typeorm-extension/commit/dc37957b59ea723adf1be2cb8f7e6fb181cb535e))

## [4.0.0](https://github.com/tada5hi/typeorm-extension/compare/v4.0.0-beta.3...v4.0.0) (2026-08-11)


### ⚠ BREAKING CHANGES

* **seeder:** the factory callback receives the setMeta() payload as its first argument instead of a Faker instance, and SeederFactory.setLocale() is removed. Import a generator in the factory file and select the locale through its own API, for example "import { fakerDE as faker } from '@faker-js/faker'".
* The query submodule (applyQuery, applyQueryFields, applyQueryFilters, applyQueryRelations, applyQueryPagination, applyQuerySort and their option/output types) is no longer exported. Use @rapiq/typeorm instead.

### Features

* remove query submodule in favor of @rapiq/adapter-typeorm ([#1413](https://github.com/tada5hi/typeorm-extension/issues/1413)) ([bd364fa](https://github.com/tada5hi/typeorm-extension/commit/bd364fae909d09a278b739bc6d28a13bc5b6101e))


### Bug Fixes

* correct and consolidate the entity helpers ([#1430](https://github.com/tada5hi/typeorm-extension/issues/1430)) ([b7ebcc9](https://github.com/tada5hi/typeorm-extension/commit/b7ebcc96a0b665ebda23f60884d7db2df9e08dce))


### Miscellaneous Chores

* graduate the release line to stable 4.0.0 ([3e8deb2](https://github.com/tada5hi/typeorm-extension/commit/3e8deb2a5ed4d10d902894e4121af1f603364afe))


### Code Refactoring

* **seeder:** decouple the factory callback from faker ([#1431](https://github.com/tada5hi/typeorm-extension/issues/1431)) ([94dd012](https://github.com/tada5hi/typeorm-extension/commit/94dd012b42289e7c658c4b34ff72476c6f0f4e2e))

## [4.0.0-beta.3](https://github.com/tada5hi/typeorm-extension/compare/v4.0.0-beta.2...v4.0.0-beta.3) (2026-07-29)


### Bug Fixes

* alter the column in place in changeColumnType ([#1425](https://github.com/tada5hi/typeorm-extension/issues/1425)) ([108f360](https://github.com/tada5hi/typeorm-extension/commit/108f360379072d8f34acd2a72d4b12e1557c82a2))

## [4.0.0-beta.2](https://github.com/tada5hi/typeorm-extension/compare/v4.0.0-beta.1...v4.0.0-beta.2) (2026-07-29)


### Features

* schema drift assertion + guarded repair migration helpers ([#1422](https://github.com/tada5hi/typeorm-extension/issues/1422)) ([ed938e1](https://github.com/tada5hi/typeorm-extension/commit/ed938e131491a9fe085ef238c925d993bbaae4ba))


### Bug Fixes

* **deps:** bump the minorandpatch group across 1 directory with 6 updates ([#1419](https://github.com/tada5hi/typeorm-extension/issues/1419)) ([85325c5](https://github.com/tada5hi/typeorm-extension/commit/85325c566458577fec154412e7871f4d7310fb78))

## [4.0.0-beta.1](https://github.com/tada5hi/typeorm-extension/compare/v4.0.0-beta.0...v4.0.0-beta.1) (2026-07-21)


### ⚠ BREAKING CHANGES

* The unused factoriesLoad property no longer exists on SeederOptions. Remove it from your options objects; factories provided via the factories property (or discovered via env/data-source options) are always loaded.
* new SeederExecutor(dataSource), runSeeder() and runSeeders() no longer register the given data source under the 'default' alias. Call setDataSource() explicitly if other code relies on useDataSource() returning it.
* For better-sqlite3, createDatabase creates the database file itself (previously it only verified the directory was writable), and dropDatabase without ifExist fails on a missing file (previously a silent no-op).
* The driver plumbing exports (createSimple*Connection, executeSimple*Query, buildDriverOptions, createDriver, getCharsetFromDataSourceOptions, getCharacterSetFromDataSourceOptions, DriverOptions) are no longer part of the public API. Use createDatabase/dropDatabase, or implement the IDatabaseConnectionFactory/IDatabaseConnection interfaces for custom connection handling.

### Features

* apply SQL database semantics to the sqlite dialect ([#1404](https://github.com/tada5hi/typeorm-extension/issues/1404)) ([567a92a](https://github.com/tada5hi/typeorm-extension/commit/567a92a6af73ec05a9897e3170bf42bfdaa555ee))
* pure seeder-config resolver + SeederExecutor decomposition ([#1409](https://github.com/tada5hi/typeorm-extension/issues/1409)) ([39d2900](https://github.com/tada5hi/typeorm-extension/commit/39d290007bdd5191b6b84555bbfd358638b07504))


### Bug Fixes

* detect tsx as a just-in-time environment ([#1412](https://github.com/tada5hi/typeorm-extension/issues/1412)) ([5cbacef](https://github.com/tada5hi/typeorm-extension/commit/5cbacef22bf850fe09c0da5e1d794ad157b958b9))
* remove the seeder executor's global data-source registration side effect ([#1406](https://github.com/tada5hi/typeorm-extension/issues/1406)) ([ed21216](https://github.com/tada5hi/typeorm-extension/commit/ed212164f25a78a0b6f577dd40dabf55870a4fc5))


### Code Refactoring

* split database layer into dialect core and connection-factory adapters ([#1401](https://github.com/tada5hi/typeorm-extension/issues/1401)) ([5470a4e](https://github.com/tada5hi/typeorm-extension/commit/5470a4e633e268d84da8968c072ba6494a5e930e)), closes [#1400](https://github.com/tada5hi/typeorm-extension/issues/1400)

## [4.0.0-beta.0](https://github.com/tada5hi/typeorm-extension/compare/v3.9.0...v4.0.0-beta.0) (2026-05-21)


### ⚠ BREAKING CHANGES

* peer/runtime dependency `locter` is bumped to ^3.0.0.
* The CLI command classes (`DatabaseCreateCommand`, `DatabaseDropCommand`, `SeedRunCommand`, `SeedCreateCommand`) are no longer exported from the package entry. Consumers embedding these in a custom yargs pipeline must now compose their own citty (or other) tree. The `yargs` runtime dependency has been removed.
* typeorm peer dependency is now `^1.0.0`. typeorm `0.3.x` is no longer supported — stay on `typeorm-extension` v3 if you need it.
* typeorm-extension is now ESM-only. CJS consumers on Node 22+ can still require('typeorm-extension') thanks to require(esm) support; older Node versions can no longer consume the package. Minimum Node is now 22 (was 20.19). The typeorm-extension-esm binary alias is removed - use typeorm-extension. See docs/guide/migration-guide-v4.md.

### Features

* migrate CLI from yargs to citty ([#1379](https://github.com/tada5hi/typeorm-extension/issues/1379)) ([05cc0fc](https://github.com/tada5hi/typeorm-extension/commit/05cc0fc4745c63acf412768af010cae494dc198f))
* modernize toolchain and ship ESM-only build ([#1373](https://github.com/tada5hi/typeorm-extension/issues/1373)) ([8df2109](https://github.com/tada5hi/typeorm-extension/commit/8df210974338b1abebd6dc3afc6ccc7c7ff218bc))
* support typeorm 1.x and drop 0.3.x peer dep ([#1377](https://github.com/tada5hi/typeorm-extension/issues/1377)) ([b6a29ca](https://github.com/tada5hi/typeorm-extension/commit/b6a29ca644a0bdaf845b25b5f6e7e270001a49dd))
* upgrade locter to v3 and use setModuleLoader for vitest ([27f079b](https://github.com/tada5hi/typeorm-extension/commit/27f079b64436902fc289d0f7d4519300eba5c206))


### Miscellaneous Chores

* release 4.0.0-alpha.0 ([95b8ee4](https://github.com/tada5hi/typeorm-extension/commit/95b8ee4b263c5d733599d1dd26cafda69b3e4384))
* release 4.0.0-beta.0 ([6adf5a0](https://github.com/tada5hi/typeorm-extension/commit/6adf5a06a86cffc13d4d44b099c5f5a370d49eb0))

## [3.9.0](https://github.com/tada5hi/typeorm-extension/compare/v3.8.0...v3.9.0) (2026-02-26)


### Features

* enable to hook in on joinRelation ([#1359](https://github.com/tada5hi/typeorm-extension/issues/1359)) ([bc949f0](https://github.com/tada5hi/typeorm-extension/commit/bc949f02502997eb8eff669fd1cdc89959007af3))


### Bug Fixes

* don't destroy data-source in generateMigration ([c824165](https://github.com/tada5hi/typeorm-extension/commit/c82416579fea2d6cef826df72117dd3c52587c39))

## [3.8.0](https://github.com/tada5hi/typeorm-extension/compare/v3.7.4...v3.8.0) (2026-02-02)


### Features

* load faker on-demand so it is not required ([#1351](https://github.com/tada5hi/typeorm-extension/issues/1351)) ([7a40ba2](https://github.com/tada5hi/typeorm-extension/commit/7a40ba296c4ea21b60db6238f7f1ed46b8fb74e5))


### Bug Fixes

* setting default pagination value if options.maxLimit is set ([08dc50e](https://github.com/tada5hi/typeorm-extension/commit/08dc50ee5a7329792ba0bdf8a884fb54b5d454ba))

## [3.7.4](https://github.com/tada5hi/typeorm-extension/compare/v3.7.3...v3.7.4) (2026-01-30)


### Bug Fixes

* allways apply pagination.maxLimit option ([01022b2](https://github.com/tada5hi/typeorm-extension/commit/01022b2658b561d0a51b782fb762bf9f6d2f28c1))

## [3.7.3](https://github.com/tada5hi/typeorm-extension/compare/v3.7.2...v3.7.3) (2025-12-10)


### Bug Fixes

* allow null type for entityExisting in unique check ([3731139](https://github.com/tada5hi/typeorm-extension/commit/373113909257e704ebe9fb3fc2dd717687050e6b))
* preserve data source options in database operations ([#1347](https://github.com/tada5hi/typeorm-extension/issues/1347)) ([dc771e1](https://github.com/tada5hi/typeorm-extension/commit/dc771e1e43281ebee4dfc842112e39bb28de1f84))

## [3.7.2](https://github.com/tada5hi/typeorm-extension/compare/v3.7.1...v3.7.2) (2025-11-25)


### Bug Fixes

* **deps:** bump locter to v2.1.1 ([b012542](https://github.com/tada5hi/typeorm-extension/commit/b0125424dea537fedc05666dc2f6ddd2cf8cda9f))
* **deps:** bump yargs to v18.0.0 ([6b8e689](https://github.com/tada5hi/typeorm-extension/commit/6b8e68931a32354a79f9a34bcd6992b70cba5f41))
* **deps:** define faker as peer-dependency ([71408c0](https://github.com/tada5hi/typeorm-extension/commit/71408c0796328d699e0f1910f07b38fdc44133ab))

## [3.6.3](https://github.com/tada5hi/typeorm-extension/compare/v3.6.2...v3.6.3) (2024-11-06)


### Bug Fixes

* **deps:** bump locter from 2.1.3 to 2.1.5 ([#1191](https://github.com/tada5hi/typeorm-extension/issues/1191)) ([ee4d5d0](https://github.com/tada5hi/typeorm-extension/commit/ee4d5d0c1dcf990e4b217f370bdc2aeba3f668bb))
* enhance skipRelation check in validate entity join columns fn ([3120433](https://github.com/tada5hi/typeorm-extension/commit/312043389c1309ecd0525b70e4d63596f340e86a))
* validate entity join columns - respect nullable join columns ([ab87659](https://github.com/tada5hi/typeorm-extension/commit/ab8765957b70d6d779216ded66e27f30c387e7d9))

## [3.6.2](https://github.com/tada5hi/typeorm-extension/compare/v3.6.1...v3.6.2) (2024-10-08)


### Bug Fixes

* consider runSchema- & synchronize-option in checkDatabase fn ([b90a127](https://github.com/tada5hi/typeorm-extension/commit/b90a1276e2ac3495249b9935fb20bb74e396c71e))
* **deps:** bump locter from 2.1.0 to 2.1.3 ([#1155](https://github.com/tada5hi/typeorm-extension/issues/1155)) ([48752e7](https://github.com/tada5hi/typeorm-extension/commit/48752e7c2005e7cc99cdf46b460166f2cfdf813d))

## [3.6.1](https://github.com/tada5hi/typeorm-extension/compare/v3.6.0...v3.6.1) (2024-08-11)


### Bug Fixes

* adjust data source cleanup behaviour to jsdoc description ([e27f42e](https://github.com/tada5hi/typeorm-extension/commit/e27f42e620c171c39db8a8e989a9f078fd22b297))
* schema detection in check-database fn ([39dcc92](https://github.com/tada5hi/typeorm-extension/commit/39dcc92e87de61c9082332559af7f2fa76af24df))

# [3.6.0](https://github.com/tada5hi/typeorm-extension/compare/v3.5.1...v3.6.0) (2024-07-27)


### Features

* add experimental entity-{uniqueness,property-names,join-columns} helpers ([#1062](https://github.com/tada5hi/typeorm-extension/issues/1062)) ([9ab61cc](https://github.com/tada5hi/typeorm-extension/commit/9ab61cc76fc1ffa03fe2f11b6f91b23eb01640d7))

## [3.5.1](https://github.com/tada5hi/typeorm-extension/compare/v3.5.0...v3.5.1) (2024-04-09)


### Bug Fixes

* **deps:** bump locter from 2.0.2 to 2.1.0 ([#957](https://github.com/tada5hi/typeorm-extension/issues/957)) ([34d491f](https://github.com/tada5hi/typeorm-extension/commit/34d491f685e80c696bce7a00bda64a1a3c886e87))
* **deps:** bump reflect-metadata from 0.2.1 to 0.2.2 ([#958](https://github.com/tada5hi/typeorm-extension/issues/958)) ([7e8e885](https://github.com/tada5hi/typeorm-extension/commit/7e8e885e6994d6e1bd16e15110be3f0b2df3b941))
* **deps:** bump smob from 1.4.1 to 1.5.0 ([#961](https://github.com/tada5hi/typeorm-extension/issues/961)) ([d14f79a](https://github.com/tada5hi/typeorm-extension/commit/d14f79a10968b5a1006ad81b4d05058134b3cc5d))
* remove extension in typeorm-extension import in seeder template file ([#954](https://github.com/tada5hi/typeorm-extension/issues/954)) ([4ccb4b6](https://github.com/tada5hi/typeorm-extension/commit/4ccb4b6c554f9cf53adc401a1bb44f11cd0101fa))


### Performance Improvements

* opimized seeder-factory save-many fn ([#955](https://github.com/tada5hi/typeorm-extension/issues/955)) ([a4dfce5](https://github.com/tada5hi/typeorm-extension/commit/a4dfce505d300739ddc23c301bc8b85b270cd397))

# [3.5.0](https://github.com/tada5hi/typeorm-extension/compare/v3.4.0...v3.5.0) (2024-02-12)


### Bug Fixes

* **deps:** bump @faker-js/faker from 8.3.1 to 8.4.0 ([#859](https://github.com/tada5hi/typeorm-extension/issues/859)) ([7d505d4](https://github.com/tada5hi/typeorm-extension/commit/7d505d4c2f9db4eb109e62c3d456f5bf1281c57a))
* **deps:** bump @faker-js/faker from 8.4.0 to 8.4.1 ([#885](https://github.com/tada5hi/typeorm-extension/issues/885)) ([e9585f6](https://github.com/tada5hi/typeorm-extension/commit/e9585f6bcb7620a0c53fa62c1bc1090ee07f72d8))
* optimized useEnv singleton fn ([a7f08d1](https://github.com/tada5hi/typeorm-extension/commit/a7f08d147d9bc153a102747c1b90444de59d36a8))


### Features

* use envix for environment management ([883b9d4](https://github.com/tada5hi/typeorm-extension/commit/883b9d4d9779c8807eaf6170642f14fe5f951b59))

## [3.4.1-beta.1](https://github.com/tada5hi/typeorm-extension/compare/v3.4.0...v3.4.1-beta.1) (2024-02-07)


### Bug Fixes

* **deps:** bump @faker-js/faker from 8.3.1 to 8.4.0 ([#859](https://github.com/tada5hi/typeorm-extension/issues/859)) ([7d505d4](https://github.com/tada5hi/typeorm-extension/commit/7d505d4c2f9db4eb109e62c3d456f5bf1281c57a))
* don't export bin path ([3f9708d](https://github.com/tada5hi/typeorm-extension/commit/3f9708d4754d3ba3fa9ff9b954b32870f6565064))

# [3.4.0](https://github.com/tada5hi/typeorm-extension/compare/v3.3.0...v3.4.0) (2024-01-18)


### Bug Fixes

* **deps:** bump locter to v2.0.2 ([4108ee3](https://github.com/tada5hi/typeorm-extension/commit/4108ee3e94d567ca1733b2dd92fedbb6cd5cffb2))
* remove duplicate runtime environment checks ([25db92a](https://github.com/tada5hi/typeorm-extension/commit/25db92a9b21af04ae9132e4a885b5fec0e99dce0))


### Features

* add bin directory as export ([#849](https://github.com/tada5hi/typeorm-extension/issues/849)) ([d0e83e6](https://github.com/tada5hi/typeorm-extension/commit/d0e83e6bc80831f99fc58bdb4279254694944514))
* prioritize seeder track property over global option ([b21bb6f](https://github.com/tada5hi/typeorm-extension/commit/b21bb6f02531c3743df19b1fdfe38e5bb3983948))
* simplify data-source options detection ([328b4f0](https://github.com/tada5hi/typeorm-extension/commit/328b4f065beb8c47096e7f1abd92b5d55e6a24dd))

# [3.4.0-beta.2](https://github.com/tada5hi/typeorm-extension/compare/v3.4.0-beta.1...v3.4.0-beta.2) (2024-01-18)


### Bug Fixes

* remove duplicate runtime environment checks ([25db92a](https://github.com/tada5hi/typeorm-extension/commit/25db92a9b21af04ae9132e4a885b5fec0e99dce0))


### Features

* add bin directory as export ([#849](https://github.com/tada5hi/typeorm-extension/issues/849)) ([d0e83e6](https://github.com/tada5hi/typeorm-extension/commit/d0e83e6bc80831f99fc58bdb4279254694944514))
* prioritize seeder track property over global option ([b21bb6f](https://github.com/tada5hi/typeorm-extension/commit/b21bb6f02531c3743df19b1fdfe38e5bb3983948))

# [3.4.0-beta.1](https://github.com/tada5hi/typeorm-extension/compare/v3.3.0...v3.4.0-beta.1) (2024-01-18)


### Features

* simplify data-source options detection ([328b4f0](https://github.com/tada5hi/typeorm-extension/commit/328b4f065beb8c47096e7f1abd92b5d55e6a24dd))

# [3.3.0](https://github.com/tada5hi/typeorm-extension/compare/v3.2.0...v3.3.0) (2024-01-11)


### Bug Fixes

* **deps:** bump locter from 1.2.3 to 1.3.0 ([#826](https://github.com/tada5hi/typeorm-extension/issues/826)) ([00cb9c7](https://github.com/tada5hi/typeorm-extension/commit/00cb9c755acfddb630ae91c3e65e362b0eb52ef8))
* **deps:** bump reflect-metadata from 0.1.13 to 0.2.1 ([#825](https://github.com/tada5hi/typeorm-extension/issues/825)) ([1805a49](https://github.com/tada5hi/typeorm-extension/commit/1805a49fc8f681c1e920156aca47eea679be44fa))
* merging data-source options ([#829](https://github.com/tada5hi/typeorm-extension/issues/829)) ([1d0261a](https://github.com/tada5hi/typeorm-extension/commit/1d0261a8696b0e4f0c723b5fd35bc218c700819b)), closes [#782](https://github.com/tada5hi/typeorm-extension/issues/782) [#779](https://github.com/tada5hi/typeorm-extension/issues/779) [#776](https://github.com/tada5hi/typeorm-extension/issues/776)


### Features

* bump version ([94e6668](https://github.com/tada5hi/typeorm-extension/commit/94e6668ec7baa3799f1f67d2dcc3d9ced6ac594b))

# [3.2.0](https://github.com/tada5hi/typeorm-extension/compare/v3.1.1...v3.2.0) (2023-11-25)


### Bug Fixes

* **deps:** bump @faker-js/faker from 8.2.0 to 8.3.1 ([#782](https://github.com/tada5hi/typeorm-extension/issues/782)) ([fa7a114](https://github.com/tada5hi/typeorm-extension/commit/fa7a114d7508e635377fbf7c19bd9cfbaaf4ab05))
* **deps:** bump locter from 1.2.2 to 1.2.3 ([#779](https://github.com/tada5hi/typeorm-extension/issues/779)) ([e89daea](https://github.com/tada5hi/typeorm-extension/commit/e89daeab5bd2c0d08ee2503dc259b7e601d790c1))


### Features

* seeder with non default export ([#776](https://github.com/tada5hi/typeorm-extension/issues/776)) ([e1fe651](https://github.com/tada5hi/typeorm-extension/commit/e1fe651397b9f217ca5321db407aca255e5ae5ad))

## [3.1.1](https://github.com/tada5hi/typeorm-extension/compare/v3.1.0...v3.1.1) (2023-10-24)


### Bug Fixes

* multiple shebangs in cli entrypoint ([c227c66](https://github.com/tada5hi/typeorm-extension/commit/c227c664cd6fb80c193f8e3e2e33d31b7c80d6a0))

# [3.1.0](https://github.com/tada5hi/typeorm-extension/compare/v3.0.2...v3.1.0) (2023-10-21)


### Bug Fixes

* **deps:** bump @faker-js/faker from 8.0.2 to 8.2.0 ([#734](https://github.com/tada5hi/typeorm-extension/issues/734)) ([f3e5054](https://github.com/tada5hi/typeorm-extension/commit/f3e5054485c3568e0ff712c34326de0ac467b3a8))
* **deps:** bump smob from 1.4.0 to 1.4.1 ([#732](https://github.com/tada5hi/typeorm-extension/issues/732)) ([fb71fae](https://github.com/tada5hi/typeorm-extension/commit/fb71fae38ace23558c482cb1d3d8027b94adb65a))


### Features

* async data-source exports ([a2cdb9d](https://github.com/tada5hi/typeorm-extension/commit/a2cdb9d27c3e6f1d451286d20db626cce2f101f4))

## [3.0.2](https://github.com/tada5hi/typeorm-extension/compare/v3.0.1...v3.0.2) (2023-09-15)


### Bug Fixes

* **deps:** bump locter from 1.2.1 to 1.2.2 ([#687](https://github.com/tada5hi/typeorm-extension/issues/687)) ([3c26fdd](https://github.com/tada5hi/typeorm-extension/commit/3c26fdd1d8ae9c67e485783a9fcb4a449a55c911))

## [3.0.1](https://github.com/tada5hi/typeorm-extension/compare/v3.0.0...v3.0.1) (2023-07-27)


### Bug Fixes

* export seeder entity ([4f728fd](https://github.com/tada5hi/typeorm-extension/commit/4f728fd1c302ace11b5940cb868241140186449c))
* **seeder:** ensure SeederExecutor properly sort seed file on fileName ([#642](https://github.com/tada5hi/typeorm-extension/issues/642)) ([a9c4f92](https://github.com/tada5hi/typeorm-extension/commit/a9c4f9219ee768ea13bb85dd1425c18c9cfd9fcd))

# [3.0.0](https://github.com/tada5hi/typeorm-extension/compare/v2.8.1...v3.0.0) (2023-07-25)


### Bug Fixes

* adjust build action to cache bin and dist dir ([9afa905](https://github.com/tada5hi/typeorm-extension/commit/9afa9053b58de5736299f86aafd5054f7baff5ce))
* adjust runSeeder(s) method to use seeder executor ([3f55d49](https://github.com/tada5hi/typeorm-extension/commit/3f55d4919d23b75d0f2cb0d62958feafd25db597))
* align cli options with README ([4f3432c](https://github.com/tada5hi/typeorm-extension/commit/4f3432c2d18197c74de4579e83ac02ba3372e7da))
* circular dependencies ([23b8d6c](https://github.com/tada5hi/typeorm-extension/commit/23b8d6c2c08ecb00358aae5276ff93ee9911a063))
* circular dependencies between seder and data-source-options ([c5d1d09](https://github.com/tada5hi/typeorm-extension/commit/c5d1d09ec2a0903d1257599b61ba609b76921171))
* cleanup file path adjustment ([01332c5](https://github.com/tada5hi/typeorm-extension/commit/01332c5f3b645c194d71b11639781e8b8d45c650))
* **deps:** bump locter from 1.1.2 to 1.1.3 ([#633](https://github.com/tada5hi/typeorm-extension/issues/633)) ([90ce900](https://github.com/tada5hi/typeorm-extension/commit/90ce9006896901c05a140785d0e56b290e24a965))
* **deps:** bump locter from 1.2.0 to 1.2.1 ([#637](https://github.com/tada5hi/typeorm-extension/issues/637)) ([47ffdac](https://github.com/tada5hi/typeorm-extension/commit/47ffdacce6b3d237ea8d4368a9ab625e4f32259a))
* **deps:** bump rapiq from 0.8.1 to 0.9.0 ([#618](https://github.com/tada5hi/typeorm-extension/issues/618)) ([e2d9d1b](https://github.com/tada5hi/typeorm-extension/commit/e2d9d1bbbc7b018c735039ca2b11ead48acce570))
* include bin directory in package-json file list ([327ce47](https://github.com/tada5hi/typeorm-extension/commit/327ce47416df15f22406a5f69250f80feecf45db))
* keepÃ bin directory + updated .gitignore ([58aebad](https://github.com/tada5hi/typeorm-extension/commit/58aebad44982969eb14c905a601537204741baa5))
* logging of seed file name on creation ([8bb0ec5](https://github.com/tada5hi/typeorm-extension/commit/8bb0ec55eb838ed595fed4b8a67ea2651b5da8e1))
* minor cleanup ([8773e02](https://github.com/tada5hi/typeorm-extension/commit/8773e028ba9c046f13d714d9b705bfd4a6e413a3))
* only track one time seeder ([8edf6cf](https://github.com/tada5hi/typeorm-extension/commit/8edf6cf082ea0da8deb3ebd0b7e7dd4cf18e9151))
* preserve bin/cli.{mjs,cjs} for publishing ([7b175e9](https://github.com/tada5hi/typeorm-extension/commit/7b175e92bd8db5b71d07d279d2fbc76dc0c4a03e))
* rename seeder property oneTimeOnly to track + global seedTracking option ([b8c4b35](https://github.com/tada5hi/typeorm-extension/commit/b8c4b355b4872479e716d24d9eed56527e2d3cb2))
* resolve seeder/factory file patterns & paths relative to root directory ([622aec9](https://github.com/tada5hi/typeorm-extension/commit/622aec9b77de999c8b22b26a1336bbf47f7076c0))
* seeds without timestamp should be considered older ([f511978](https://github.com/tada5hi/typeorm-extension/commit/f511978cf23e5d02eb949710471d282b48d79bab))
* yargs import for esm cli entry-point ([3d46dff](https://github.com/tada5hi/typeorm-extension/commit/3d46dffc5a4dbfa95ecb77b84149352299519cfa))


### Features

* allow setting (faker) locale for seeder factories ([5387d44](https://github.com/tada5hi/typeorm-extension/commit/5387d4422efe0768e81312091f4f162d2fc6b734))
* explicit seed execution, comparison by file-name/path ([61de8dd](https://github.com/tada5hi/typeorm-extension/commit/61de8dd4e6a27782191f22a65e1881747f95f353))
* generate cli entry point for cjs/esm ([0cc73b6](https://github.com/tada5hi/typeorm-extension/commit/0cc73b608f9782da25db89e1f6786e964a7cbcd3))
* implemented seed:craete cli command + adjusted seed run command ([7cc56bc](https://github.com/tada5hi/typeorm-extension/commit/7cc56bcc30179497f451b5069fe3690696d511de))
* only create seeder table if trackable seed found or global flag is set ([379c296](https://github.com/tada5hi/typeorm-extension/commit/379c29677bd8541407bfd5ef60b3b35d3b58d40a))
* option to execute seeds only once ([5f6d98f](https://github.com/tada5hi/typeorm-extension/commit/5f6d98f0e2b6c8935a1b5d1177b6563950009863))
* refactor and optimized file path modification ([5bdfd0a](https://github.com/tada5hi/typeorm-extension/commit/5bdfd0a09e216662947f733f4e432ccfaf7047f7))
* refactored cli options + enhanced commands ([637250b](https://github.com/tada5hi/typeorm-extension/commit/637250be1e760fb10cd791ebfa30cc5dcf12d7d6))
* remove legacy data-source options building ([6cb4d77](https://github.com/tada5hi/typeorm-extension/commit/6cb4d775e1684ec395b03be6ab96e46f73e165f6))
* use rollup and swc to create bundles for cjs & esm ([46016e8](https://github.com/tada5hi/typeorm-extension/commit/46016e83afb9bfb7731f113aea298b9d16fad9fe))


### BREAKING CHANGES

* public api changed
* ormconfig no longer supported
* CLI path changed

# [3.0.0-alpha.9](https://github.com/tada5hi/typeorm-extension/compare/v3.0.0-alpha.8...v3.0.0-alpha.9) (2023-07-22)


### Bug Fixes

* logging of seed file name on creation ([8bb0ec5](https://github.com/tada5hi/typeorm-extension/commit/8bb0ec55eb838ed595fed4b8a67ea2651b5da8e1))
* resolve seeder/factory file patterns & paths relative to root directory ([622aec9](https://github.com/tada5hi/typeorm-extension/commit/622aec9b77de999c8b22b26a1336bbf47f7076c0))


### Features

* explicit seed execution, comparison by file-name/path ([61de8dd](https://github.com/tada5hi/typeorm-extension/commit/61de8dd4e6a27782191f22a65e1881747f95f353))
* refactor and optimized file path modification ([5bdfd0a](https://github.com/tada5hi/typeorm-extension/commit/5bdfd0a09e216662947f733f4e432ccfaf7047f7))


### BREAKING CHANGES

* public api changed

# [3.0.0-alpha.8](https://github.com/tada5hi/typeorm-extension/compare/v3.0.0-alpha.7...v3.0.0-alpha.8) (2023-07-21)


### Bug Fixes

* align cli options with README ([4f3432c](https://github.com/tada5hi/typeorm-extension/commit/4f3432c2d18197c74de4579e83ac02ba3372e7da))
* **deps:** bump locter from 1.1.2 to 1.1.3 ([#633](https://github.com/tada5hi/typeorm-extension/issues/633)) ([90ce900](https://github.com/tada5hi/typeorm-extension/commit/90ce9006896901c05a140785d0e56b290e24a965))
* rename seeder property oneTimeOnly to track + global seedTracking option ([b8c4b35](https://github.com/tada5hi/typeorm-extension/commit/b8c4b355b4872479e716d24d9eed56527e2d3cb2))


### Features

* implemented seed:craete cli command + adjusted seed run command ([7cc56bc](https://github.com/tada5hi/typeorm-extension/commit/7cc56bcc30179497f451b5069fe3690696d511de))
* refactored cli options + enhanced commands ([637250b](https://github.com/tada5hi/typeorm-extension/commit/637250be1e760fb10cd791ebfa30cc5dcf12d7d6))

# [3.0.0-alpha.7](https://github.com/tada5hi/typeorm-extension/compare/v3.0.0-alpha.6...v3.0.0-alpha.7) (2023-07-20)


### Bug Fixes

* circular dependencies ([23b8d6c](https://github.com/tada5hi/typeorm-extension/commit/23b8d6c2c08ecb00358aae5276ff93ee9911a063))
* cleanup file path adjustment ([01332c5](https://github.com/tada5hi/typeorm-extension/commit/01332c5f3b645c194d71b11639781e8b8d45c650))

# [3.0.0-alpha.6](https://github.com/tada5hi/typeorm-extension/compare/v3.0.0-alpha.5...v3.0.0-alpha.6) (2023-07-16)


### Bug Fixes

* adjust runSeeder(s) method to use seeder executor ([3f55d49](https://github.com/tada5hi/typeorm-extension/commit/3f55d4919d23b75d0f2cb0d62958feafd25db597))
* **deps:** bump rapiq from 0.8.1 to 0.9.0 ([#618](https://github.com/tada5hi/typeorm-extension/issues/618)) ([e2d9d1b](https://github.com/tada5hi/typeorm-extension/commit/e2d9d1bbbc7b018c735039ca2b11ead48acce570))
* only track one time seeder ([8edf6cf](https://github.com/tada5hi/typeorm-extension/commit/8edf6cf082ea0da8deb3ebd0b7e7dd4cf18e9151))
* seeds without timestamp should be considered older ([f511978](https://github.com/tada5hi/typeorm-extension/commit/f511978cf23e5d02eb949710471d282b48d79bab))


### Features

* allow setting (faker) locale for seeder factories ([5387d44](https://github.com/tada5hi/typeorm-extension/commit/5387d4422efe0768e81312091f4f162d2fc6b734))
* option to execute seeds only once ([5f6d98f](https://github.com/tada5hi/typeorm-extension/commit/5f6d98f0e2b6c8935a1b5d1177b6563950009863))

# [3.0.0-alpha.5](https://github.com/tada5hi/typeorm-extension/compare/v3.0.0-alpha.4...v3.0.0-alpha.5) (2023-05-29)


### Bug Fixes

* adjust build action to cache bin and dist dir ([9afa905](https://github.com/tada5hi/typeorm-extension/commit/9afa9053b58de5736299f86aafd5054f7baff5ce))

# [3.0.0-alpha.4](https://github.com/tada5hi/typeorm-extension/compare/v3.0.0-alpha.3...v3.0.0-alpha.4) (2023-05-29)


### Bug Fixes

* preserve bin/cli.{mjs,cjs} for publishing ([7b175e9](https://github.com/tada5hi/typeorm-extension/commit/7b175e92bd8db5b71d07d279d2fbc76dc0c4a03e))

# [3.0.0-alpha.3](https://github.com/tada5hi/typeorm-extension/compare/v3.0.0-alpha.2...v3.0.0-alpha.3) (2023-05-29)


### Bug Fixes

* keepÃ bin directory + updated .gitignore ([58aebad](https://github.com/tada5hi/typeorm-extension/commit/58aebad44982969eb14c905a601537204741baa5))

# [3.0.0-alpha.2](https://github.com/tada5hi/typeorm-extension/compare/v3.0.0-alpha.1...v3.0.0-alpha.2) (2023-05-29)


### Bug Fixes

* include bin directory in package-json file list ([327ce47](https://github.com/tada5hi/typeorm-extension/commit/327ce47416df15f22406a5f69250f80feecf45db))

# [3.0.0-alpha.1](https://github.com/tada5hi/typeorm-extension/compare/v2.8.1...v3.0.0-alpha.1) (2023-05-29)


### Bug Fixes

* circular dependencies between seder and data-source-options ([c5d1d09](https://github.com/tada5hi/typeorm-extension/commit/c5d1d09ec2a0903d1257599b61ba609b76921171))
* yargs import for esm cli entry-point ([3d46dff](https://github.com/tada5hi/typeorm-extension/commit/3d46dffc5a4dbfa95ecb77b84149352299519cfa))


### Features

* generate cli entry point for cjs/esm ([0cc73b6](https://github.com/tada5hi/typeorm-extension/commit/0cc73b608f9782da25db89e1f6786e964a7cbcd3))
* remove legacy data-source options building ([6cb4d77](https://github.com/tada5hi/typeorm-extension/commit/6cb4d775e1684ec395b03be6ab96e46f73e165f6))
* use rollup and swc to create bundles for cjs & esm ([46016e8](https://github.com/tada5hi/typeorm-extension/commit/46016e83afb9bfb7731f113aea298b9d16fad9fe))


### BREAKING CHANGES

* ormconfig no longer supported
* CLI path changed

## [2.8.1](https://github.com/tada5hi/typeorm-extension/compare/v2.8.0...v2.8.1) (2023-05-29)


### Bug Fixes

* **deps:** bump @faker-js/faker from 7.6.0 to 8.0.2 ([#589](https://github.com/tada5hi/typeorm-extension/issues/589)) ([1cc418b](https://github.com/tada5hi/typeorm-extension/commit/1cc418b6f403c11580b93faa96e098f939a16822))
* **deps:** bump rapiq from 0.8.0 to 0.8.1 ([#590](https://github.com/tada5hi/typeorm-extension/issues/590)) ([ae669c8](https://github.com/tada5hi/typeorm-extension/commit/ae669c8b4c9b5666d94b350a49772895e1e41ae8))
* **deps:** bump smob from 1.0.0 to 1.4.0 ([#588](https://github.com/tada5hi/typeorm-extension/issues/588)) ([7b0d094](https://github.com/tada5hi/typeorm-extension/commit/7b0d094f8c6da754397ab7367d4836242b43dda6))

## v2.8.0

[compare changes](https://github.com/tada5hi/typeorm-extension/compare/v2.7.0...v2.8.0)


### 🚀 Enhancements

  - Sort by filename when using seed pattern ([#546](https://github.com/tada5hi/typeorm-extension/pull/546))

### 🩹 Fixes

  - **deps:** Bump yargs from 17.7.1 to 17.7.2 ([#554](https://github.com/tada5hi/typeorm-extension/pull/554))

### 📦 Build

  - **deps-dev:** Bump typeorm from 0.3.12 to 0.3.13 ([#534](https://github.com/tada5hi/typeorm-extension/pull/534))
  - **deps-dev:** Bump @tada5hi/commitlint-config from 1.0.0 to 1.0.1 ([#530](https://github.com/tada5hi/typeorm-extension/pull/530))
  - **deps:** Bump codecov/codecov-action from 3.1.1 to 3.1.3 ([#547](https://github.com/tada5hi/typeorm-extension/pull/547))
  - **deps-dev:** Bump better-sqlite3 from 8.2.0 to 8.3.0 ([#535](https://github.com/tada5hi/typeorm-extension/pull/535))
  - **deps-dev:** Bump eslint from 8.36.0 to 8.38.0 ([#537](https://github.com/tada5hi/typeorm-extension/pull/537))
  - **deps-dev:** Bump vitepress from 1.0.0-alpha.64 to 1.0.0-alpha.73 ([#545](https://github.com/tada5hi/typeorm-extension/pull/545))
  - **deps-dev:** Bump changelogen from 0.5.2 to 0.5.3 ([#549](https://github.com/tada5hi/typeorm-extension/pull/549))
  - **deps-dev:** Bump eslint from 8.38.0 to 8.39.0 ([#550](https://github.com/tada5hi/typeorm-extension/pull/550))
  - **deps-dev:** Bump @types/node from 18.15.11 to 18.16.0 ([#548](https://github.com/tada5hi/typeorm-extension/pull/548))
  - **deps-dev:** Bump vitepress from 1.0.0-alpha.73 to 1.0.0-alpha.74 ([#551](https://github.com/tada5hi/typeorm-extension/pull/551))
  - **deps-dev:** Bump @types/node from 18.16.0 to 18.16.2 ([#553](https://github.com/tada5hi/typeorm-extension/pull/553))
  - **deps-dev:** Bump @types/node from 18.16.2 to 18.16.3 ([#556](https://github.com/tada5hi/typeorm-extension/pull/556))
  - **deps-dev:** Bump typeorm to v0.3.15 ([33c34b1](https://github.com/tada5hi/typeorm-extension/commit/33c34b1))
  - **deps-dev:** Remove semantic release dependency ([5b9047e](https://github.com/tada5hi/typeorm-extension/commit/5b9047e))

### ✅ Tests

  - Fix file-path sort test for windows os ([30971e3](https://github.com/tada5hi/typeorm-extension/commit/30971e3))

### ❤️  Contributors

- Tada5hi <peter.placzek1996@gmail.com>
- LuisK Ruiz

## v2.7.0

[compare changes](https://github.com/tada5hi/typeorm-extension/compare/v2.6.2...v2.7.0)


### 🚀 Enhancements

  - Prepare & extend env reading for env data-source otions reading ([c3a401c](https://github.com/tada5hi/typeorm-extension/commit/c3a401c))
  - Experimental read env data-source options and merge them with file based options ([e5c4e1b](https://github.com/tada5hi/typeorm-extension/commit/e5c4e1b))
  - Add extra utility to merge data-source options ([df5637c](https://github.com/tada5hi/typeorm-extension/commit/df5637c))

### 🩹 Fixes

  - **deps:** Bump locter from 1.0.10 to 1.1.0 ([#523](https://github.com/tada5hi/typeorm-extension/pull/523))
  - Export env sub module ([fc9090d](https://github.com/tada5hi/typeorm-extension/commit/fc9090d))

### 📦 Build

  - Replaced semantic-release with changelogen for release management ([66e3997](https://github.com/tada5hi/typeorm-extension/commit/66e3997))
  - **deps-dev:** Bump vitepress from 1.0.0-alpha.61 to 1.0.0-alpha.64 ([#529](https://github.com/tada5hi/typeorm-extension/pull/529))
  - **deps-dev:** Bump @tada5hi/eslint-config-typescript ([#526](https://github.com/tada5hi/typeorm-extension/pull/526))
  - **deps-dev:** Bump @types/yargs from 17.0.22 to 17.0.24 ([#527](https://github.com/tada5hi/typeorm-extension/pull/527))
  - **deps-dev:** Bump @types/node from 18.15.7 to 18.15.11 ([#528](https://github.com/tada5hi/typeorm-extension/pull/528))

### ❤️  Contributors

- Tada5hi <peter.placzek1996@gmail.com>

## [2.6.2](https://github.com/tada5hi/typeorm-extension/compare/v2.6.1...v2.6.2) (2023-03-25)


### Bug Fixes

* typo in mongo-db connection creation ([f828f26](https://github.com/tada5hi/typeorm-extension/commit/f828f26634616b7110c3ba075262ad18be82a873))

## [2.6.1](https://github.com/tada5hi/typeorm-extension/compare/v2.6.0...v2.6.1) (2023-03-25)


### Bug Fixes

* **deps:** bump locter from 1.0.9 to 1.0.10 ([#512](https://github.com/tada5hi/typeorm-extension/issues/512)) ([a4ef42d](https://github.com/tada5hi/typeorm-extension/commit/a4ef42d5f6651f2c5a3b831af769cc47b69cf961))

# [2.6.0](https://github.com/tada5hi/typeorm-extension/compare/v2.5.4...v2.6.0) (2023-03-25)


### Features

* add generate migraiton helper utility ([c9e3736](https://github.com/tada5hi/typeorm-extension/commit/c9e37362eb9a75b95525c68e5dbf941d8641b8af))
* add mongodb driver support ([5ef4d74](https://github.com/tada5hi/typeorm-extension/commit/5ef4d74e4e35db01a20984f4f36ed4d7f0e387ca))
* better env variable(s) handling ([fea6bf7](https://github.com/tada5hi/typeorm-extension/commit/fea6bf7c015f20a419f3d2354c38c701b10e1cf4))

## [2.5.4](https://github.com/tada5hi/typeorm-extension/compare/v2.5.3...v2.5.4) (2023-03-13)


### Bug Fixes

* use of default export for data-source search ([66eddf0](https://github.com/tada5hi/typeorm-extension/commit/66eddf036a2b2f2ea1b100d2d08de994c37dd6ab))

## [2.5.3](https://github.com/tada5hi/typeorm-extension/compare/v2.5.2...v2.5.3) (2023-03-13)


### Bug Fixes

* **deps:** bump locter to v1.0.9 ([ce0abc0](https://github.com/tada5hi/typeorm-extension/commit/ce0abc077a21b779cc889a18ddd26244c2fd44f2))
* **deps:** bump yargs from 17.6.2 to 17.7.1 ([#492](https://github.com/tada5hi/typeorm-extension/issues/492)) ([0850571](https://github.com/tada5hi/typeorm-extension/commit/085057174260f09a2b72ef3d7da2005bca31f51d))
* safer strategy for replacing windows separator ([8839b57](https://github.com/tada5hi/typeorm-extension/commit/8839b57319efd5966e67b6d4986bf582ddb99ed0))

## [2.5.2](https://github.com/tada5hi/typeorm-extension/compare/v2.5.1...v2.5.2) (2023-02-16)


### Bug Fixes

* more secure path extension replacement ([51f2056](https://github.com/tada5hi/typeorm-extension/commit/51f2056c899ac3023cd15893b9b8642f0ea50c74))

## [2.5.1](https://github.com/tada5hi/typeorm-extension/compare/v2.5.0...v2.5.1) (2023-02-16)


### Bug Fixes

* enhance path replacement for ts -> js ([dd141ab](https://github.com/tada5hi/typeorm-extension/commit/dd141ab216940a3564d947866de2e3968fe2fa4a))
* minor enhancements  for path replacing + enhanced find operation ([17160ea](https://github.com/tada5hi/typeorm-extension/commit/17160ea532d871f60e53355c95e3ddad253a65fe))

# [2.5.0](https://github.com/tada5hi/typeorm-extension/compare/v2.4.2...v2.5.0) (2023-02-15)


### Bug Fixes

* **deps:** bump rapiq, better-sqlite(dev) & typeorm(dev) ([acff4f7](https://github.com/tada5hi/typeorm-extension/commit/acff4f74875bf565ceedb4f34c8b304d8646331c))


### Features

* lazy transpiling of seeder-/data-source-files ([5d092ad](https://github.com/tada5hi/typeorm-extension/commit/5d092ad9ed8e83f2c53a82c67b7b9e907a9a3e0a))
* stricter typescript rules ([64a2868](https://github.com/tada5hi/typeorm-extension/commit/64a286861da49f6d6893c8c19c6ef18f7a02916d))

## [2.4.2](https://github.com/tada5hi/typeorm-extension/compare/v2.4.1...v2.4.2) (2023-01-17)


### Bug Fixes

* **deps:** bump locter from 0.6.1 to 0.7.0 ([bb0d2fa](https://github.com/tada5hi/typeorm-extension/commit/bb0d2fac3a7f6de19fde323f0907b10716741c53))
* **deps:** bump rapiq from 0.6.2 to 0.6.3 ([#438](https://github.com/tada5hi/typeorm-extension/issues/438)) ([d2d4919](https://github.com/tada5hi/typeorm-extension/commit/d2d49195bc16e5b79c133d8740b6e08f94e91138))
* generic type for seeder meta ([f82c655](https://github.com/tada5hi/typeorm-extension/commit/f82c65505fb9e8ee48a81e1d55c9504795116274))

## [2.4.1](https://github.com/tada5hi/typeorm-extension/compare/v2.4.0...v2.4.1) (2022-12-28)


### Bug Fixes

* **deps:** bump locter from 0.6.0 to 0.6.1 ([79f44bf](https://github.com/tada5hi/typeorm-extension/commit/79f44bf46c6013285d0c0c45b281d13425f7047f))
* **deps:** bump rapiq from 0.6.1 to 0.6.2 ([1c941a1](https://github.com/tada5hi/typeorm-extension/commit/1c941a19cf4b11cf449d71d12bb2ebba35ae305b))

# [2.4.0](https://github.com/tada5hi/typeorm-extension/compare/v2.3.1...v2.4.0) (2022-12-16)


### Features

* run migrations with specified transaction mode ([3e7f9a5](https://github.com/tada5hi/typeorm-extension/commit/3e7f9a58424a9ee57d3ba50c2b8beb25ebd045c4))

## [2.3.1](https://github.com/tada5hi/typeorm-extension/compare/v2.3.0...v2.3.1) (2022-12-09)


### Bug Fixes

* **deps:** bump locter from 0.5.1 to 0.6.0 ([8f12f18](https://github.com/tada5hi/typeorm-extension/commit/8f12f1890f6b1e723d7e66379e05caabead37540))
* **deps:** bump rapiq from 0.6.0 to 0.6.1 ([f15a95e](https://github.com/tada5hi/typeorm-extension/commit/f15a95efa17165cd8b6d78f94fc2ff4cb7966881))
* pending migrations check ([532cd2f](https://github.com/tada5hi/typeorm-extension/commit/532cd2f5cd54e47842fa0b1fb88d7f9bd5ac3913))

# [2.3.0](https://github.com/tada5hi/typeorm-extension/compare/v2.2.13...v2.3.0) (2022-11-27)


### Features

* add check-database utility fn ([706e044](https://github.com/tada5hi/typeorm-extension/commit/706e044571b751bdf2c31dc9bace9deec6b4689a))
* allow null value in query filter list ([949124c](https://github.com/tada5hi/typeorm-extension/commit/949124cbfaabe5b81db56883e2106b71b7be0a52))

## [2.2.13](https://github.com/tada5hi/typeorm-extension/compare/v2.2.12...v2.2.13) (2022-11-16)


### Bug Fixes

* typo in apply-query check ([df79051](https://github.com/tada5hi/typeorm-extension/commit/df79051ad6485948d9683916c94f4640fe39e7c4))

## [2.2.12](https://github.com/tada5hi/typeorm-extension/compare/v2.2.11...v2.2.12) (2022-11-06)


### Bug Fixes

* **deps:** bump yargs from 17.6.0 to 17.6.2 ([b76eeac](https://github.com/tada5hi/typeorm-extension/commit/b76eeacbc2907352870f021032c71305bbf6c01c))

## [2.2.11](https://github.com/tada5hi/typeorm-extension/compare/v2.2.10...v2.2.11) (2022-10-28)


### Bug Fixes

* only apply query parameter if options are defined ([49b1d0a](https://github.com/tada5hi/typeorm-extension/commit/49b1d0afb9e290ef86f2a8209f234e514ffebbd5))

## [2.2.10](https://github.com/tada5hi/typeorm-extension/compare/v2.2.9...v2.2.10) (2022-10-27)


### Bug Fixes

* **deps:** bump rapiq from 0.3.1 to 0.3.2 ([dd0fc55](https://github.com/tada5hi/typeorm-extension/commit/dd0fc554f47c815f47fd00ae6d3c64550b26d502))

## [2.2.9](https://github.com/tada5hi/typeorm-extension/compare/v2.2.8...v2.2.9) (2022-10-26)


### Bug Fixes

* **deps:** bump rapiq from 0.0.6 to 0.3.1 ([b78dfe8](https://github.com/tada5hi/typeorm-extension/commit/b78dfe8941cc3e33399ef04a7ce6d76d7b94a96a))

## [2.2.8](https://github.com/tada5hi/typeorm-extension/compare/v2.2.7...v2.2.8) (2022-10-21)


### Bug Fixes

* param order in apply-query-parse-output ([4fff8cd](https://github.com/tada5hi/typeorm-extension/commit/4fff8cdb756272aa3bf2765499595d213ec7f71c))

## [2.2.7](https://github.com/tada5hi/typeorm-extension/compare/v2.2.6...v2.2.7) (2022-10-21)


### Bug Fixes

* add apply-query function + cleaned up query sub-module ([247fa0a](https://github.com/tada5hi/typeorm-extension/commit/247fa0ae5a4a075818239501e4d96f4bcf9eb401))

## [2.2.6](https://github.com/tada5hi/typeorm-extension/compare/v2.2.5...v2.2.6) (2022-10-20)


### Bug Fixes

* apply-sort should rely on apply-query-sort ([dc7f713](https://github.com/tada5hi/typeorm-extension/commit/dc7f713899032eafbda19de9dfeba936c020a1d3))

## [2.2.5](https://github.com/tada5hi/typeorm-extension/compare/v2.2.4...v2.2.5) (2022-10-20)


### Bug Fixes

* updated rapiq to v0.2.6 ([2220d4d](https://github.com/tada5hi/typeorm-extension/commit/2220d4d6c95fe0eefcba3bcec71314889f36f28c))

## [2.2.4](https://github.com/tada5hi/typeorm-extension/compare/v2.2.3...v2.2.4) (2022-10-20)


### Bug Fixes

* use default-path as alternative default-alias ([13594d4](https://github.com/tada5hi/typeorm-extension/commit/13594d4279fa84462607fe8badfaf6c4564100ae))

## [2.2.3](https://github.com/tada5hi/typeorm-extension/compare/v2.2.2...v2.2.3) (2022-10-20)


### Bug Fixes

* updated rapiq to v0.2.5 & updated docs ([09226cb](https://github.com/tada5hi/typeorm-extension/commit/09226cb74001b4e4b5c92b44541d932780f82a5d))

## [2.2.2](https://github.com/tada5hi/typeorm-extension/compare/v2.2.1...v2.2.2) (2022-10-19)


### Bug Fixes

* updated rapiq to v0.2.4 ([0b35d43](https://github.com/tada5hi/typeorm-extension/commit/0b35d43354f72bc7bb818836c74024aae9c89172))

## [2.2.1](https://github.com/tada5hi/typeorm-extension/compare/v2.2.0...v2.2.1) (2022-10-19)


### Bug Fixes

* export parse* methods + updated docs & README.md ([3251135](https://github.com/tada5hi/typeorm-extension/commit/32511352eb62427bc7553424d0467ada29dcbdc4))

# [2.2.0](https://github.com/tada5hi/typeorm-extension/compare/v2.1.15...v2.2.0) (2022-10-19)


### Features

* strongly typed options for query parse functions ([206c653](https://github.com/tada5hi/typeorm-extension/commit/206c6535a69ca50a5c8c4bdb0849b30e7d151eb9))

## [2.1.15](https://github.com/tada5hi/typeorm-extension/compare/v2.1.14...v2.1.15) (2022-10-13)


### Bug Fixes

* **deps:** bump @faker-js/faker from 7.5.0 to 7.6.0 ([9730d27](https://github.com/tada5hi/typeorm-extension/commit/9730d27aca3b4a2ffcf11cff6296ca0549999b72))

## [2.1.14](https://github.com/tada5hi/typeorm-extension/compare/v2.1.13...v2.1.14) (2022-10-11)


### Bug Fixes

* file import ([39825b3](https://github.com/tada5hi/typeorm-extension/commit/39825b3a07ab5dc6845e97cb6e27622d154dfad0))

## [2.1.13](https://github.com/tada5hi/typeorm-extension/compare/v2.1.12...v2.1.13) (2022-10-10)


### Bug Fixes

* **deps:** bump rapiq from 0.0.4 to 0.0.6 ([591848e](https://github.com/tada5hi/typeorm-extension/commit/591848e33d3ec7195cae7a719bf7ef47199f80fe))

## [2.1.12](https://github.com/tada5hi/typeorm-extension/compare/v2.1.11...v2.1.12) (2022-10-04)


### Bug Fixes

* add missing save argument for seeder-factory make method ([3f5f32b](https://github.com/tada5hi/typeorm-extension/commit/3f5f32b1e52dfdcf238800c2d9afb9b63a7d00e9))

## [2.1.11](https://github.com/tada5hi/typeorm-extension/compare/v2.1.10...v2.1.11) (2022-10-03)


### Bug Fixes

* set seeder to synchronous execution by default ([955f2ef](https://github.com/tada5hi/typeorm-extension/commit/955f2ef5dca19b806360315357ea4e043aa634a7))
