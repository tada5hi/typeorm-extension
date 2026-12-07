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

    return JSON.stringify(
        values,
        (_key, value) => (typeof value === 'bigint' ? value.toString() : value),
    );
}

class EntityDependentsRemover {
    protected removed = new Map<EntityMetadata, Set<string>>();

    /**
     * The rows whose dependents are being removed: the path from the parent
     * down to the current row. Reading one of them again is a cycle.
     */
    protected visiting = new Map<EntityMetadata, Set<string>>();

    protected count = 0;

    constructor(
        protected manager: EntityManager,
        protected graph: EntityDependentGraph,
        protected chunkSize: number,
    ) {
    }

    protected useKeys(map: Map<EntityMetadata, Set<string>>, metadata: EntityMetadata) : Set<string> {
        let keys = map.get(metadata);

        if (!keys) {
            keys = new Set();
            map.set(metadata, keys);
        }

        return keys;
    }

    async execute(metadata: EntityMetadata, parent: ObjectLiteral) : Promise<number> {
        await this.removeDependentsOf(metadata, parent, identify(metadata, parent));

        return this.count;
    }

    protected async removeDependentsOf(
        metadata: EntityMetadata,
        parent: ObjectLiteral,
        key: string | undefined,
    ) : Promise<void> {
        const edges = this.graph.get(metadata) || [];

        // read every value first, so a parent missing one removes nothing
        const plans = edges.map((edge) => ({ edge, values: readJoinValues(metadata, parent, edge) }));

        const visiting = this.useKeys(this.visiting, metadata);

        if (typeof key !== 'undefined') {
            visiting.add(key);
        }

        try {
            for (const { edge, values } of plans) {
                if (values) {
                    await this.removeEdge(edge, values);
                }
            }
        } finally {
            if (typeof key !== 'undefined') {
                visiting.delete(key);
            }
        }
    }

    /**
     * The rows of the edge's entity referencing the parent, in primary key order.
     */
    protected createQuery(
        repository: Repository<ObjectLiteral>,
        edge: EntityDependentEdge,
        values: unknown[],
    ) : SelectQueryBuilder<ObjectLiteral> {
        // soft-deleted rows too, the database cascade takes them as well;
        // select: false columns too, the next edge may reference one
        const qb = repository.createQueryBuilder(ALIAS).withDeleted();

        for (const column of edge.metadata.columns) {
            if (!column.isSelect) {
                qb.addSelect(`${ALIAS}.${column.propertyPath}`);
            }
        }

        const others : string[] = [];

        edge.relation.joinColumns.forEach((joinColumn, index) => {
            const referenced = `${qb.escape(ALIAS)}.${qb.escape(joinColumn.referencedColumn!.databaseName)}`;

            qb.andWhere(
                `${qb.escape(ALIAS)}.${qb.escape(joinColumn.databaseName)} = :value${index}`,
                { [`value${index}`]: values[index] },
            );

            others.push(`${referenced} <> :value${index} OR ${referenced} IS NULL`);
        });

        if (edge.relation.inverseEntityMetadata === edge.metadata) {
            // a row referencing itself is not its own dependent: the
            // referenced columns are unique, so only the parent matches
            // all of them (NULL never does)
            qb.andWhere(`(${others.join(' OR ')})`);
        }

        for (const column of edge.metadata.primaryColumns) {
            qb.addOrderBy(`${ALIAS}.${column.propertyPath}`, 'ASC');
        }

        return qb;
    }

    protected async removeEdge(edge: EntityDependentEdge, values: unknown[]) : Promise<void> {
        const repository = this.manager.getRepository<ObjectLiteral>(edge.metadata.target);
        const hasDependents = (this.graph.get(edge.metadata) || []).length > 0;

        const removed = this.useKeys(this.removed, edge.metadata);
        const visiting = this.useKeys(this.visiting, edge.metadata);

        for (;;) {
            const rows = await this.createQuery(repository, edge, values)
                .limit(this.chunkSize)
                .getMany();
            const keys = rows.map((row) => identify(edge.metadata, row) as string);

            // a row still being walked further up: removing this chunk would
            // take it along through the database cascade, unobserved
            const isCycle = keys.some((key) => visiting.has(key));

            if (isCycle) {
                throw DriverError.entityDependentsCycle(edge.metadata.name);
            }

            // a row removed before is still there: reading again would not end.
            // Loop protection only, a last short chunk is not read again.
            const isStalled = keys.some((key) => removed.has(key));

            if (isStalled) {
                throw DriverError.entityDependentsNotRemoved(edge.metadata.name);
            }

            let items = rows;

            if (hasDependents) {
                for (const [index, row] of rows.entries()) {
                    // removed meanwhile as a dependent of a row before it
                    if (!removed.has(keys[index])) {
                        await this.removeDependentsOf(edge.metadata, row, keys[index]);
                    }
                }

                items = await this.reselect(repository, edge, values, rows.filter(
                    (_row, index) => !removed.has(keys[index]),
                ));
            }

            if (items.length > 0) {
                // read before the remove, which clears the primary key
                const itemKeys = items.map((row) => identify(edge.metadata, row) as string);

                await repository.remove(items);
                this.count += items.length;

                itemKeys.forEach((key) => removed.add(key));
            }

            if (rows.length < this.chunkSize) {
                break;
            }
        }
    }

    /**
     * The rows which still reference the parent: a subscriber may have
     * changed or removed one while the dependents were walked.
     */
    protected async reselect(
        repository: Repository<ObjectLiteral>,
        edge: EntityDependentEdge,
        values: unknown[],
        rows: ObjectLiteral[],
    ) : Promise<ObjectLiteral[]> {
        if (rows.length === 0) {
            return rows;
        }

        const current = await this.createQuery(repository, edge, values)
            .andWhereInIds(rows.map((row) => edge.metadata.getEntityIdMap(row)))
            .getMany();

        const keys = new Set(current.map((row) => identify(edge.metadata, row)));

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
