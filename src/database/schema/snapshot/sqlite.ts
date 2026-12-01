import type { SnapshotReader } from './types';

export const readSqliteSnapshot: SnapshotReader = async ({ dataSource, isExcluded }) => {
    const rows: {
        type: string, 
        name: string, 
        tbl_name: string, 
        sql: string 
    }[] = await dataSource.query(
        'SELECT type, name, tbl_name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE \'sqlite_%\'',
    );

    return rows
        .filter((row) => !isExcluded(row.tbl_name))
        .map((row) => ({
            kind: row.type,
            name: row.name,
            definition: row.sql.replace(/\s+/g, ' ').trim(),
        }));
};
