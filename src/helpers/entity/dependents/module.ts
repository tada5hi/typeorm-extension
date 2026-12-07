import type { EntityManager, EntityTarget, ObjectLiteral } from 'typeorm';
import { OptionsError } from '../../../errors';
import type { EntityDependentsRemoveOptions } from '../types';
import { buildEntityDependentGraph, filterEntityDependentGraph } from './graph';
import { findEntityDependentObservers } from './observers';
import { EntityDependentsRemover } from './remover';
import { normalizeEntityDependentParent } from './values';

const DEFAULT_CHUNK_SIZE = 500;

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
    const root = normalizeEntityDependentParent(metadata, parent);

    const graph = buildEntityDependentGraph(manager, !!options.includeSelfReferences);

    let { filter } = options;

    if (!filter) {
        const observed = findEntityDependentObservers(manager, graph);

        filter = (dependent) => observed.has(dependent);
    }

    const remover = new EntityDependentsRemover(manager, filterEntityDependentGraph(graph, filter), chunkSize);

    return remover.execute(metadata, root);
}
