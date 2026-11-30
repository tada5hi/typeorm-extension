import { describe, expect, it } from 'vitest';
import {
    buildSnapshotCommentStatement,
    normalizeSnapshotCommentRows,
    readSnapshotComments,
} from '../../../../../../src/database/schema/snapshot/catalogue/comments';
import { createDataSource } from '../../../../../data/typeorm/factory';

describe('database/schema/snapshot/catalogue/comments', () => {
    it('reads the comments of cockroachdb, mssql and oracle and binds the schema', () => {
        const cockroach = buildSnapshotCommentStatement('cockroachdb', 'app');

        expect(cockroach?.sql).toContain('FROM pg_catalog.pg_description d');
        expect(cockroach?.sql).toContain('n.nspname = $1');
        expect(cockroach?.parameters).toEqual(['app']);
        expect(buildSnapshotCommentStatement('cockroachdb')?.sql).toContain('current_schema()');

        const mssql = buildSnapshotCommentStatement('mssql', 'app');

        expect(mssql?.sql).toContain('ep.name = \'MS_Description\'');
        expect(mssql?.sql).toContain('SCHEMA_ID(@0)');
        expect(mssql?.parameters).toEqual(['app']);

        expect(buildSnapshotCommentStatement('oracle')?.sql).toContain('FROM user_col_comments');
    });

    it('returns undefined where typeorm reads the comments', async () => {
        for (const type of ['postgres', 'mysql', 'mariadb', 'better-sqlite3'] as const) {
            expect(buildSnapshotCommentStatement(type)).toBeUndefined();
        }

        const dataSource = createDataSource();

        await dataSource.initialize();

        const queryRunner = dataSource.createQueryRunner();

        try {
            expect(await readSnapshotComments(queryRunner, ['user'])).toBeUndefined();
        } finally {
            await queryRunner.release();
            await dataSource.destroy();
        }
    });

    it('folds table and column comments and treats an empty one as none', () => {
        const result = normalizeSnapshotCommentRows([
            {
                table: 't',
                column: null,
                comment: 'the t',
            },
            {
                table: 't',
                column: 'a',
                comment: 'the a',
            },
            {
                table: 't',
                column: 'b',
                comment: '',
            },
            {
                table: 'u',
                column: null,
                comment: '',
            },
        ]);

        expect(result.get('t')).toEqual({ comment: 'the t', columns: new Map([['a', 'the a']]) });
        expect(result.get('u')).toEqual({ comment: null, columns: new Map() });
    });
});
