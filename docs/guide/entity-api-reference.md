# Entity

Utilities for inspecting and validating entities at runtime. They are aimed at
server applications that build generic repository or CRUD layers on top of TypeORM.

::: warning Experimental

Except for `getEntityName`, the helpers on this page are **experimental**.
Their signatures and behaviour can change in a minor release. Pin an exact
version if you depend on them.

:::

Every helper which queries the database accepts an optional `DataSource`. If
none is provided, the [registered instance](./data-source#multiple-instances) is resolved via
`useDataSource()`. `getEntityName` is the exception: it only inspects the given
entity and never touches a data source. `removeEntityDependents` takes the
`EntityManager` to work through instead, so it can run inside a transaction.

## `getEntityName`

```typescript
declare function getEntityName<O>(
    entity: ObjectType<O> | EntitySchema<O> | string
) : string;
```

Resolve the name of an entity, whether it is defined as a class, as an
`EntitySchema` or already given as a name.

**Example**

```typescript
import { EntitySchema } from 'typeorm';
import { getEntityName } from 'typeorm-extension';

class User {}

getEntityName(User); // 'User'

const schema = new EntitySchema({ name: 'user', columns: {} });
getEntityName(schema); // 'user'
```

## `getEntityMetadata`

```typescript
declare function getEntityMetadata<T extends ObjectLiteral>(
    input: Repository<T> | EntityTarget<T>,
    dataSource?: DataSource
) : Promise<EntityMetadata>;
```

Receive the `EntityMetadata` for a given repository or entity target.
The lookup is delegated to TypeORM, so every entity target representation is
accepted: a class, an `EntitySchema`, or the entity/table name as a string.
Throws an `EntityMetadataError` if the entity is not registered on the data source.

**Example**

```typescript
import { getEntityMetadata } from 'typeorm-extension';
import { User } from './entities';

const metadata = await getEntityMetadata(User);
console.log(metadata.tableName);
```

## `getEntityPropertyNames`

```typescript
declare function getEntityPropertyNames<T extends ObjectLiteral>(
    input: EntityTarget<T> | Repository<T>,
    dataSource?: DataSource
) : Promise<string[]>;
```

Get the property names of a given entity: all column properties plus all relation properties.

**Example**

```typescript
import { getEntityPropertyNames } from 'typeorm-extension';
import { User } from './entities';

const names = await getEntityPropertyNames(User);
// ['id', 'name', 'email', 'role', ...]
```

## `validateEntityJoinColumns`

```typescript
declare function validateEntityJoinColumns<T extends ObjectLiteral>(
    entity: Partial<T>,
    options: {
        dataSource?: DataSource,
        entityTarget: EntityTarget<T>
    }
) : Promise<Partial<T>>;
```

Validate the join columns of a given entity payload. For every relation whose
join column is set, the referenced entity is looked up and appended to the
input entity. Throws an `EntityRelationLookupError` when a join column does not
reference anything (`notReferenced`) or the referenced entity does not exist
(`notFound`).

The input entity is **modified in place** and returned, so the return value and
the argument are the same object. Pass a copy if the caller needs the payload
untouched.

A relation is skipped when it can not be resolved unambiguously:

- a nullable join column is `null` (the foreign key references nothing), or
- only part of a composite foreign key is provided (a lookup by the remaining
  columns could match an unrelated row).

Each relation is looked up with its own query, so the number of queries grows
with the number of relations carrying a join column value.

Typical use case: validating a write payload that carries foreign key ids
(e.g. `realm_id`) before saving, while also resolving the related records in
one step.

**Example**

```typescript
import { validateEntityJoinColumns, EntityRelationLookupError } from 'typeorm-extension';
import { User } from './entities';

try {
    await validateEntityJoinColumns(payload, {
        entityTarget: User,
    });
} catch (e) {
    if (e instanceof EntityRelationLookupError) {
        // e.relation: property name of the relation
        // e.columns: property names of the join columns
    }

    throw e;
}
```

## `isEntityUnique`

```typescript
declare function isEntityUnique<T extends ObjectLiteral>(
    options: {
        entityTarget: EntityTarget<T>,
        entity: Partial<T>,
        entityExisting?: Partial<T> | null,
        dataSource?: DataSource
    }
) : Promise<boolean>;
```

Check whether a given entity payload would violate one of the entity's unique
constraints (or unique indices, if no explicit constraints are defined).

Pass the currently persisted record as `entityExisting` on updates. It serves
two purposes: the row being updated does not conflict with itself, and columns
of a unique group which the payload does not define keep their persisted value,
because an update leaves them untouched. Without `entityExisting`, an undefined
column is treated as `null`, which is what an insert would store.

::: warning Stricter than the database

A composite unique key containing a `null` is treated as present once, so a
second row with the same non-null members is reported as a conflict (e.g. a
second global role `admin` whose `realm_id` is `null`). Most SQL engines
consider `NULL` values distinct in a unique index and would accept that row.
The check is therefore stricter than the constraint the database enforces.

A unique group whose columns are **all** `null` is not checked, matching the
database: an optional unique column such as an external key may be `null` on
any number of rows. SQL Server is the exception, it admits a single `null` per
unique constraint or index, so the check keeps reporting a second one there.

The check also runs outside of any transaction, so a concurrent write between
the check and the write can still produce a duplicate. Keep the unique
constraint on the table: it is the only mechanism which actually guarantees
uniqueness.

:::

**Example**

```typescript
import { isEntityUnique } from 'typeorm-extension';
import { User } from './entities';

const unique = await isEntityUnique({
    entityTarget: User,
    entity: { name: 'admin' },
});

if (!unique) {
    throw new Error('A user with this name already exists.');
}
```

## `removeEntityDependents`

```typescript
declare function removeEntityDependents<T extends ObjectLiteral>(
    manager: EntityManager,
    target: EntityTarget<T>,
    parent: ObjectLiteral | string | number,
    options?: EntityDependentsRemoveOptions,
) : Promise<number>;

type EntityDependentsRemoveOptions = {
    chunkSize?: number,
    filter?: (metadata: EntityMetadata, relation: RelationMetadata) => boolean,
    includeSelfReferences?: boolean,
    transaction?: 'chunk' | 'caller',
};
```

A database `ON DELETE CASCADE` fires no TypeORM subscriber. An application whose
subscribers do work on every write (an audit log, realtime messages, cache
invalidation) never hears about the rows a cascade takes along. This helper
removes those rows through the repository first, so `beforeRemove` and
`afterRemove` fire for each, and returns how many it removed. Rows the
helper does not select (see below) are left to the database cascade. The
caller then removes the parent itself.

```typescript
import { removeEntityDependents } from 'typeorm-extension';

await removeEntityDependents(manager, Role, role);
await manager.remove(role);
```

**Which rows**

- Every many-to-one relation, and every owning one-to-one relation, with
  `onDelete: 'CASCADE'` to the parent's entity, recursively. A row's own
  dependents are removed before the row.
- Relations of an entity to itself (tree parents) are skipped, the database
  cascade takes their rows. Set `includeSelfReferences: true` to walk them too.
- By default only entities whose removal runs code are walked, directly or
  through a dependent of their own: an entity listener (`@BeforeRemove`,
  `@AfterRemove`), or a subscriber with `beforeRemove` / `afterRemove` which
  has no `listenTo`, or listens to `Object`, to the entity or to a class it
  extends. Without one the database cascade does the same job faster. A
  `filter` replaces this default: walking continues only through the
  relations it accepts. A rejected relation is left to the database cascade,
  and so is every row it reaches, even one an accepted relation selects too,
  or the parent itself if it lies on a cycle.
- A row referencing itself is not its own dependent. A row reached twice is
  removed once.
- Rows referencing each other in a cycle throw a `DriverError` when the walk
  reaches one of them again: removing any of them would take the others
  along through the database cascade, unobserved. Rows removed before stay
  removed, unless the call rides the caller's transaction and the error
  escapes the transaction callback (or the caller rolls back).
- The dependent graph is read from the manager's data source on every call.

**The parent**

Pass the loaded row, or an object holding the columns the dependents reference.
Each foreign key reads the value of the column it references, so composite
keys and foreign keys to a unique column which is not the primary key work. A
scalar is accepted as the primary key of an entity with a single primary
column. A scalar for a composite primary key, or a referenced value missing
from the object, throws an `OptionsError` before anything is removed.

**Chunks**

Rows are loaded in primary key order, `chunkSize` (default `500`) at a time,
and removed with `repository.remove(rows)`. The dependents of a chunk are
read together, one query per relation for up to 500 parents, so the number
of queries grows with the number of chunks, not of rows. The exception are
relations within entities which reach each other (a self reference, or a
cycle across entities): there each row is walked on its own, so a cycle in
the data is noticed. No query lists every child at once. Once their own
dependents are removed, the rows of a chunk are read again, so a row a
subscriber moved to another parent in the meantime stays (dependents of it
removed before the move stay removed). Beyond that, remove hooks must not
move or attach rows within the walked relations during the call: a row
attached after its relation was read is left to the database cascade.
A write from another session between that read and the remove is not
detected: ride the caller's transaction and lock the rows if that matters.

**Transactions**

- `'chunk'` (default): every chunk is removed in a transaction of its own. A
  failure leaves the parent with fewer dependents, every removed one observed.
  Once its cause is gone (e.g. a cycle is broken), running the call again
  finishes the job. The manager must not run a transaction.
- `'caller'`: every chunk rides the manager's transaction, which must be
  active. Use it to remove the parent and its dependents all or nothing:

```typescript
await dataSource.manager.transaction(async (manager) => {
    await removeEntityDependents(manager, Role, role, { transaction: 'caller' });
    await manager.remove(role);
});
```

A mode which does not match the manager throws an `OptionsError` before
anything is read, as does a `chunkSize` which is not a positive integer. If
a full chunk is read again with rows still there after they were removed
(e.g. a trigger ignores the delete), a `DriverError` is thrown instead of
looping. That guard only stops the loop: deletes are not verified otherwise,
so a last chunk shorter than `chunkSize` is not read again.

Soft-deleted rows are removed too, since the database cascade takes them as
well, and columns marked `select: false` are read where a foreign key
references them.

## Errors

Both error classes extend `TypeormExtensionError` and can be caught explicitly:

- `EntityMetadataError`: thrown by `getEntityMetadata` (and the helpers built on
  top of it) when the entity is not registered on the data source.
- `EntityRelationLookupError`: thrown by `validateEntityJoinColumns`. Carries the
  `relation` property name and the `columns` involved in the failed lookup.
