import type { EntityManager, EntityMetadata, RelationMetadata } from 'typeorm';
import type { EntityDependentGraph } from './types';

export function buildEntityDependentGraph(manager: EntityManager, includeSelfReferences: boolean) : EntityDependentGraph {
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

export function filterEntityDependentGraph(
    graph: EntityDependentGraph,
    accept: (metadata: EntityMetadata, relation: RelationMetadata) => boolean,
) : EntityDependentGraph {
    const output : EntityDependentGraph = new Map();

    for (const [parent, edges] of graph) {
        output.set(parent, edges.filter((edge) => accept(edge.metadata, edge.relation)));
    }

    return output;
}

/**
 * The strongly connected components of the graph: entities which reach
 * each other through dependents (a self reference, or a cycle across
 * entities). Only their rows can form a cycle.
 */
export function findEntityDependentComponents(graph: EntityDependentGraph) : Map<EntityMetadata, number> {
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
