/* eslint-disable max-classes-per-file */
import {
    AfterRemove,
    Column,
    DataSource,
    DeleteDateColumn,
    Entity,
    EventSubscriber,
    IsNull,
    JoinColumn,
    ManyToOne,
    PrimaryGeneratedColumn,
    SelectQueryBuilder,
} from 'typeorm';
import type {
    EntitySubscriberInterface,
    Logger,
    ObjectLiteral,
    RemoveEvent,
} from 'typeorm';
import {
    afterEach,
    describe,
    expect,
    it,
    vi,
} from 'vitest';
import { DriverError, OptionsError, removeEntityDependents } from '../../../src';
import {
    CASCADE_ENTITIES,
    CascadeAlias,
    CascadeItem,
    CascadeLeaf,
    CascadeLoose,
    CascadeNode,
    CascadeNote,
    CascadeRoot,
} from '../../data/entity/cascade';
import { createDataSourceOptions } from '../../data/typeorm/factory';

type RemoveRecord = {
    name: string,
    id: string,
    entity: ObjectLiteral,
};

const records : RemoveRecord[] = [];
const queries : string[] = [];
const failure = { key: undefined as string | undefined };
const hook = { afterRemove: undefined as ((event: RemoveEvent<any>) => Promise<void>) | undefined };

@EventSubscriber()
class RecordingSubscriber implements EntitySubscriberInterface {
    beforeRemove(event: RemoveEvent<any>) {
        if (
            failure.key &&
            event.metadata.target === CascadeItem &&
            event.entity?.key === failure.key
        ) {
            throw new Error('remove failed');
        }
    }

    async afterRemove(event: RemoveEvent<any>) {
        records.push({
            name: event.metadata.name,
            id: JSON.stringify(event.entityId),
            entity: { ...event.entity },
        });

        if (hook.afterRemove) {
            await hook.afterRemove(event);
        }
    }
}

@EventSubscriber()
class NoteSubscriber implements EntitySubscriberInterface<CascadeNote> {
    listenTo() {
        return CascadeNote;
    }

    afterRemove(event: RemoveEvent<CascadeNote>) {
        records.push({
            name: event.metadata.name,
            id: JSON.stringify(event.entityId),
            entity: { ...event.entity },
        });
    }
}

@Entity({ name: 'cascade_archived' })
class CascadeArchived {
    @PrimaryGeneratedColumn()
    id: number;

    @Column({ type: 'int' })
    rootId: number;

    @ManyToOne(() => CascadeRoot, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'rootId' })
    root?: CascadeRoot;

    @DeleteDateColumn()
    deletedAt?: Date | null;
}

@Entity({ name: 'cascade_hidden' })
class CascadeHidden {
    @PrimaryGeneratedColumn()
    id: number;

    @Column({ type: 'int' })
    rootId: number;

    @ManyToOne(() => CascadeRoot, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'rootId' })
    root?: CascadeRoot;

    @Column({
        type: 'varchar', 
        unique: true, 
        select: false, 
    })
    code: string;
}

@Entity({ name: 'cascade_hidden_leaves' })
class CascadeHiddenLeaf {
    @PrimaryGeneratedColumn()
    id: number;

    @Column({ type: 'varchar' })
    hiddenCode: string;

    @ManyToOne(() => CascadeHidden, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'hiddenCode', referencedColumnName: 'code' })
    hidden?: CascadeHidden;
}

@Entity({ name: 'cascade_coded' })
class CascadeCoded {
    @PrimaryGeneratedColumn()
    id: number;

    @Column({
        type: 'varchar', 
        unique: true, 
        nullable: true, 
    })
    code: string | null;

    @Column({ type: 'varchar', nullable: true })
    parentCode: string | null;

    @ManyToOne(() => CascadeCoded, { onDelete: 'CASCADE', nullable: true })
    @JoinColumn({ name: 'parentCode', referencedColumnName: 'code' })
    parent?: CascadeCoded | null;
}

@Entity({ name: 'cascade_listened' })
class CascadeListened {
    @PrimaryGeneratedColumn()
    id: number;

    @Column({ type: 'int' })
    rootId: number;

