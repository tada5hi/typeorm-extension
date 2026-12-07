import type {
    EntityManager,
    EntityMetadata,
    EntitySubscriberInterface,
    EntityTarget,
    ObjectLiteral,
    RelationMetadata,
    Repository,
    SelectQueryBuilder,
} from 'typeorm';
import { DriverError, OptionsError } from '../../errors';
import type { EntityDependentsRemoveOptions } from './types';

type EntityDependentEdge = {
    metadata: EntityMetadata,
    relation: RelationMetadata,
};

type EntityDependentGraph = Map<EntityMetadata, EntityDependentEdge[]>;

const DEFAULT_CHUNK_SIZE = 500;

const ALIAS = 'dependent';

/**
 * Mirror of typeorm's Broadcaster.isAllowedSubscriber.
 */
function isSubscriberOf(subscriber: EntitySubscriberInterface, target: unknown) : boolean {
    const listened = typeof subscriber.listenTo === 'function' ?
        subscriber.listenTo() :
        undefined;

    if (!listened) {
        return true;
    }

    return listened === Object ||
        listened === target ||
        (
            typeof listened === 'function' &&
            typeof target === 'function' &&
            Object.prototype.isPrototypeOf.call(listened, target)
        );
}

function buildGraph(manager: EntityManager, includeSelfReferences: boolean) : EntityDependentGraph {
    const graph : EntityDependentGraph = new Map();

    for (const metadata of manager.connection.entityMetadatas) {
        for (const relation of metadata.relations) {
            if (
                (!relation.isManyToOne && !relation.isOneToOneOwner) ||
                relation.onDelete !== 'CASCADE'
            ) {
                continue;
            }

            const parent = relation.inverseEntityMetadata;

            if (!includeSelfReferences && parent === relation.entityMetadata) {
                continue;
            }

            const edges = graph.get(parent) || [];

            edges.push({ metadata, relation });
            graph.set(parent, edges);
        }
    }

    return graph;
}

/**
 * Whether removing a row of the entity runs any code: an entity listener
 * or a subscriber with a remove hook.
 */
function isRemoveObserved(metadata: EntityMetadata, subscribers: EntitySubscriberInterface[]) : boolean {
    if (metadata.beforeRemoveListeners.length > 0 || metadata.afterRemoveListeners.length > 0) {
        return true;
    }

    return subscribers.some((subscriber) => (
        typeof subscriber.beforeRemove === 'function' ||
        typeof subscriber.afterRemove === 'function'
    ) && isSubscriberOf(subscriber, metadata.target));
}

/**
 * Every entity whose removal is observed, directly or through a dependent
 * of its own: walk from the observed entities up to their parents.
 */
function findObservedEntities(
    manager: EntityManager,
    graph: EntityDependentGraph,
) : Set<EntityMetadata> {
    const parents = new Map<EntityMetadata, EntityMetadata[]>();

    for (const [parent, edges] of graph) {
        for (const edge of edges) {
            const items = parents.get(edge.metadata) || [];

            items.push(parent);
            parents.set(edge.metadata, items);
        }
    }

    const { subscribers } = manager.connection;
    const output = new Set<EntityMetadata>(manager.connection.entityMetadatas.filter(
        (metadata) => isRemoveObserved(metadata, subscribers),
    ));

    const queue = [...output];

    while (queue.length > 0) {
        const metadata = queue.pop() as EntityMetadata;

        for (const parent of parents.get(metadata) || []) {
            if (!output.has(parent)) {
                output.add(parent);
                queue.push(parent);
            }
        }
    }

    return output;
}

function filterGraph(
    graph: EntityDependentGraph,
    accept: (metadata: EntityMetadata, relation: RelationMetadata) => boolean,
) : EntityDependentGraph {
    const output : EntityDependentGraph = new Map();

    for (const [parent, edges] of graph) {
        output.set(parent, edges.filter((edge) => accept(edge.metadata, edge.relation)));
    }

    return output;
}

