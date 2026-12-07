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

/**
 * The strongly connected components of the graph: entities which reach
 * each other through dependents (a self reference, or a cycle across
 * entities). Only their rows can form a cycle.
 */
function findComponents(graph: EntityDependentGraph) : Map<EntityMetadata, number> {
    const output = new Map<EntityMetadata, number>();
    const index = new Map<EntityMetadata, number>();
    const low = new Map<EntityMetadata, number>();
    const stack : EntityMetadata[] = [];
    const onStack = new Set<EntityMetadata>();
    let counter = 0;
    let components = 0;

    const visit = (metadata: EntityMetadata) => {
        index.set(metadata, counter);
        low.set(metadata, counter);
        counter++;
        stack.push(metadata);
        onStack.add(metadata);

        for (const edge of graph.get(metadata) || []) {
            if (!index.has(edge.metadata)) {
                visit(edge.metadata);
                low.set(metadata, Math.min(low.get(metadata)!, low.get(edge.metadata)!));
            } else if (onStack.has(edge.metadata)) {
                low.set(metadata, Math.min(low.get(metadata)!, index.get(edge.metadata)!));
            }
        }

        if (low.get(metadata) !== index.get(metadata)) {
            return;
        }

        const component = components++;
        let current : EntityMetadata | undefined;

        do {
            current = stack.pop()!;
            onStack.delete(current);
            output.set(current, component);
        } while (current !== metadata);
    };

    for (const metadata of graph.keys()) {
        if (!index.has(metadata)) {
            visit(metadata);
        }
    }

    return output;
}

type EntityDependentEntry = {
    row: ObjectLiteral,
    key: string | undefined,
};

/**
 * Values bound in one query at most (an IN list, a list of keys): below the
 * limits of oracle (1000 per list) and mssql (2100 per query).
 */
const MAX_VALUES = 500;

class EntityDependentsRemover {
    /**
     * The rows whose dependents are being removed through a relation within
     * a component: reading one of them again is a cycle.
     */
    protected visiting = new Map<EntityMetadata, Set<string>>();

    protected components : Map<EntityMetadata, number>;

    protected count = 0;

    constructor(
        protected manager: EntityManager,
        protected graph: EntityDependentGraph,
        protected chunkSize: number,
    ) {
        this.components = findComponents(graph);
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
        await this.removeDependentsOf(metadata, [{ row: parent, key: identify(metadata, parent) }]);

        return this.count;
    }

    /**
     * Whether rows of the edge's entity may lead back to the parent's
     * entity: then a row is walked on its own, so a cycle is noticed.
     */
    protected isLinked(metadata: EntityMetadata, edge: EntityDependentEdge) : boolean {
        return this.components.get(metadata) === this.components.get(edge.metadata);
    }

    /**
     * Remove the dependents of rows of one entity. Relations to an entity
     * which can not lead back are read for many rows at once.
     */
    protected async removeDependentsOf(
        metadata: EntityMetadata,
        entries: EntityDependentEntry[],
    ) : Promise<void> {
        const edges = this.graph.get(metadata) || [];

        // read every value first, so a parent missing one removes nothing
        const plans = edges.map((edge) => {
            const values : unknown[][] = [];
            const owners : EntityDependentEntry[] = [];

            for (const entry of entries) {
                const item = readJoinValues(metadata, entry.row, edge);

                if (item) {
                    values.push(item);
                    owners.push(entry);
                }
            }

            return {
                edge,
                values,
                owners,
                isLinked: this.isLinked(metadata, edge),
            };
        });

        for (const plan of plans) {
            if (plan.isLinked) {
                continue;
            }

            const size = Math.max(1, Math.floor(MAX_VALUES / plan.edge.relation.joinColumns.length));

            for (let i = 0; i < plan.values.length; i += size) {
                await this.removeEdge(plan.edge, plan.values.slice(i, i + size));
            }
        }

        const linked = plans.filter((plan) => plan.isLinked);

        if (linked.length === 0) {
            return;
        }

        const visiting = this.useKeys(this.visiting, metadata);

        for (const entry of entries) {
            if (typeof entry.key !== 'undefined') {
                visiting.add(entry.key);
            }

            try {
                for (const plan of linked) {
                    const index = plan.owners.indexOf(entry);

                    if (index !== -1) {
                        await this.removeEdge(plan.edge, [plan.values[index]]);
                    }
                }
            } finally {
                if (typeof entry.key !== 'undefined') {
                    visiting.delete(entry.key);
                }
            }
        }
    }

    /**
     * The rows of the edge's entity referencing one of the parents, in
     * primary key order.
     */
    protected createQuery(
        repository: Repository<ObjectLiteral>,
        edge: EntityDependentEdge,
        parents: unknown[][],
    ) : SelectQueryBuilder<ObjectLiteral> {
        // soft-deleted rows too, the database cascade takes them as well;
        // select: false columns too, the next edge may reference one
        const qb = repository.createQueryBuilder(ALIAS).withDeleted();

        for (const column of edge.metadata.columns) {
            if (!column.isSelect) {
                qb.addSelect(`${ALIAS}.${column.propertyPath}`);
            }
        }

        const columns = edge.relation.joinColumns.map((joinColumn) => ({
            join: `${qb.escape(ALIAS)}.${qb.escape(joinColumn.databaseName)}`,
            referenced: `${qb.escape(ALIAS)}.${qb.escape(joinColumn.referencedColumn!.databaseName)}`,
        }));

        if (columns.length === 1) {
            qb.andWhere(`${columns[0].join} IN (:...parentValues)`, { parentValues: parents.map((values) => values[0]) });
        } else {
            const parameters : ObjectLiteral = {};
            const conditions = parents.map((values, i) => columns.map((column, j) => {
                parameters[`parentValue_${i}_${j}`] = values[j];

                return `${column.join} = :parentValue_${i}_${j}`;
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

    protected async removeEdge(edge: EntityDependentEdge, parents: unknown[][]) : Promise<void> {
        const repository = this.manager.getRepository<ObjectLiteral>(edge.metadata.target);
        const hasDependents = (this.graph.get(edge.metadata) || []).length > 0;
        const visiting = this.useKeys(this.visiting, edge.metadata);

        let previous = new Set<string>();

        for (;;) {
            const rows = await this.createQuery(repository, edge, parents)
                .limit(this.chunkSize)
                .getMany();
            const keys = rows.map((row) => identify(edge.metadata, row) as string);

            // a row still being walked further up: removing this chunk would
            // take it along through the database cascade, unobserved
            const isCycle = keys.some((key) => visiting.has(key));

            if (isCycle) {
                throw DriverError.entityDependentsCycle(edge.metadata.name);
            }

            // removed by the last chunk and still there: reading again would
            // not end. Loop protection only, a last short chunk is not read again.
            const isStalled = keys.some((key) => previous.has(key));

            if (isStalled) {
                throw DriverError.entityDependentsNotRemoved(edge.metadata.name);
            }

            let items = rows;

            if (hasDependents && rows.length > 0) {
                await this.removeDependentsOf(
                    edge.metadata,
                    rows.map((row, index) => ({ row, key: keys[index] })),
                );

                items = await this.reselect(repository, edge, parents, rows);
            }

            // read before the remove, which clears the primary key
            const itemKeys = items.map((row) => identify(edge.metadata, row) as string);

            if (items.length > 0) {
                await repository.remove(items);
                this.count += items.length;
            }

            previous = new Set(itemKeys);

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
        parents: unknown[][],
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
 * caller removes the parent afterwards. Remove hooks must not move or
 * attach rows within the walked relations during the call.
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