    @ManyToOne(() => CascadeRoot, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'rootId' })
    root?: CascadeRoot;

    @AfterRemove()
    recordRemove() {
        records.push({
            name: 'CascadeListened', 
            id: JSON.stringify(this.id), 
            entity: { ...this }, 
        });
    }
}

@EventSubscriber()
class InsertSubscriber implements EntitySubscriberInterface {
    afterInsert() {
        // observes no remove
    }
}

const logger : Logger = {
    logQuery: (query: string) => {
        queries.push(query); 
    },
    logQueryError: () => {},
    logQuerySlow: () => {},
    logSchemaBuild: () => {},
    logMigration: () => {},
    log: () => {},
};

let dataSource : DataSource | undefined;

async function setup(
    subscribers: (new () => EntitySubscriberInterface)[] = [RecordingSubscriber],
    entities: (new () => ObjectLiteral)[] = [],
) {
    dataSource = new DataSource({
        ...createDataSourceOptions(),
        entities: [...CASCADE_ENTITIES, ...entities],
        subscribers,
        synchronize: true,
        logger,
    } as any);
    await dataSource.initialize();

    const roots = dataSource.getRepository(CascadeRoot);
    const root = await roots.save(roots.create({ code: 'r1' }));
    const other = await roots.save(roots.create({ code: 'r2' }));

    const items = dataSource.getRepository(CascadeItem);
    const leaves = dataSource.getRepository(CascadeLeaf);

    for (const [rootId, key] of [[root.id, 'a'], [root.id, 'b'], [other.id, 'a']] as const) {
        await items.save(items.create({ rootId, key }));
        await leaves.save([
            leaves.create({ itemRootId: rootId, itemKey: key }),
            leaves.create({ itemRootId: rootId, itemKey: key }),
        ]);
    }

    const notes = dataSource.getRepository(CascadeNote);

    await notes.save([notes.create({ rootId: root.id }), notes.create({ rootId: other.id })]);

    const aliases = dataSource.getRepository(CascadeAlias);

    await aliases.save([aliases.create({ rootCode: 'r1' }), aliases.create({ rootCode: 'r2' })]);

    const nodes = dataSource.getRepository(CascadeNode);
    const parent = await nodes.save(nodes.create({ rootId: root.id, parentId: null }));

    await nodes.save(nodes.create({ rootId: root.id, parentId: parent.id }));

    const looses = dataSource.getRepository(CascadeLoose);

    await looses.save(looses.create({ rootId: root.id }));

    records.length = 0;
    queries.length = 0;

    return {
        dataSource, 
        root, 
        other, 
    };
}

async function count(ds: DataSource, target: new () => ObjectLiteral) {
    return ds.getRepository(target).count();
}

function names() {
    return records.map((record) => record.name).sort();
}

const ROOT_DEPENDENTS = [
    'CascadeAlias',
    'CascadeItem', 
    'CascadeItem',
    'CascadeLeaf', 
    'CascadeLeaf', 
    'CascadeLeaf', 
    'CascadeLeaf',
    'CascadeNode', 
    'CascadeNode',
    'CascadeNote',
];