function normalizeParent(
    metadata: EntityMetadata,
    parent: ObjectLiteral | string | number,
) : ObjectLiteral {
    if (typeof parent === 'object' && parent !== null) {
        return parent;
    }

    if (metadata.primaryColumns.length !== 1) {
        throw OptionsError.entityDependentsParentScalar(metadata.name);
    }

    const output : ObjectLiteral = {};

    metadata.primaryColumns[0].setEntityValue(output, parent);

    return output;
}

/**
 * The values the join columns of an edge have to match: those of the
 * columns they reference on the parent. Undefined if a value is null,
 * which no row can reference.
 */
function readJoinValues(
    parentMetadata: EntityMetadata,
    parent: ObjectLiteral,
    edge: EntityDependentEdge,
) : unknown[] | undefined {
    const output : unknown[] = [];

    for (const joinColumn of edge.relation.joinColumns) {
        const referenced = joinColumn.referencedColumn!;
        const value = referenced.getEntityValue(parent, true);

        if (typeof value === 'undefined') {
            throw OptionsError.entityDependentsParentValue(
                parentMetadata.name,
                referenced.propertyPath,
                edge.metadata.name,
            );
        }

        if (value === null) {
            return undefined;
        }

        output.push(value);
    }

    return output;
}

function normalize(value: unknown) : unknown {
    if (value instanceof Date) {
        return value.toISOString();
    }

    if (value instanceof Uint8Array) {
        return Array.from(value);
    }

    if (typeof value === 'bigint' || typeof value === 'number') {
        return String(value);
    }

    return value;
}

function serialize(values: unknown[]) : string {
    return JSON.stringify(values.map(normalize));
}

/**
 * The primary key of a row as a string, undefined if a value is missing
 * (a parent given by the referenced columns only).
 */
function identify(metadata: EntityMetadata, row: ObjectLiteral) : string | undefined {
    const values = metadata.primaryColumns.map((column) => column.getEntityValue(row));

    const isIncomplete = values.some((value) => typeof value === 'undefined');

    if (isIncomplete) {
        return undefined;
    }

    return serialize(values);
}

/**
 * A row and the rows it was reached through, up to the parent.
 */
type EntityDependentPath = {
    metadata: EntityMetadata,
    key: string | undefined,
    up?: EntityDependentPath,
};

type EntityDependentEntry = {
    row: ObjectLiteral,
    path: EntityDependentPath,
};

type EntityDependentParent = {
    values: unknown[],
    path: EntityDependentPath,
};

function isOnPath(path: EntityDependentPath | undefined, metadata: EntityMetadata, key: string) : boolean {
    for (let current = path; current; current = current.up) {
        if (current.metadata === metadata && current.key === key) {
            return true;
        }
    }

    return false;
}

/**
 * Values bound in one query at most (an IN list, a list of keys): below the
 * limits of oracle (1000 per list) and mssql (2100 per query).
 */
const MAX_VALUES = 500;

// not prefixed with the entity alias, so no column alias of typeorm can match
const RAW_ALIAS = 'tex_fk_';

class EntityDependentsRemover {
    protected count = 0;

    constructor(
        protected manager: EntityManager,
        protected graph: EntityDependentGraph,
        protected chunkSize: number,
    ) {
    }

    async execute(metadata: EntityMetadata, parent: ObjectLiteral) : Promise<number> {
        await this.removeDependentsOf(metadata, [{
            row: parent,
            path: { metadata, key: identify(metadata, parent) },
        }]);

        return this.count;
    }

    /**
     * Remove the dependents of rows of one entity, a list of them at a time.
     */
    protected async removeDependentsOf(
        metadata: EntityMetadata,
        entries: EntityDependentEntry[],
    ) : Promise<void> {
        const edges = this.graph.get(metadata) || [];

        // read every value first, so a parent missing one removes nothing
        const plans = edges.map((edge) => {
            const parents : EntityDependentParent[] = [];

            for (const entry of entries) {
                const values = readJoinValues(metadata, entry.row, edge);

                if (values) {
                    parents.push({ values, path: entry.path });
                }
            }

            return { edge, parents };
        });

        for (const { edge, parents } of plans) {
            const size = Math.max(1, Math.floor(MAX_VALUES / edge.relation.joinColumns.length));

            for (let i = 0; i < parents.length; i += size) {
                await this.removeEdge(edge, parents.slice(i, i + size));
            }
        }
    }

