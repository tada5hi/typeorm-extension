import type { EntityMetadata, ObjectLiteral } from 'typeorm';
import { OptionsError } from '../../../errors';
import type { EntityDependentEdge } from './types';

export function normalizeEntityDependentParent(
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
export function readEntityDependentJoinValues(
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
export function identifyEntityDependent(metadata: EntityMetadata, row: ObjectLiteral) : string | undefined {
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
