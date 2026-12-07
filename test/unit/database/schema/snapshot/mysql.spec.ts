import type { DataSourceOptions, QueryRunner } from 'typeorm';
import { describe, expect, it } from 'vitest';
import { SchemaSnapshotError } from '../../../../../src';
import { readMysqlSnapshot } from '../../../../../src/database/schema/snapshot/mysql/module';
import { MYSQL_STATEMENTS, buildMysqlShowStatement } from '../../../../../src/database/schema/snapshot/mysql/statements';
import { READERS } from '../../../../../src/database/schema/snapshot/readers';

type Row = Record<string, unknown>;

type Recorded = {
    type?: DataSourceOptions['type'],
    session?: Row,
    unread?: Row[],
    libraries?: Row[],
    /**
     * `show_gipk_in_create_table_and_information_schema`, or `unknown` for a server without it.
     */
    gipk?: number | 'unknown',
    objects?: Row[],
    /**
     * The rows of each `SHOW CREATE ...` statement.
     */
    shows?: Record<string, Row>,
    /**
     * A catalogue statement fails as on a server lacking a column it names.
     */
    missing?: keyof typeof MYSQL_STATEMENTS,
};

const SESSION: Row = {
    version: '9.7.4',
    mode: 'IGNORE_SPACE,ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,NO_ENGINE_SUBSTITUTION',
    quoted: 1,
    libraries: 0,
};

/**
 * A query runner answering each catalogue statement with recorded rows (as mysql 9.7 and
 * mariadb 11.8 returned them), and refusing a statement it does not know.
 */
function createQueryRunner(recorded: Recorded, log: string[] = []): QueryRunner {
    return {
        connection: { options: { type: recorded.type ?? 'mysql' } },
        async query(query: string) {
            log.push(query);

            const key = (Object.keys(MYSQL_STATEMENTS) as (keyof typeof MYSQL_STATEMENTS)[])
                .find((name) => MYSQL_STATEMENTS[name] === query);

            if (key && key === recorded.missing) {
                throw Object.assign(new Error('Unknown column \'action_order\' in \'field list\''), { errno: 1054 });
            }

            if (key === 'gipk') {
                if (recorded.gipk === 'unknown') {
                    throw Object.assign(new Error('Unknown system variable'), { errno: 1193 });
                }

                return [{ shown: recorded.gipk ?? 1 }];
            }

            if (key === 'session') {
                return [{ ...SESSION, ...recorded.session }];
            }

            if (key) {
                return recorded[key] ?? [];
            }

            if (recorded.shows?.[query]) {
                return [recorded.shows[query]];
            }

            throw new Error(`unexpected statement: ${query}`);
        },
    } as unknown as QueryRunner;
}

function read(recorded: Recorded, log?: string[]) {
    return readMysqlSnapshot({
        queryRunner: createQueryRunner(recorded, log),
        schema: 'app',
        isExcluded: (table) => table === 'legacy',
    });
}

function object(kind: string, table: string | null, name: string, definition: string) {
    return {
        kind,
        table,
        name,
        definition,
    };
}

const TABLE = [
    'CREATE TABLE `t` (',
    '  `id` int unsigned NOT NULL AUTO_INCREMENT,',
    '  `a` varchar(20) CHARACTER SET latin1 COLLATE latin1_bin DEFAULT \'x\' COMMENT \'it\'\'s, ok /*!1 x */\',',
    '  `b` timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,',
    '  `c` int GENERATED ALWAYS AS ((length(`a`) + 1)) VIRTUAL,',
    '  `e` int DEFAULT NULL /*!80023 INVISIBLE */,',
    '  `r` int DEFAULT NULL,',
    '  PRIMARY KEY (`id` DESC),',
    '  UNIQUE KEY `t_a` (`a`),',
    '  KEY `t_pref` (`a`(5)),',
    '  KEY `t_inv` (`r`) /*!80000 INVISIBLE */,',
    '  KEY `t_fn` ((lower(`a`))),',
    '  FULLTEXT KEY `t_ft` (`h`),',
    '  SPATIAL KEY `t_sp` (`g`),',
    '  CONSTRAINT `t_r` FOREIGN KEY (`r`) REFERENCES `other`.`p` (`id`) ON DELETE CASCADE,',
    '  CONSTRAINT `t_chk` CHECK ((`r` > 0)) /*!80016 NOT ENFORCED */',
    ') ENGINE=InnoDB AUTO_INCREMENT=7 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci ROW_FORMAT=DYNAMIC COMMENT=\'AUTO_INCREMENT=1\'',
    '/*!50100 PARTITION BY RANGE (year(`k`))',
    '(PARTITION p0 VALUES LESS THAN (2000) ENGINE = InnoDB,',
    ' PARTITION p1 VALUES LESS THAN MAXVALUE ENGINE = InnoDB) */',
].join('\n');

