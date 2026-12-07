import type { EntityMetadata, ObjectLiteral, RelationMetadata } from 'typeorm';

export type EntityDependentEdge = {
    metadata: EntityMetadata,
    relation: RelationMetadata,
};

/**
 * The relations by the entity they reference: the parent's entity.
 */
export type EntityDependentGraph = Map<EntityMetadata, EntityDependentEdge[]>;

export type EntityDependentEntry = {
    row: ObjectLiteral,
    key: string | undefined,
};
