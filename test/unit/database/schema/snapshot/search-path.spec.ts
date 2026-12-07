import type { QueryRunner } from 'typeorm';
import { describe, expect, it } from 'vitest';
import { withSnapshotSearchPath } from '../../../../../src/database/schema/snapshot/search-path';

/**
 * A query runner which answers the search path statements and records them.
 */
class SearchPathRunner {
    readonly statements: [string, unknown[] | undefined][] = [];

    failRestore = false;

    readonly connection: { options: Record<string, unknown> };

    constructor(options: Record<string, unknown>) {
        this.connection = { options };
    }

    async query(sql: string, parameters?: unknown[]) {
        this.statements.push([sql, parameters]);

        if (sql === 'SHOW search_path') {
            return [{ search_path: '"$user", public' }];
        }

        if (this.failRestore && parameters?.[0] === '"$user", public') {
            throw new Error('restore failed');
        }

        return [];
    }

    asRunner() : QueryRunner {
        return this as unknown as QueryRunner;
    }
}

const PIN = 'SELECT set_config(\'search_path\', quote_ident($1), false)';
const RESTORE = 'SELECT set_config(\'search_path\', $1, false)';

describe('database/schema/snapshot/search-path', () => {
    it('leaves other drivers alone', async () => {
        const runner = new SearchPathRunner({ type: 'better-sqlite3' });

        expect(await withSnapshotSearchPath(runner.asRunner(), 'main', async () => 'x')).toBe('x');
        expect(runner.statements).toEqual([]);
    });

    it('pins the schema and restores the previous path', async () => {
        for (const type of ['postgres', 'cockroachdb']) {
            const runner = new SearchPathRunner({ type });

            expect(await withSnapshotSearchPath(runner.asRunner(), 'app', async () => 'x')).toBe('x');
            expect(runner.statements).toEqual([
                ['SHOW search_path', undefined],
                [PIN, ['app']],
                [RESTORE, ['"$user", public']],
            ]);
        }
    });

    it('restores after a failing read and keeps its error over a failing restore', async () => {
        const runner = new SearchPathRunner({ type: 'postgres' });

        await expect(withSnapshotSearchPath(runner.asRunner(), 'app', async () => {
            throw new Error('read failed');
        })).rejects.toThrow('read failed');
        expect(runner.statements[2]).toEqual([RESTORE, ['"$user", public']]);

        runner.failRestore = true;

        await expect(withSnapshotSearchPath(runner.asRunner(), 'app', async () => {
            throw new Error('read failed');
        })).rejects.toThrow('read failed');
    });

    it('propagates a failing restore after a successful read', async () => {
        const runner = new SearchPathRunner({ type: 'postgres' });

        runner.failRestore = true;

        await expect(withSnapshotSearchPath(runner.asRunner(), 'app', async () => 'x')).rejects.toThrow('restore failed');
    });
});