const TABLE_OBJECTS = [
    object(
        'table',
        null,
        't',
        'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci ROW_FORMAT=DYNAMIC COMMENT=\'AUTO_INCREMENT=1\' ' +
        'PARTITION BY RANGE (year(`k`)) (PARTITION p0 VALUES LESS THAN (2000) ENGINE = InnoDB, ' +
        'PARTITION p1 VALUES LESS THAN MAXVALUE ENGINE = InnoDB)',
    ),
    object('column', 't', 'id', 'int unsigned NOT NULL AUTO_INCREMENT'),
    object('column', 't', 'a', 'varchar(20) CHARACTER SET latin1 COLLATE latin1_bin DEFAULT \'x\' COMMENT \'it\'\'s, ok /*!1 x */\''),
    object('column', 't', 'b', 'timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP'),
    object('column', 't', 'c', 'int GENERATED ALWAYS AS ((length(`a`) + 1)) VIRTUAL'),
    object('column', 't', 'e', 'int DEFAULT NULL INVISIBLE'),
    object('column', 't', 'r', 'int DEFAULT NULL'),
    object('constraint', 't', 'PRIMARY', 'PRIMARY KEY (`id` DESC)'),
    object('index', 't', 't_a', 'UNIQUE KEY `t_a` (`a`)'),
    object('index', 't', 't_pref', 'KEY `t_pref` (`a`(5))'),
    object('index', 't', 't_inv', 'KEY `t_inv` (`r`) INVISIBLE'),
    object('index', 't', 't_fn', 'KEY `t_fn` ((lower(`a`)))'),
    object('index', 't', 't_ft', 'FULLTEXT KEY `t_ft` (`h`)'),
    object('index', 't', 't_sp', 'SPATIAL KEY `t_sp` (`g`)'),
    object('constraint', 't', 't_r', 'CONSTRAINT `t_r` FOREIGN KEY (`r`) REFERENCES `other`.`p` (`id`) ON DELETE CASCADE'),
    object('constraint', 't', 't_chk', 'CONSTRAINT `t_chk` CHECK ((`r` > 0)) NOT ENFORCED'),
];

const MODE = 'IGNORE_SPACE,STRICT_TRANS_TABLES';