describe('src/helpers/entity/dependents', () => {
    afterEach(async () => {
        failure.key = undefined;
        hook.afterRemove = undefined;
        vi.restoreAllMocks();

        if (dataSource?.isInitialized) {
            await dataSource.destroy();
        }

        dataSource = undefined;
    });

    it('should remove every cascaded dependent through the repository', async () => {
        const { dataSource: ds, root } = await setup();

        const removed = await removeEntityDependents(ds.manager, CascadeRoot, root);

        expect(names()).toEqual(ROOT_DEPENDENTS);
        expect(new Set(records.map((record) => `${record.name}${record.id}`)).size).toEqual(records.length);
        expect(removed).toEqual(ROOT_DEPENDENTS.length);
        expect(await ds.getRepository(CascadeRoot).findOneBy({ id: root.id })).not.toBeNull();

        // the other root keeps its dependents
        expect(await count(ds, CascadeItem)).toEqual(1);
        expect(await count(ds, CascadeLeaf)).toEqual(2);
        expect(await count(ds, CascadeNote)).toEqual(1);
        expect(await count(ds, CascadeAlias)).toEqual(1);
        expect(await count(ds, CascadeNode)).toEqual(0);
    });

    it('should remove a dependent\'s dependents before the dependent', async () => {
        const { dataSource: ds, root } = await setup();

        await removeEntityDependents(ds.manager, CascadeRoot, root);

        const itemIndex = (key: string) => records.findIndex(
            (record) => record.name === 'CascadeItem' &&
                record.id === JSON.stringify({ rootId: root.id, key }),
        );

        const leaves = records
            .map((record, index) => ({ record, index }))
            .filter(({ record }) => record.name === 'CascadeLeaf');

        expect(leaves).toHaveLength(4);

        for (const { record, index } of leaves) {
            const item = itemIndex(record.entity.itemKey);

            expect(item).toBeGreaterThan(-1);
            expect(index).toBeLessThan(item);
        }
    });

    it('should remove dependents in chunks', async () => {
        const { dataSource: ds, root } = await setup();

        const items = ds.getRepository(CascadeItem);

        for (const key of ['c', 'd', 'e']) {
            await items.save(items.create({ rootId: root.id, key }));
        }

        const spy = vi.spyOn(SelectQueryBuilder.prototype, 'getMany');

        const removed = await removeEntityDependents(ds.manager, CascadeRoot, root, { chunkSize: 2 });

        expect(removed).toEqual(ROOT_DEPENDENTS.length + 3);
        expect(records.filter((record) => record.name === 'CascadeItem')).toHaveLength(5);
        expect(await items.countBy({ rootId: root.id })).toEqual(0);

        const lengths : number[] = [];

        for (const result of spy.mock.results) {
            lengths.push((await result.value).length);
        }

        expect(lengths.length).toBeGreaterThan(0);
        expect(Math.max(...lengths)).toBeLessThanOrEqual(2);
    });

    it('should read the dependents of a chunk together', async () => {
        const { dataSource: ds, root } = await setup();
        const items = ds.getRepository(CascadeItem);
        const leaves = ds.getRepository(CascadeLeaf);

        for (const key of ['c', 'd', 'e']) {
            await items.save(items.create({ rootId: root.id, key }));
            await leaves.save(leaves.create({ itemRootId: root.id, itemKey: key }));
        }

        queries.length = 0;

        const removed = await removeEntityDependents(ds.manager, CascadeRoot, root);

        expect(removed).toEqual(ROOT_DEPENDENTS.length + 6);

        // the helper's reads, not the ones repository.remove runs itself
        const reads = queries.filter((query) => query.startsWith('SELECT') && query.includes('FROM "cascade_leaves" "dependent"'));

        // one read for the leaves of all five items, not one per item
        expect(reads).toHaveLength(1);
    });

    it('should match every column of a composite foreign key', async () => {
        const {
            dataSource: ds, 
            root, 
            other, 
        } = await setup();

        await removeEntityDependents(ds.manager, CascadeRoot, root);

        const leaves = await ds.getRepository(CascadeLeaf).find();

        expect(leaves).toHaveLength(2);

        for (const leaf of leaves) {
            expect(leaf.itemRootId).toEqual(other.id);
            expect(leaf.itemKey).toEqual('a');
        }
    });

    it('should read the referenced column of a foreign key to a unique column', async () => {
        const { dataSource: ds, root } = await setup();

        await removeEntityDependents(ds.manager, CascadeRoot, { id: root.id, code: root.code });

        expect(records.filter((record) => record.name === 'CascadeAlias')).toHaveLength(1);

        const aliases = await ds.getRepository(CascadeAlias).find();

        expect(aliases.map((alias) => alias.rootCode)).toEqual(['r2']);
    });

    it('should accept a scalar for a single primary key', async () => {
        const { dataSource: ds, root } = await setup();

        const removed = await removeEntityDependents(ds.manager, CascadeRoot, root.id, { filter: (metadata) => metadata.target !== CascadeAlias });

        expect(removed).toEqual(ROOT_DEPENDENTS.length - 1);
        expect(names()).not.toContain('CascadeAlias');
    });

    it('should refuse a scalar for a composite primary key', async () => {
        const { dataSource: ds } = await setup();

        await expect(removeEntityDependents(ds.manager, CascadeItem, 'a')).rejects.toThrow(OptionsError);
        expect(records).toHaveLength(0);
    });

    it('should refuse a parent missing a referenced value', async () => {
        const { dataSource: ds, root } = await setup();

        await expect(removeEntityDependents(ds.manager, CascadeRoot, { id: root.id })).rejects.toThrow(OptionsError);
        expect(records).toHaveLength(0);
        expect(await count(ds, CascadeItem)).toEqual(3);
    });

    it('should leave a SET NULL relation alone', async () => {
        const { dataSource: ds, root } = await setup();

        await removeEntityDependents(ds.manager, CascadeRoot, root);

        expect(names()).not.toContain('CascadeLoose');
        expect(await ds.getRepository(CascadeLoose).countBy({ rootId: root.id })).toEqual(1);
    });

    it('should skip self references by default', async () => {
        const { dataSource: ds } = await setup();
        const [parent] = await ds.getRepository(CascadeNode).find({ where: { parentId: IsNull() }, order: { id: 'ASC' } });

        const removed = await removeEntityDependents(ds.manager, CascadeNode, parent);

        expect(removed).toEqual(0);
        expect(records).toHaveLength(0);
    });

    it('should include self references if asked', async () => {
        const { dataSource: ds } = await setup();
        const nodes = await ds.getRepository(CascadeNode).find({ order: { id: 'ASC' } });
        const parent = nodes[0];
        const child = nodes[1];

        const removed = await removeEntityDependents(ds.manager, CascadeNode, parent, { includeSelfReferences: true });

        expect(removed).toEqual(1);
        expect(records.map((record) => record.id)).toEqual([JSON.stringify(child.id)]);
    });

    it('should remove a tree below a root once per row if self references are included', async () => {
        const { dataSource: ds, root } = await setup();
        const nodes = await ds.getRepository(CascadeNode).find({ order: { id: 'ASC' } });

        const removed = await removeEntityDependents(ds.manager, CascadeRoot, root, { includeSelfReferences: true });

        expect(removed).toEqual(ROOT_DEPENDENTS.length);

        const order = records
            .filter((record) => record.name === 'CascadeNode')
            .map((record) => record.id);

        expect(order).toEqual([
            JSON.stringify(nodes[1].id),
            JSON.stringify(nodes[0].id),
        ]);
    });

    it('should not walk into a row which references itself', async () => {
        const { dataSource: ds } = await setup();
        const nodes = ds.getRepository(CascadeNode);
        const [parent, child] = await nodes.find({ order: { id: 'ASC' } });

        await nodes.update({ id: parent.id }, { parentId: parent.id });

        const removed = await removeEntityDependents(ds.manager, CascadeNode, parent, { includeSelfReferences: true });

        expect(removed).toEqual(1);
        expect(records.map((record) => record.id)).toEqual([JSON.stringify(child.id)]);
        expect(await nodes.countBy({ id: parent.id })).toEqual(1);
    });

    it('should read past a parent which references itself in chunks', async () => {
        const { dataSource: ds, root } = await setup();
        const nodes = ds.getRepository(CascadeNode);
        const [parent, child] = await nodes.find({ order: { id: 'ASC' } });
        const sibling = await nodes.save(nodes.create({ rootId: root.id, parentId: parent.id }));

        await nodes.update({ id: parent.id }, { parentId: parent.id });

        const removed = await removeEntityDependents(ds.manager, CascadeNode, parent, {
            includeSelfReferences: true,
            chunkSize: 1,
        });

        expect(removed).toEqual(2);
        expect(records.map((record) => record.id)).toEqual([
            JSON.stringify(child.id),
            JSON.stringify(sibling.id),
        ]);
        expect(await nodes.countBy({ id: parent.id })).toEqual(1);
    });

    it('should not remove a parent given by a unique column which references itself', async () => {
        const { dataSource: ds } = await setup(undefined, [CascadeCoded]);
        const coded = ds.getRepository(CascadeCoded);

        await coded.save(coded.create({ code: 'p', parentCode: null }));
        await coded.update({ code: 'p' }, { parentCode: 'p' });
        await coded.save(coded.create({ code: 'c', parentCode: 'p' }));
        await coded.save(coded.create({ code: null, parentCode: 'p' }));
        records.length = 0;

        const removed = await removeEntityDependents(ds.manager, CascadeCoded, { code: 'p' }, { includeSelfReferences: true });

        expect(removed).toEqual(2);
        expect(records.map((record) => record.entity.code)).toEqual(['c', null]);
        expect(await coded.countBy({ code: 'p' })).toEqual(1);
    });

    it('should refuse a cycle through a parent given by a unique column', async () => {
        const { dataSource: ds } = await setup(undefined, [CascadeCoded]);
        const coded = ds.getRepository(CascadeCoded);

        await coded.save(coded.create({ code: 'a', parentCode: null }));
        await coded.save(coded.create({ code: 'b', parentCode: 'a' }));
        await coded.update({ code: 'a' }, { parentCode: 'b' });
        records.length = 0;

        await expect(removeEntityDependents(ds.manager, CascadeCoded, { code: 'a' }, { includeSelfReferences: true }))
            .rejects.toThrow(DriverError);
        expect(records).toHaveLength(0);
        expect(await coded.count()).toEqual(2);
    });

    it('should refuse rows referencing each other in a cycle', async () => {
        const { dataSource: ds, root } = await setup();
        const nodes = ds.getRepository(CascadeNode);
        const [first, second] = await nodes.find({ order: { id: 'ASC' } });

        await nodes.update({ id: first.id }, { parentId: second.id });

        await expect(removeEntityDependents(ds.manager, CascadeRoot, root, { includeSelfReferences: true }))
            .rejects.toThrow(DriverError);
        expect(await nodes.count()).toEqual(2);
    });

    it('should refuse a cycle through the parent before removing it', async () => {
        const { dataSource: ds } = await setup();
        const nodes = ds.getRepository(CascadeNode);
        const [first, second] = await nodes.find({ order: { id: 'ASC' } });

        await nodes.update({ id: first.id }, { parentId: second.id });

        await expect(removeEntityDependents(ds.manager, CascadeNode, first, { includeSelfReferences: true }))
            .rejects.toThrow(DriverError);
        await expect(removeEntityDependents(ds.manager, CascadeNode, { id: first.id }, { includeSelfReferences: true }))
            .rejects.toThrow(DriverError);
        expect(records).toHaveLength(0);
        expect(await nodes.count()).toEqual(2);
    });

    it('should remove a chain of self references below the parent', async () => {
        const { dataSource: ds, root } = await setup();
        const nodes = ds.getRepository(CascadeNode);
        let previous = (await nodes.find({ order: { id: 'ASC' } }))[1];

        for (let i = 0; i < 200; i++) {
            previous = await nodes.save(nodes.create({ rootId: root.id, parentId: previous.id }));
        }

        const removed = await removeEntityDependents(ds.manager, CascadeRoot, root, { includeSelfReferences: true });

        expect(removed).toEqual(ROOT_DEPENDENTS.length + 200);
        expect(records.filter((record) => record.name === 'CascadeNode')[0].id).toEqual(JSON.stringify(previous.id));
        expect(await nodes.count()).toEqual(0);
    });

    it('should remove a row reached twice once', async () => {
        const { dataSource: ds, root } = await setup();
        const nodes = ds.getRepository(CascadeNode);
        const [first, second] = await nodes.find({ order: { id: 'ASC' } });
        const third = await nodes.save(nodes.create({ rootId: root.id, parentId: second.id }));

        // first is reached from the root and from third
        await nodes.update({ id: first.id }, { parentId: third.id });
        await nodes.update({ id: second.id }, { parentId: null });

        const removed = await removeEntityDependents(ds.manager, CascadeRoot, root, { includeSelfReferences: true });

        expect(removed).toEqual(ROOT_DEPENDENTS.length + 1);
        expect(records.filter((record) => record.name === 'CascadeNode').map((record) => record.id)).toEqual([
            JSON.stringify(first.id),
            JSON.stringify(third.id),
            JSON.stringify(second.id),
        ]);
        expect(await nodes.count()).toEqual(0);
    });

    it('should not remove a row a subscriber moved to another parent meanwhile', async () => {
        const {
            dataSource: ds, 
            root, 
            other, 
        } = await setup();
        const nodes = ds.getRepository(CascadeNode);
        const [first, second] = await nodes.find({ order: { id: 'ASC' } });
        const third = await nodes.save(nodes.create({ rootId: root.id, parentId: null }));

        hook.afterRemove = async (event) => {
            if (event.metadata.target === CascadeNode && event.entityId === second.id) {
                await event.manager.update(CascadeNode, { id: third.id }, { rootId: other.id });
            }
        };

        const removed = await removeEntityDependents(ds.manager, CascadeRoot, root, { includeSelfReferences: true });

        expect(removed).toEqual(ROOT_DEPENDENTS.length);
        expect(records.filter((record) => record.name === 'CascadeNode').map((record) => record.id)).toEqual([
            JSON.stringify(second.id),
            JSON.stringify(first.id),
        ]);
        expect(await nodes.findOneBy({ id: third.id })).toMatchObject({ rootId: other.id });
    });

    it('should remove a soft-deleted dependent too', async () => {
        const { dataSource: ds, root } = await setup(undefined, [CascadeArchived]);
        const archived = ds.getRepository(CascadeArchived);
        const row = await archived.save(archived.create({ rootId: root.id }));

        await archived.softRemove(row);
        records.length = 0;

        await removeEntityDependents(ds.manager, CascadeRoot, root);

        expect(records.filter((record) => record.name === 'CascadeArchived')).toHaveLength(1);
        expect(await archived.count({ withDeleted: true })).toEqual(0);
    });

    it('should read a referenced column which is not selected by default', async () => {
        const { dataSource: ds, root } = await setup(undefined, [CascadeHidden, CascadeHiddenLeaf]);
        const hidden = ds.getRepository(CascadeHidden);
        const leaves = ds.getRepository(CascadeHiddenLeaf);

        await hidden.save(hidden.create({ rootId: root.id, code: 'h1' }));
        await leaves.save(leaves.create({ hiddenCode: 'h1' }));
        records.length = 0;

        await removeEntityDependents(ds.manager, CascadeRoot, root);

        expect(records.filter((record) => record.name.startsWith('CascadeHidden')).map((record) => record.name))
            .toEqual(['CascadeHiddenLeaf', 'CascadeHidden']);
    });

    it('should count an entity listener as observing its entity', async () => {
        const { dataSource: ds, root } = await setup([], [CascadeListened]);
        const listened = ds.getRepository(CascadeListened);

        await listened.save(listened.create({ rootId: root.id }));
        records.length = 0;

        const removed = await removeEntityDependents(ds.manager, CascadeRoot, root);

        expect(removed).toEqual(1);
        expect(names()).toEqual(['CascadeListened']);
    });

    it('should not count a subscriber without remove hooks as observing', async () => {
        const { dataSource: ds, root } = await setup([InsertSubscriber]);

        const removed = await removeEntityDependents(ds.manager, CascadeRoot, root);

        expect(removed).toEqual(0);
        expect(queries.filter((query) => query.startsWith('SELECT'))).toHaveLength(0);
    });

    it('should leave entities no subscriber observes to the database cascade', async () => {
        const { dataSource: ds, root } = await setup([NoteSubscriber]);

        const removed = await removeEntityDependents(ds.manager, CascadeRoot, root);

        expect(removed).toEqual(1);
        expect(names()).toEqual(['CascadeNote']);

        const reads = queries.filter((query) => query.startsWith('SELECT'));

        expect(reads.some((query) => query.includes('cascade_items'))).toBeFalsy();
        expect(reads.some((query) => query.includes('cascade_leaves'))).toBeFalsy();

        await ds.getRepository(CascadeRoot).remove(root);

        expect(await count(ds, CascadeItem)).toEqual(1);
        expect(await count(ds, CascadeLeaf)).toEqual(2);
    });

    it('should walk an unobserved entity which leads to an observed one', async () => {
        @EventSubscriber()
        class LeafSubscriber implements EntitySubscriberInterface<CascadeLeaf> {
            listenTo() {
                return CascadeLeaf;
            }

            afterRemove(event: RemoveEvent<CascadeLeaf>) {
                records.push({
                    name: event.metadata.name, 
                    id: JSON.stringify(event.entityId), 
                    entity: {}, 
                });
            }
        }

        const { dataSource: ds, root } = await setup([LeafSubscriber]);

        const removed = await removeEntityDependents(ds.manager, CascadeRoot, root);

        expect(names()).toEqual(['CascadeLeaf', 'CascadeLeaf', 'CascadeLeaf', 'CascadeLeaf']);
        // the items are removed through the repository too, to reach the leaves
        expect(removed).toEqual(6);
    });

    it('should count a subscriber of Object as observing every entity', async () => {
        @EventSubscriber()
        class ObjectSubscriber implements EntitySubscriberInterface {
            listenTo() {
                return Object;
            }

            afterRemove() {
                // observes every remove
            }
        }

        const { dataSource: ds, root } = await setup([ObjectSubscriber]);

        expect(await removeEntityDependents(ds.manager, CascadeRoot, root)).toEqual(ROOT_DEPENDENTS.length);
    });

    it('should only walk relations the filter accepts', async () => {
        const { dataSource: ds, root } = await setup();

        const removed = await removeEntityDependents(ds.manager, CascadeRoot, root, { filter: (metadata, relation) => metadata.target === CascadeNote && relation.propertyName === 'root' });

        expect(removed).toEqual(1);
        expect(names()).toEqual(['CascadeNote']);
    });

    it('should refuse \'chunk\' inside a transaction', async () => {
        const { dataSource: ds, root } = await setup();

        await expect(ds.manager.transaction(
            (manager) => removeEntityDependents(manager, CascadeRoot, root),
        )).rejects.toThrow(OptionsError);
        expect(records).toHaveLength(0);
    });

    it('should refuse \'caller\' outside a transaction', async () => {
        const { dataSource: ds, root } = await setup();

        await expect(removeEntityDependents(ds.manager, CascadeRoot, root, { transaction: 'caller' })).rejects.toThrow(OptionsError);
        expect(records).toHaveLength(0);
    });

    it('should ride the caller\'s transaction', async () => {
        const { dataSource: ds, root } = await setup();

        await expect(ds.manager.transaction(async (manager) => {
            const removed = await removeEntityDependents(manager, CascadeRoot, root, { transaction: 'caller' });

            expect(removed).toEqual(ROOT_DEPENDENTS.length);

            throw new Error('rollback');
        })).rejects.toThrow('rollback');

        expect(await count(ds, CascadeItem)).toEqual(3);
        expect(await count(ds, CascadeLeaf)).toEqual(6);
        expect(await count(ds, CascadeNote)).toEqual(2);
        expect(await count(ds, CascadeNode)).toEqual(2);
    });

    it('should finish the job when run again after a failure', async () => {
        const { dataSource: ds, root } = await setup();

        failure.key = 'b';
        await expect(removeEntityDependents(ds.manager, CascadeRoot, root, { chunkSize: 2 })).rejects.toThrow('remove failed');

        // the leaves went in chunks of their own, the chunk of items rolled back
        const first = records.length;

        expect(names().filter((name) => name === 'CascadeLeaf')).toHaveLength(4);
        expect(names()).not.toContain('CascadeItem');
        expect(await count(ds, CascadeItem)).toEqual(3);

        failure.key = undefined;

        const removed = await removeEntityDependents(ds.manager, CascadeRoot, root, { chunkSize: 2 });

        expect(first + removed).toEqual(ROOT_DEPENDENTS.length);
        expect(names()).toEqual(ROOT_DEPENDENTS);
    });

    it('should refuse to loop on rows a remove does not delete', async () => {
        const { dataSource: ds, root } = await setup();

        await ds.query('CREATE TRIGGER keep_notes BEFORE DELETE ON cascade_notes BEGIN SELECT RAISE(IGNORE); END');

        await expect(removeEntityDependents(ds.manager, CascadeRoot, root, { chunkSize: 1 })).rejects.toThrow(DriverError);
    });

    it('should refuse a non positive chunk size', async () => {
        const { dataSource: ds, root } = await setup();

        for (const chunkSize of [0, -1, 1.5, NaN]) {
            await expect(removeEntityDependents(ds.manager, CascadeRoot, root, { chunkSize })).rejects.toThrow(OptionsError);
        }

        expect(records).toHaveLength(0);
    });
});
