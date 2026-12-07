import type {
    EntityManager,
    EntityMetadata,
    ObjectLiteral,
    Repository,
    SelectQueryBuilder,
} from 'typeorm';
import { DriverError } from '../../../errors';
import { findEntityDependentComponents } from './graph';
import type { EntityDependentEdge, EntityDependentEntry, EntityDependentGraph } from './types';
import { identifyEntityDependent, readEntityDependentJoinValues } from './values';

const ALIAS = 'dependent';

/**
 * Values bound in one query at most (an IN list, a list of keys): below the
 * limits of oracle (1000 per list) and mssql (2100 per query).
 */
const MAX_VALUES = 500;

export class EntityDependentsRemover {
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
        this.components = findEntityDependentComponents(graph);
    }

    protected useVisiting(metadata: EntityMetadata) : Set<string> {
        let keys = this.visiting.get(metadata);

        if (!keys) {
            keys = new Set();
            this.visiting.set(metadata, keys);
        }

        return keys;
    }

    async execute(metadata: EntityMetadata, parent: ObjectLiteral) : Promise<number> {
        await this.removeDependentsOf(metadata, [{ row: parent, key: identifyEntityDependent(metadata, parent) }]);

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
                const item = readEntityDependentJoinValues(metadata, entry.row, edge);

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

        const visiting = this.useVisiting(metadata);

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
        const visiting = this.useVisiting(edge.metadata);

        let previous = new Set<string>();

        for (;;) {
            const rows = await this.createQuery(repository, edge, parents)
                .limit(this.chunkSize)
                .getMany();
            const keys = rows.map((row) => identifyEntityDependent(edge.metadata, row) as string);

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
            const itemKeys = items.map((row) => identifyEntityDependent(edge.metadata, row) as string);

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

            current.forEach((row) => keys.add(identifyEntityDependent(edge.metadata, row)));
        }

        return rows.filter((row) => keys.has(identifyEntityDependent(edge.metadata, row)));
    }
}
