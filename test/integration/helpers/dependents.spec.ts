import type { EntitySubscriberInterface, RemoveEvent } from 'typeorm';
import { DataSource, EventSubscriber } from 'typeorm';
import {
    afterAll,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
} from 'vitest';
import { removeEntityDependents } from '../../../src';
import { CascadeItem, CascadeLeaf, CascadeRoot } from '../../data/entity/cascade';
import {
    createIntegrationDataSourceOptions,
    supportsSchemaMetadata,
    useIntegrationDriver,
} from '../../data/typeorm/integration';

const driver = useIntegrationDriver();

const records : string[] = [];

@EventSubscriber()
class RecordingSubscriber implements EntitySubscriberInterface {
    afterRemove(event: RemoveEvent<any>) {
        records.push(event.metadata.name);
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
            await queryRunner.dropTable('cascade_leaves', true);
            await queryRunner.dropTable('cascade_items', true);
            await queryRunner.dropTable('cascade_roots', true);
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
