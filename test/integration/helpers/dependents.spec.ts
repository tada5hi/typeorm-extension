import type { EntitySubscriberInterface, QueryRunner, RemoveEvent } from 'typeorm';
import { DataSource, EventSubscriber } from 'typeorm';
import {
    afterAll,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
} from 'vitest';
import { DriverError, removeEntityDependents } from '../../../src';
import {
    CascadeItem,
    CascadeLeaf,
    CascadeNode,
    CascadeRoot,
} from '../../data/entity/cascade';
import {
    createIntegrationDataSourceOptions,
    supportsSchemaMetadata,
    supportsSelfCascade,
    useIntegrationDriver,
} from '../../data/typeorm/integration';

const driver = useIntegrationDriver();

async function dropTables(queryRunner: QueryRunner) {
    for (const table of ['cascade_leaves', 'cascade_items', 'cascade_nodes', 'cascade_roots']) {
        await queryRunner.dropTable(table, true);
    }
}

const records : string[] = [];

const nodes : number[] = [];

@EventSubscriber()
class RecordingSubscriber implements EntitySubscriberInterface {
    afterRemove(event: RemoveEvent<any>) {
        records.push(event.metadata.name);

        if (event.metadata.target === CascadeNode) {
            nodes.push(event.entityId as number);
        }
    }
}

describe.runIf(supportsSchemaMetadata(driver))(`src/helpers/entity/dependents (${driver})`, () => {
    let dataSource : DataSource;

    beforeAll(async () => {
        dataSource = new DataSource(createIntegrationDataSourceOptions(
            [CascadeRoot, CascadeItem, CascadeLeaf],
            { subscribers: [RecordingSubscriber] },
        ));
        await dataSource.initialize();
    });

    afterAll(async () => {
        if (dataSource?.isInitialized) {
            await dataSource.destroy();
        }
    });

    beforeEach(async () => {
        const queryRunner = dataSource.createQueryRunner();

        try {
            await dropTables(queryRunner);
        } finally {
            await queryRunner.release();
        }

        await dataSource.synchronize(false);
        records.length = 0;
    });

    it('should remove composite keyed dependents through the repository', async () => {
        const roots = dataSource.getRepository(CascadeRoot);
        const items = dataSource.getRepository(CascadeItem);
        const leaves = dataSource.getRepository(CascadeLeaf);

        const root = await roots.save(roots.create({ code: 'r1' }));
        const other = await roots.save(roots.create({ code: 'r2' }));

        for (const rootId of [root.id, other.id]) {
            for (const key of ['a', 'b', 'c']) {
                await items.save(items.create({ rootId, key }));
                await leaves.save(leaves.create({ itemRootId: rootId, itemKey: key }));
            }
        }

        records.length = 0;

        const removed = await removeEntityDependents(dataSource.manager, CascadeRoot, root, { chunkSize: 2 });

        expect(removed).toEqual(6);
        expect(records.filter((name) => name === 'CascadeItem')).toHaveLength(3);
        expect(records.filter((name) => name === 'CascadeLeaf')).toHaveLength(3);
        expect(await items.countBy({ rootId: root.id })).toEqual(0);
        expect(await leaves.countBy({ itemRootId: other.id })).toEqual(3);
        expect(await roots.countBy({ id: root.id })).toEqual(1);
    });
});

describe.runIf(supportsSelfCascade(driver))(`src/helpers/entity/dependents, self references (${driver})`, () => {
    let dataSource : DataSource;

    beforeAll(async () => {
        dataSource = new DataSource(createIntegrationDataSourceOptions(
            [CascadeRoot, CascadeNode],
            { subscribers: [RecordingSubscriber] },
        ));
        await dataSource.initialize();
    });

    afterAll(async () => {
        if (dataSource?.isInitialized) {
            await dataSource.destroy();
        }
    });

    beforeEach(async () => {
        const queryRunner = dataSource.createQueryRunner();

        try {
            await dropTables(queryRunner);
        } finally {
            await queryRunner.release();
        }

        await dataSource.synchronize(false);
        records.length = 0;
        nodes.length = 0;
    });

    it('should remove a tree below a parent in batches, children first', async () => {
        const roots = dataSource.getRepository(CascadeRoot);
        const repository = dataSource.getRepository(CascadeNode);

        const root = await roots.save(roots.create({ code: 'r1' }));
        const top = await repository.save(repository.create({ rootId: root.id, parentId: null }));
        const middle = [];

        for (let i = 0; i < 3; i++) {
            middle.push(await repository.save(repository.create({ rootId: root.id, parentId: top.id })));
        }

        const bottom = await repository.save(repository.create({ rootId: root.id, parentId: middle[2].id }));

        const removed = await removeEntityDependents(dataSource.manager, CascadeNode, top, {
            includeSelfReferences: true,
            chunkSize: 2,
        });

        expect(removed).toEqual(4);
        expect(nodes.indexOf(bottom.id)).toBeLessThan(nodes.indexOf(middle[2].id));
        expect([...nodes].sort()).toEqual([...middle.map((node) => node.id), bottom.id].sort());
        expect(await repository.countBy({ id: top.id })).toEqual(1);
    });

    it('should refuse rows referencing each other in a cycle', async () => {
        const roots = dataSource.getRepository(CascadeRoot);
        const repository = dataSource.getRepository(CascadeNode);

        const root = await roots.save(roots.create({ code: 'r1' }));
        const first = await repository.save(repository.create({ rootId: root.id, parentId: null }));
        const second = await repository.save(repository.create({ rootId: root.id, parentId: first.id }));

        await repository.update({ id: first.id }, { parentId: second.id });

        await expect(removeEntityDependents(dataSource.manager, CascadeNode, first, { includeSelfReferences: true }))
            .rejects.toThrow(DriverError);
        expect(await repository.count()).toEqual(2);
    });
});