describe('database/schema/snapshot/mysql', () => {
    it('is the mysql and the mariadb reader', () => {
        expect(READERS.mysql).toBe(readMysqlSnapshot);
        expect(READERS.mariadb).toBe(readMysqlSnapshot);
    });

    it('splits SHOW CREATE TABLE into objects', async () => {
        const objects = await read({
            objects: [{ type: 'TABLE', name: 't' }],
            shows: { 'SHOW CREATE TABLE `t`': { 'Create Table': TABLE } },
        });

        expect(objects).toEqual(TABLE_OBJECTS);
    });

    it('reads mariadb periods, system versioning and executable comments', async () => {
        const text = [
            'CREATE TABLE `sv` (',
            '  `rs` timestamp(6) GENERATED ALWAYS AS ROW START,',
            '  `a` text /*M!100301 COMPRESSED*/ DEFAULT NULL,',
            '  `s` date NOT NULL,',
            '  PERIOD FOR `app` (`s`, `s`),',
            '  PERIOD FOR SYSTEM_TIME (`rs`, `re`)',
            ') ENGINE=InnoDB AUTO_INCREMENT=2 `PAGE_COMPRESSED`=\'1\' WITH SYSTEM VERSIONING',
        ].join('\n');
        const objects = await read({
            type: 'mariadb',
            objects: [{ type: 'TABLE', name: 'sv' }],
            shows: { 'SHOW CREATE TABLE `sv`': { 'Create Table': text } },
        });

        expect(objects).toEqual([
            object('table', null, 'sv', 'ENGINE=InnoDB `PAGE_COMPRESSED`=\'1\' WITH SYSTEM VERSIONING, PERIOD FOR `app` (`s`, `s`), ' +
                'PERIOD FOR SYSTEM_TIME (`rs`, `re`)'),
            object('column', 'sv', 'rs', 'timestamp(6) GENERATED ALWAYS AS ROW START'),
            object('column', 'sv', 'a', 'text COMPRESSED DEFAULT NULL'),
            object('column', 'sv', 's', 'date NOT NULL'),
        ]);
    });

    it('leaves a mariadb executable comment to the tokenizer on mysql, which ignores it', async () => {
        const read1 = read({
            objects: [{ type: 'TABLE', name: 't' }],
            shows: { 'SHOW CREATE TABLE `t`': { 'Create Table': 'CREATE TABLE `t` (\n  `a` text /*M!100301 COMPRESSED*/\n) ENGINE=InnoDB' } },
        });

        await expect(read1).resolves.toContainEqual(object('column', 't', 'a', 'text /*M!100301 COMPRESSED*/'));
    });

    it('refuses an executable comment which does not end', async () => {
        const objects = read({
            objects: [{ type: 'TABLE', name: 't' }],
            shows: { 'SHOW CREATE TABLE `t`': { 'Create Table': 'CREATE TABLE `t` (\n  `a` int /*!80023 INVISIBLE\n) ENGINE=InnoDB' } },
        });

        await expect(objects).rejects.toThrow(SchemaSnapshotError);
    });

    it('refuses a table element it does not know', async () => {
        const objects = read({
            objects: [{ type: 'TABLE', name: 't' }],
            shows: { 'SHOW CREATE TABLE `t`': { 'Create Table': 'CREATE TABLE `t` (\n  `a` int,\n  SOMETHING (`a`)\n) ENGINE=InnoDB' } },
        });

        await expect(objects).rejects.toThrow('the element SOMETHING (`a`) of t');
    });

    it('removes AUTO_INCREMENT and DEFINER', async () => {
        const objects = await read({
            objects: [
                { type: 'TABLE', name: 't' },
                { type: 'VIEW', name: 'v' },
                {
                    type: 'TRIGGER',
                    name: 'tr',
                    table: 't',
                    order: 1,
                },
                { type: 'PROCEDURE', name: 'pr' },
                { type: 'FUNCTION', name: 'fn' },
            ],
            shows: {
                'SHOW CREATE TABLE `t`': { 'Create Table': 'CREATE TABLE `t` (\n  `id` int NOT NULL AUTO_INCREMENT\n) ENGINE=InnoDB AUTO_INCREMENT=42' },
                'SHOW CREATE VIEW `v`': {
                    'Create View': 'CREATE ALGORITHM=UNDEFINED DEFINER=`root`@`%` SQL SECURITY DEFINER VIEW `v` AS select 1 AS `DEFINER=x`',
                    collation_connection: 'utf8mb4_unicode_ci',
                },
                'SHOW CREATE TRIGGER `tr`': {
                    'SQL Original Statement': 'CREATE DEFINER=`root`@`%` TRIGGER tr BEFORE INSERT ON t\n  FOR EACH ROW SET NEW.id = 1;',
                    sql_mode: MODE,
                    collation_connection: 'utf8mb4_unicode_ci',
                    'Database Collation': 'utf8mb4_bin',
                },
                'SHOW CREATE PROCEDURE `pr`': {
                    'Create Procedure': 'CREATE DEFINER=`app`@`localhost` PROCEDURE `pr`()\nSELECT \'a  b\';',
                    sql_mode: MODE,
                    collation_connection: 'utf8mb4_unicode_ci',
                    'Database Collation': 'utf8mb4_bin',
                },
                'SHOW CREATE FUNCTION `fn`': {
                    'Create Function': 'CREATE DEFINER=`role` FUNCTION `fn`(x INT) RETURNS int\n    DETERMINISTIC\nRETURN x + 1',
                    sql_mode: MODE,
                    collation_connection: 'utf8mb4_unicode_ci',
                    'Database Collation': 'utf8mb4_bin',
                },
            },
        });

        const tail = `[sql_mode=${MODE}; collation_connection=utf8mb4_unicode_ci; database_collation=utf8mb4_bin]`;

        expect(objects).toEqual([
            object('table', null, 't', 'ENGINE=InnoDB'),
            object('column', 't', 'id', 'int NOT NULL AUTO_INCREMENT'),
            object('view', null, 'v', 'CREATE ALGORITHM=UNDEFINED SQL SECURITY DEFINER VIEW `v` AS select 1 AS `DEFINER=x` ' +
                '[collation_connection=utf8mb4_unicode_ci]'),
            object('trigger', 't', 'tr', `CREATE TRIGGER tr BEFORE INSERT ON t FOR EACH ROW SET NEW.id = 1 [action_order=1] ${tail}`),
            object('routine', null, 'pr', `CREATE PROCEDURE \`pr\`() SELECT 'a  b' ${tail}`),
            object('routine', null, 'fn', `CREATE FUNCTION \`fn\`(x INT) RETURNS int DETERMINISTIC RETURN x + 1 ${tail}`),
        ]);
    });

    it('reads mariadb sequences', async () => {
        const objects = await read({
            type: 'mariadb',
            objects: [{ type: 'SEQUENCE', name: 's' }],
            shows: { 'SHOW CREATE SEQUENCE `s`': { 'Create Table': 'CREATE SEQUENCE `s` start with 10 minvalue 1 maxvalue 9223372036854775806 increment by 2 cache 1000 nocycle ENGINE=InnoDB' } },
        });

        expect(objects).toEqual([
            object('sequence', null, 's', 'CREATE SEQUENCE `s` start with 10 minvalue 1 maxvalue 9223372036854775806 increment by 2 cache 1000 nocycle ENGINE=InnoDB'),
        ]);
    });

    it('escapes names', async () => {
        const log: string[] = [];

        await read({
            objects: [{ type: 'TABLE', name: 'a`b' }],
            shows: { 'SHOW CREATE TABLE `a``b`': { 'Create Table': 'CREATE TABLE `a``b` (\n  `c``d` int\n) ENGINE=InnoDB' } },
        }, log);

        expect(log).toContain('SHOW CREATE TABLE `a``b`');
        expect(buildMysqlShowStatement('TRIGGER', 'x` y')).toBe('SHOW CREATE TRIGGER `x`` y`');
    });

    it('keys odd column and index names by the name they stand for', async () => {
        const objects = await read({
            objects: [{ type: 'TABLE', name: 'a`b' }],
            shows: { 'SHOW CREATE TABLE `a``b`': { 'Create Table': 'CREATE TABLE `a``b` (\n  `c``d, e` int,\n  KEY `i.``1` (`c``d, e`)\n) ENGINE=InnoDB' } },
        });

        expect(objects).toEqual([
            object('table', null, 'a`b', 'ENGINE=InnoDB'),
            object('column', 'a`b', 'c`d, e', 'int'),
            object('index', 'a`b', 'i.`1', 'KEY `i.``1` (`c``d, e`)'),
        ]);
    });

    it('leaves out excluded tables with their triggers, but no routine of that name', async () => {
        const objects = await read({
            objects: [
                { type: 'TABLE', name: 'legacy' },
                {
                    type: 'TRIGGER',
                    name: 'legacy_tr',
                    table: 'legacy',
                    order: 1,
                },
                { type: 'PROCEDURE', name: 'legacy' },
            ],
            shows: {
                'SHOW CREATE PROCEDURE `legacy`': {
                    'Create Procedure': 'CREATE DEFINER=`root`@`%` PROCEDURE `legacy`() SELECT 1',
                    sql_mode: MODE,
                    collation_connection: 'utf8mb4_unicode_ci',
                    'Database Collation': 'utf8mb4_bin',
                },
            },
        });

        expect(objects).toEqual([
            object('routine', null, 'legacy', `CREATE PROCEDURE \`legacy\`() SELECT 1 [sql_mode=${MODE}; collation_connection=utf8mb4_unicode_ci; database_collation=utf8mb4_bin]`),
        ]);
    });

    it('snapshots an empty schema', async () => {
        expect(await read({})).toEqual([]);
    });

    it('refuses objects it does not read', async () => {
        await expect(read({ unread: [{ kind: 'event', name: 'nightly' }] })).rejects.toThrow('event nightly');
        await expect(read({ session: { libraries: 1 }, libraries: [{ kind: 'library', name: 'lib' }] })).rejects.toThrow('library lib');
        await expect(read({ objects: [{ type: 'SYSTEM VIEW', name: 'x' }] })).rejects.toThrow(SchemaSnapshotError);
    });

    it.each([
        ['ANSI_QUOTES', { mode: 'ANSI_QUOTES,STRICT_TRANS_TABLES' }],
        ['NO_TABLE_OPTIONS', { mode: 'PIPES_AS_CONCAT,ANSI_QUOTES,ORACLE,NO_KEY_OPTIONS,NO_TABLE_OPTIONS,NO_FIELD_OPTIONS' }],
        ['sql_quote_show_create', { quoted: 0 }],
        ['MYSQL323', { mode: 'MYSQL323,HIGH_NOT_PRECEDENCE' }],
        ['MYSQL40', { mode: 'MYSQL40,HIGH_NOT_PRECEDENCE' }],
        ['NO_BACKSLASH_ESCAPES', { mode: 'STRICT_TRANS_TABLES,NO_BACKSLASH_ESCAPES' }],
    ])('refuses a session whose %s changes what SHOW CREATE prints', async (_, session) => {
        await expect(read({ session })).rejects.toThrow(SchemaSnapshotError);
    });

    it.each([
        ['TRIGGER', 'SQL Original Statement', { table: 't', order: 1 }],
        ['PROCEDURE', 'Create Procedure', {}],
        ['FUNCTION', 'Create Function', {}],
    ].flatMap(([type, column, row]) => ['NO_BACKSLASH_ESCAPES', 'ANSI_QUOTES']
        .map((mode) => [type, mode, column, row] as [string, string, string, Row])))('refuses a %s created under %s', async (type, mode, column, row) => {
        const objects = read({
            objects: [{
                type,
                name: 'x',
                ...row,
            }],
            shows: {
                [`SHOW CREATE ${type} \`x\``]: {
                    [column]: `CREATE ${type} x SELECT 'a\\', "app"."t"`,
                    sql_mode: `STRICT_TRANS_TABLES,${mode}`,
                    collation_connection: 'utf8mb4_unicode_ci',
                    'Database Collation': 'utf8mb4_bin',
                },
            },
        });

        await expect(objects).rejects.toThrow(SchemaSnapshotError);
        await expect(objects).rejects.toThrow(mode);
    });

    it('compares the database collation a trigger or routine was created under', async () => {
        const readWith = (collation: string) => read({
            objects: [{ type: 'PROCEDURE', name: 'p' }],
            shows: {
                'SHOW CREATE PROCEDURE `p`': {
                    'Create Procedure': 'CREATE PROCEDURE `p`(IN x VARCHAR(10)) SELECT x',
                    sql_mode: MODE,
                    collation_connection: 'utf8mb4_unicode_ci',
                    'Database Collation': collation,
                },
            },
        });

        expect(await readWith('utf8mb4_bin')).not.toEqual(await readWith('utf8mb4_0900_ai_ci'));
    });

    it.each([
        ['TABLE', 'Create Table', 'CREATE TEMPORARY TABLE `t` (\n  `b` int\n) ENGINE=InnoDB'],
        ['SEQUENCE', 'Create Table', 'CREATE TEMPORARY SEQUENCE `t` start with 1 minvalue 1 maxvalue 9 increment by 1 cache 1 nocycle ENGINE=InnoDB'],
    ])('refuses a temporary %s shadowing a permanent one, and drops nothing', async (type, column, text) => {
        const log: string[] = [];
        const objects = read({
            type: 'mariadb',
            objects: [{ type, name: 't' }],
            shows: { [`SHOW CREATE ${type} \`t\``]: { [column]: text } },
        }, log);

        await expect(objects).rejects.toThrow(SchemaSnapshotError);
        await expect(objects).rejects.toThrow('temporary');
        expect(log.filter((query) => /\bDROP\b/i.test(query))).toEqual([]);
    });

    it('refuses a mysql session hiding generated invisible primary keys', async () => {
        await expect(read({ gipk: 0 })).rejects.toThrow('show_gipk_in_create_table_and_information_schema');
        // mysql before 8.0.30 has neither the keys nor the variable; mariadb is not asked
        await expect(read({ gipk: 'unknown' })).resolves.toEqual([]);
        await expect(read({ type: 'mariadb', gipk: 0 })).resolves.toEqual([]);
    });

    it('refuses an object whose definition it can not see', async () => {
        const objects = read({
            objects: [{ type: 'PROCEDURE', name: 'pr' }],
            shows: { 'SHOW CREATE PROCEDURE `pr`': { 'Create Procedure': null, sql_mode: MODE } },
        });

        await expect(objects).rejects.toThrow(SchemaSnapshotError);
    });

    it('refuses a server lacking a catalogue column it reads (an older mariadb)', async () => {
        const objects = read({
            type: 'mariadb',
            session: { version: '10.1.48-MariaDB' },
            missing: 'objects',
        });

        await expect(objects).rejects.toThrow(SchemaSnapshotError);
        await expect(objects).rejects.toThrow('10.1.48-MariaDB');
    });
});