    /**
     * The rows of the edge's entity referencing one of the parents, in
     * primary key order, with the values of their join columns as raw
     * columns.
     */
    protected createQuery(
        repository: Repository<ObjectLiteral>,
        edge: EntityDependentEdge,
        parents: EntityDependentParent[],
    ) : SelectQueryBuilder<ObjectLiteral> {
        // soft-deleted rows too, the database cascade takes them as well;
        // select: false columns too, the next edge may reference one
        const qb = repository.createQueryBuilder(ALIAS).withDeleted();
        const { joinColumns } = edge.relation;

        for (const column of edge.metadata.columns) {
            if (!column.isSelect) {
                qb.addSelect(`${ALIAS}.${column.propertyPath}`);
            }
        }

        const columns = joinColumns.map((joinColumn) => ({
            join: `${qb.escape(ALIAS)}.${qb.escape(joinColumn.databaseName)}`,
            referenced: `${qb.escape(ALIAS)}.${qb.escape(joinColumn.referencedColumn!.databaseName)}`,
        }));

        columns.forEach((column, index) => {
            qb.addSelect(column.join, `${RAW_ALIAS}${index}`);
        });

        if (columns.length === 1) {
            qb.andWhere(`${columns[0].join} IN (:...${RAW_ALIAS}values)`, { [`${RAW_ALIAS}values`]: parents.map((parent) => parent.values[0]) });
        } else {
            const parameters : ObjectLiteral = {};
            const conditions = parents.map((parent, i) => columns.map((column, j) => {
                parameters[`${RAW_ALIAS}${i}_${j}`] = parent.values[j];

                return `${column.join} = :${RAW_ALIAS}${i}_${j}`;
            }).join(' AND '));

            qb.andWhere(`((${conditions.join(') OR (')}))`, parameters);
        }

        if (edge.relation.inverseEntityMetadata === edge.metadata) {
            // a row referencing itself is not its own dependent
            qb.andWhere(`(${columns.map((column) => `${column.referenced} <> ${column.join} OR ${column.referenced} IS NULL`).join(' OR ')})`);
        }

        for (const column of edge.metadata.primaryColumns) {
            qb.addOrderBy(`${ALIAS}.${column.propertyPath}`, 'ASC');
        }

        return qb;
    }

    protected async removeEdge(edge: EntityDependentEdge, parents: EntityDependentParent[]) : Promise<void> {
        const repository = this.manager.getRepository<ObjectLiteral>(edge.metadata.target);
        const { driver } = this.manager.connection;
        const hasDependents = (this.graph.get(edge.metadata) || []).length > 0;

        const paths = new Map(parents.map((parent) => [serialize(parent.values), parent.path]));

        let previous = new Set<string>();

        for (;;) {
            const { entities: rows, raw } = await this.createQuery(repository, edge, parents)
                .limit(this.chunkSize)
                .getRawAndEntities();

            // no joins: one raw row per entity, in the same order
            if (raw.length !== rows.length) {
                throw DriverError.entityDependentsUnmatched(edge.metadata.name);
            }

            const entries = rows.map((row, index) : EntityDependentEntry => {
                const key = identify(edge.metadata, row) as string;

                const values = edge.relation.joinColumns.map((joinColumn, j) => driver.prepareHydratedValue(
                    raw[index][`${RAW_ALIAS}${j}`],
                    joinColumn.referencedColumn!,
                ));

                const up = paths.get(serialize(values));

                if (!up) {
                    throw DriverError.entityDependentsUnmatched(edge.metadata.name);
                }

                // a row the walk came through: removing it would take the
                // rows after it along through the database cascade, unobserved
                if (isOnPath(up, edge.metadata, key)) {
                    throw DriverError.entityDependentsCycle(edge.metadata.name);
                }

                // removed by the last chunk and still there: reading again
                // would not end. Loop protection only, a last short chunk is
                // not read again.
                if (previous.has(key)) {
                    throw DriverError.entityDependentsNotRemoved(edge.metadata.name);
                }

                return {
                    row,
                    path: {
                        metadata: edge.metadata, 
                        key, 
                        up, 
                    }, 
                };
            });

            let items = rows;

            if (hasDependents && entries.length > 0) {
                await this.removeDependentsOf(edge.metadata, entries);

                items = await this.reselect(repository, edge, parents, rows);
            }

            // read before the remove, which clears the primary key
            const keys = items.map((row) => identify(edge.metadata, row) as string);

            if (items.length > 0) {
                await repository.remove(items);
                this.count += items.length;
            }

            previous = new Set(keys);

            if (rows.length < this.chunkSize) {
                break;
            }
        }
    }

