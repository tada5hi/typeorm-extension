import { CascadeAlias } from './cascade-alias';
import { CascadeItem } from './cascade-item';
import { CascadeLeaf } from './cascade-leaf';
import { CascadeLoose } from './cascade-loose';
import { CascadeNode } from './cascade-node';
import { CascadeNote } from './cascade-note';
import { CascadeRoot } from './cascade-root';

export {
    CascadeAlias,
    CascadeItem,
    CascadeLeaf,
    CascadeLoose,
    CascadeNode,
    CascadeNote,
    CascadeRoot,
};

/**
 * The cascade fixtures, for a data source of their own.
 */
export const CASCADE_ENTITIES = [
    CascadeRoot,
    CascadeItem,
    CascadeLeaf,
    CascadeNote,
    CascadeAlias,
    CascadeNode,
    CascadeLoose,
];
