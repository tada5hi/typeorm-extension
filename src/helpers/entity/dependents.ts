import type {
    EntityManager,
    EntityMetadata,
    EntitySubscriberInterface,
    EntityTarget,
    ObjectLiteral,
    RelationMetadata,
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
 * Every entity some subscriber observes, directly or through a dependent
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
        (metadata) => subscribers.some((subscriber) => isSubscriberOf(subscriber, metadata.target)),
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

function identify(metadata: EntityMetadata, row: ObjectLiteral) : string {
    return JSON.stringify(metadata.primaryColumns.map((column) => column.getEntityValue(row)));
}

class EntityDependentsRemover {
    protected removed = new Map<EntityMetadata, Set<string>>();

    protected count = 0;

    constructor(
        protected manager: EntityManager,
        protected graph: EntityDependentGraph,
        protected chunkSize: number,
    ) {
    }

    async execute(metadata: EntityMetadata, parent: ObjectLiteral) : Promise<number> {
        await this.removeDependentsOf(metadata, parent);

        return this.count;
    }

    protected async removeDependentsOf(metadata: EntityMetadata, parent: ObjectLiteral) : Promise<void> {
        const edges = this.graph.get(metadata) || [];

        // read every value first, so a parent missing one removes nothing
        const plans = edges.map((edge) => ({ edge, values: readJoinValues(metadata, parent, edge) }));

        for (const { edge, values } of plans) {
            if (values) {
                await this.removeEdge(edge, values);
            }
        }
    }

    protected async removeEdge(edge: EntityDependentEdge, values: unknown[]) : Promise<void> {
        const repository = this.manager.getRepository<ObjectLiteral>(edge.metadata.target);
        const hasDependents = (this.graph.get(edge.metadata) || []).length > 0;

        let removed = this.removed.get(edge.metadata);

        if (!removed) {
            removed = new Set();
            this.removed.set(edge.metadata, removed);
        }

        for (;;) {
            const qb = repository.createQueryBuilder(ALIAS);

            edge.relation.joinColumns.forEach((joinColumn, index) => {
                qb.andWhere(
                    `${qb.escape(ALIAS)}.${qb.escape(joinColumn.databaseName)} = :value${index}`,
                    { [`value${index}`]: values[index] },
                );
            });

            for (const column of edge.metadata.primaryColumns) {
                qb.addOrderBy(`${ALIAS}.${column.propertyPath}`, 'ASC');
            }

            const rows = await qb.limit(this.chunkSize).getMany();
            const keys = rows.map((row) => identify(edge.metadata, row));

            // a row removed before is still there: reading again would not end
            const isStalled = keys.some((key) => removed.has(key));

            if (isStalled) {
                throw DriverError.entityDependentsNotRemoved(edge.metadata.name);
            }

            if (hasDependents) {
                for (const row of rows) {
                    await this.removeDependentsOf(edge.metadata, row);
                }
            }

            // a self reference may have removed rows of this chunk already
            const pending = rows.filter((_row, index) => !removed.has(keys[index]));

            if (pending.length > 0) {
                await repository.remove(pending);
                this.count += pending.length;
            }

            for (const key of keys) {
                removed.add(key);
            }

            if (rows.length < this.chunkSize) {
                break;
            }
        }
    }
}

/**
 * Remove, through the repository, every row a database ON DELETE CASCADE
 * would remove along with the parent, so beforeRemove / afterRemove
 * subscribers fire for each. A row's own dependents go before the row.
 * The caller removes the parent afterwards.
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