    /**
     * The rows which still reference a parent: removing the dependents may
     * have removed one (reached a second way), and a subscriber may have
     * moved one.
     */
    protected async reselect(
        repository: Repository<ObjectLiteral>,
        edge: EntityDependentEdge,
        parents: EntityDependentParent[],
        rows: ObjectLiteral[],
    ) : Promise<ObjectLiteral[]> {
        const size = Math.max(1, Math.floor(MAX_VALUES / edge.metadata.primaryColumns.length));
        const keys = new Set<string | undefined>();

        for (let i = 0; i < rows.length; i += size) {
            const current = await this.createQuery(repository, edge, parents)
                .andWhereInIds(rows.slice(i, i + size).map((row) => edge.metadata.getEntityIdMap(row)))
                .getMany();

            current.forEach((row) => keys.add(identify(edge.metadata, row)));
        }

        return rows.filter((row) => keys.has(identify(edge.metadata, row)));
    }
}

/**
 * Remove, through the repository, the rows a database ON DELETE CASCADE
 * would remove along with the parent, so beforeRemove / afterRemove hooks
 * fire for each. By default only entities whose removal is observed are
 * walked (an entity listener or a subscriber with a remove hook, directly
 * or through a dependent); a filter replaces that default. The database
 * cascade takes the rest. A row's own dependents go before the row. The
 * caller removes the parent afterwards.
 *
 * @experimental
 * @param manager The manager to read and remove through.
 * @param target The parent's entity.
 * @param parent The parent row (or an object holding the referenced columns),
 * or its primary key if the entity has a single primary column.
 * @param options
 * @returns The number of rows removed.
 */
export async function removeEntityDependents<T extends ObjectLiteral>(
    manager: EntityManager,
    target: EntityTarget<T>,
    parent: ObjectLiteral | string | number,
    options: EntityDependentsRemoveOptions = {},
) : Promise<number> {
    const chunkSize = options.chunkSize ?? DEFAULT_CHUNK_SIZE;

    if (!Number.isSafeInteger(chunkSize) || chunkSize <= 0) {
        throw OptionsError.entityDependentsChunkSize(chunkSize);
    }

    const transaction = options.transaction || 'chunk';
    const isTransactionActive = !!manager.queryRunner?.isTransactionActive;

    if (
        (transaction === 'chunk' && isTransactionActive) ||
        (transaction === 'caller' && !isTransactionActive)
    ) {
        throw OptionsError.entityDependentsTransaction(transaction);
    }

    const metadata = manager.connection.getMetadata(target);
    const root = normalizeParent(metadata, parent);

    const graph = buildGraph(manager, !!options.includeSelfReferences);

    let { filter } = options;

    if (!filter) {
        const observed = findObservedEntities(manager, graph);

        filter = (dependent) => observed.has(dependent);
    }

    const remover = new EntityDependentsRemover(manager, filterGraph(graph, filter), chunkSize);

    return remover.execute(metadata, root);
}
