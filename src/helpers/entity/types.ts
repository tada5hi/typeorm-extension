import type { EntityMetadata, RelationMetadata } from 'typeorm';

export type EntityDependentsRemoveOptions = {
    /**
     * Rows loaded and removed at a time.
     *
     * default: 500
     */
    chunkSize?: number,

    /**
     * Whether to walk the relation of a dependent entity to the parent.
     * Replaces the default, which accepts an entity whose removal runs code
     * (an entity listener, or a subscriber with a remove hook), directly or
     * through a dependent of its own. A rejected relation is left to the
     * database cascade, with every row it reaches (the parent too, on a cycle).
     */
    filter?: (metadata: EntityMetadata, relation: RelationMetadata) => boolean,

    /**
     * Walk relations of an entity to itself (e.g. tree parents).
     *
     * default: false
     */
    includeSelfReferences?: boolean,

    /**
     * 'chunk': every remove of a chunk is its own transaction, the manager
     * must run none. 'caller': every chunk rides the manager's transaction,
     * which must be active.
     *
     * default: 'chunk'
     */
    transaction?: 'chunk' | 'caller',
};
