import type { EntityManager, EntityMetadata, EntitySubscriberInterface } from 'typeorm';
import type { EntityDependentGraph } from './types';

/**
 * Mirror of typeorm's Broadcaster.isAllowedSubscriber.
 */
export function isEntityDependentSubscriber(subscriber: EntitySubscriberInterface, target: unknown) : boolean {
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

/**
 * Whether removing a row of the entity runs any code: an entity listener
 * or a subscriber with a remove hook.
 */
export function isEntityDependentObserved(metadata: EntityMetadata, subscribers: EntitySubscriberInterface[]) : boolean {
    if (metadata.beforeRemoveListeners.length > 0 || metadata.afterRemoveListeners.length > 0) {
        return true;
    }

    return subscribers.some((subscriber) => (
        typeof subscriber.beforeRemove === 'function' ||
        typeof subscriber.afterRemove === 'function'
    ) && isEntityDependentSubscriber(subscriber, metadata.target));
}

/**
 * Every entity whose removal is observed, directly or through a dependent
 * of its own: walk from the observed entities up to their parents.
 */
export function findEntityDependentObservers(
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
        (metadata) => isEntityDependentObserved(metadata, subscribers),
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
