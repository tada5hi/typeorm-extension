import type { QueryRunner } from 'typeorm';
import { describe, expect, it } from 'vitest';
import { SchemaSnapshotError } from '../../../../../src';
import { readOracleSnapshot } from '../../../../../src/database/schema/snapshot/oracle/module';
import { ORACLE_STATEMENTS } from '../../../../../src/database/schema/snapshot/oracle/statements';
import { READERS } from '../../../../../src/database/schema/snapshot/readers';

type Row = Record<string, unknown>;

type Recorded = Partial<Record<keyof typeof ORACLE_STATEMENTS, Row[] | Error>>;

/**
 * A query runner answering each catalogue statement with recorded rows (as Oracle 23 returned
 * them), and refusing a statement it does not know or one given a value.
 */
function createQueryRunner(recorded: Recorded, log: string[]): QueryRunner {
    return {
        connection: { options: { type: 'oracle' } },
        async query(query: string, parameters?: unknown[]) {
            const key = (Object.keys(ORACLE_STATEMENTS) as (keyof typeof ORACLE_STATEMENTS)[])
                .find((name) => ORACLE_STATEMENTS[name] === query);

            if (!key || (parameters && parameters.length > 0)) {
                throw new Error(`unexpected statement: ${query}`);
            }

            log.push(key);

            const rows = recorded[key] ?? [];

            if (rows instanceof Error) {
                throw rows;
            }

            return rows;
        },
    } as unknown as QueryRunner;
}

function read(recorded: Recorded, log: string[] = []) {
    return readOracleSnapshot({
        queryRunner: createQueryRunner(recorded, log),
        schema: 'TEX',
        isExcluded: (table) => table === 'LEGACY',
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

const T = '\n  CREATE TABLE "TEX"."T" \n   (\t"ID" NUMBER GENERATED ALWAYS AS IDENTITY MINVALUE 1 MAXVALUE 9999999999999999999999999999 ' +
    'INCREMENT BY 2 START WITH 5 CACHE 20 NOORDER  NOCYCLE  NOKEEP  NOSCALE  NOT NULL ENABLE, \n' +
    '\t"A" VARCHAR2(20 CHAR) DEFAULT \'x\' NOT NULL ENABLE, \n\t"B" NUMBER(10,2) DEFAULT ON NULL 3 NOT NULL ENABLE, \n' +
    '\t"C" NUMBER INVISIBLE, \n\t"V" NUMBER GENERATED ALWAYS AS ("ID"+1) VIRTUAL , \n\t"P_ID" NUMBER, \n' +
    '\t"Q" VARCHAR2(10) DEFAULT q\'[it\'s, ]\', \n' +
    '\t CHECK (b > 0) ENABLE, \n\t CONSTRAINT "T_CHK" CHECK (id > 0) DISABLE, \n\t PRIMARY KEY ("ID")\n  USING INDEX  ENABLE, \n' +
    '\t CONSTRAINT "T_A_U" UNIQUE ("A") RELY\n  USING INDEX  ENABLE, \n\t FOREIGN KEY ("P_ID")\n' +
    '\t  REFERENCES "TEX"."P" ("ID") ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED ENABLE\n   ) ';

const U = '\n  CREATE TABLE "TEX"."U" \n   (\t"A" NUMBER, \n\t"B" NUMBER\n   ) \n' +
    '  CREATE INDEX "TEX"."U_I" ON "TEX"."U" ("A", "B") \n  \n' +
    'ALTER TABLE "TEX"."U" ADD CONSTRAINT "U_U" UNIQUE ("A")\n  USING INDEX "TEX"."U_I"  ENABLE\n' +
    'ALTER TABLE "TEX"."U" ADD UNIQUE ("B")\n  USING INDEX "TEX"."SYS_C008950"  ENABLE';

const PT = '\n  CREATE GLOBAL TEMPORARY TABLE "TEX"."GT" \n   (\t"A" NUMBER\n   ) ON COMMIT PRESERVE ROWS ';

describe('database/schema/snapshot/oracle', () => {
    it('is the reader of oracle', () => {
        expect(READERS.oracle).toBe(readOracleSnapshot);
    });

    it('normalizes catalogue rows into objects', async () => {
        const objects = await read({
            generated: [{ name: 'SYS_C008928' }, { name: 'SYS_C008930' }, { name: 'SYS_C008950' }, { name: 'ISEQ$$_73674' }],
            tables: [{ name: 'T', ddl: T }, { name: 'U', ddl: U }, { name: 'GT', ddl: PT }],
            indexes: [
                {
                    table: 'T',
                    name: 'SYS_C008930',
                    ddl: '\n  CREATE UNIQUE INDEX "TEX"."SYS_C008930" ON "TEX"."T" ("ID") \n  ',
                },
                {
                    table: 'T',
                    name: 'T_FN',
                    ddl: '\n  CREATE INDEX "TEX"."T_FN" ON "TEX"."T" (UPPER("A"), "B" DESC) \n  ',
                },
                {
                    table: 'U',
                    name: 'U_I',
                    visibility: 'INVISIBLE',
                    ddl: '\n  CREATE INDEX "TEX"."U_I" ON "TEX"."U" ("A", "B") \n  ',
                },
            ],
            definitions: [
                {
                    kind: 'view',
                    table: null,
                    name: 'V',
                    ddl: '\n  CREATE OR REPLACE FORCE EDITIONABLE VIEW "TEX"."V" ("A", "B", "R") AS \n  SELECT "A","B",\n  "R" FROM t',
                },
                {
                    kind: 'materialized view',
                    table: null,
                    name: 'M',
                    ddl: '\n  CREATE MATERIALIZED VIEW "TEX"."M" ("ID")\n  SEGMENT CREATION IMMEDIATE\n  ORGANIZATION HEAP PCTFREE 10 PCTUSED 40 INITRANS 1 ' +
                        'MAXTRANS 255 \n NOCOMPRESS LOGGING\n  BUILD IMMEDIATE\n  USING INDEX PCTFREE 10 INITRANS 2 MAXTRANS 255 \n  ' +
                        'REFRESH FORCE ON DEMAND\n  AS SELECT id, LOGGING, PCTFREE FROM p WHERE PCTFREE > 1',
                },
                {
                    kind: 'sequence',
                    table: null,
                    name: 'S',
                    ddl: '\n   CREATE SEQUENCE  "TEX"."S"  MINVALUE -10 MAXVALUE 9999999999999999999999999999 INCREMENT BY 5 START WITH -110 CACHE 20 NOORDER  NOCYCLE  NOKEEP  NOSCALE  GLOBAL ',
                },
                {
                    kind: 'trigger',
                    table: 'T',
                    name: 'TRG',
                    ddl: '\n  CREATE OR REPLACE EDITIONABLE TRIGGER "TEX"."TRG" BEFORE INSERT ON t FOR EACH ROW BEGIN\n  :NEW.b := 1; END;\nALTER TRIGGER "TEX"."TRG" ENABLE',
                },
                {
                    kind: 'routine',
                    table: null,
                    name: 'F',
                    ddl: '\n  CREATE OR REPLACE EDITIONABLE FUNCTION "TEX"."F" (x NUMBER) RETURN NUMBER AS BEGIN RETURN x + 1; END;',
                },
                {
                    kind: 'type',
                    table: null,
                    name: 'TY',
                    ddl: '\n  CREATE OR REPLACE EDITIONABLE TYPE "TEX"."TY" AS OBJECT (a NUMBER)\n',
                },
            ],
            comments: [
                {
                    table: 'T',
                    name: 'table',
                    definition: 'the t',
                },
                {
                    table: 'V',
                    name: 'column.A',
                    definition: 'col  a',
                },
                // a table in the recycle bin
                {
                    table: 'BIN$YX+nuqIPAQvgYw0AEazxxA==$0',
                    name: 'table',
                    definition: 'gone',
                },
            ],
        });

        expect(objects).toEqual([
            object('table', null, 'T', 'CREATE TABLE "TEX"."T"'),
            object('column', 'T', 'ID', 'NUMBER GENERATED ALWAYS AS IDENTITY MINVALUE 1 MAXVALUE 9999999999999999999999999999 ' +
                'INCREMENT BY 2 CACHE 20 NOORDER NOCYCLE NOKEEP NOSCALE NOT NULL ENABLE'),
            object('column', 'T', 'A', 'VARCHAR2(20 CHAR) DEFAULT \'x\' NOT NULL ENABLE'),
            object('column', 'T', 'B', 'NUMBER(10,2) DEFAULT ON NULL 3 NOT NULL ENABLE'),
            object('column', 'T', 'C', 'NUMBER INVISIBLE'),
            object('column', 'T', 'V', 'NUMBER GENERATED ALWAYS AS ("ID"+1) VIRTUAL'),
            object('column', 'T', 'P_ID', 'NUMBER'),
            object('column', 'T', 'Q', 'VARCHAR2(10) DEFAULT q\'[it\'s, ]\''),
            object('constraint', 'T', '#', 'CHECK (b > 0) ENABLE'),
            object('constraint', 'T', 'T_CHK', 'CHECK (id > 0) DISABLE'),
            object('constraint', 'T', '#', 'PRIMARY KEY ("ID") USING INDEX ENABLE'),
            object('constraint', 'T', 'T_A_U', 'UNIQUE ("A") RELY USING INDEX ENABLE'),
            object('constraint', 'T', '#', 'FOREIGN KEY ("P_ID") REFERENCES "TEX"."P" ("ID") ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED ENABLE'),
            object('table', null, 'U', 'CREATE TABLE "TEX"."U"'),
            object('column', 'U', 'A', 'NUMBER'),
            object('column', 'U', 'B', 'NUMBER'),
            // a constraint added by ALTER TABLE uses an index of its own; a generated name is no part of it
            object('constraint', 'U', 'U_U', 'UNIQUE ("A") USING INDEX "TEX"."U_I" ENABLE'),
            object('constraint', 'U', '#', 'UNIQUE ("B") USING INDEX "TEX"."#" ENABLE'),
            object('table', null, 'GT', 'CREATE GLOBAL TEMPORARY TABLE "TEX"."GT" ON COMMIT PRESERVE ROWS'),
            object('column', 'GT', 'A', 'NUMBER'),
            object('index', 'T', '#', 'CREATE UNIQUE INDEX "TEX"."#" ON "TEX"."T" ("ID")'),
            object('index', 'T', 'T_FN', 'CREATE INDEX "TEX"."T_FN" ON "TEX"."T" (UPPER("A"), "B" DESC)'),
            // GET_DDL leaves the visibility out without segment attributes
            object('index', 'U', 'U_I', 'CREATE INDEX "TEX"."U_I" ON "TEX"."U" ("A", "B") INVISIBLE'),
            object('view', null, 'V', 'CREATE OR REPLACE FORCE EDITIONABLE VIEW "TEX"."V" ("A", "B", "R") AS SELECT "A","B", "R" FROM t'),
            // the segment is created with the first rows
            // its storage goes, its query stays as written
            object('view', null, 'M', 'CREATE MATERIALIZED VIEW "TEX"."M" ("ID") ORGANIZATION HEAP BUILD IMMEDIATE USING INDEX ' +
                'REFRESH FORCE ON DEMAND AS SELECT id, LOGGING, PCTFREE FROM p WHERE PCTFREE > 1'),
            object('sequence', null, 'S', 'CREATE SEQUENCE "TEX"."S" MINVALUE -10 MAXVALUE 9999999999999999999999999999 INCREMENT BY 5 ' +
                'CACHE 20 NOORDER NOCYCLE NOKEEP NOSCALE GLOBAL'),
            object('trigger', 'T', 'TRG', 'CREATE OR REPLACE EDITIONABLE TRIGGER "TEX"."TRG" BEFORE INSERT ON t FOR EACH ROW BEGIN :NEW.b := 1; END; ' +
                'ALTER TRIGGER "TEX"."TRG" ENABLE'),
            object('routine', null, 'F', 'CREATE OR REPLACE EDITIONABLE FUNCTION "TEX"."F" (x NUMBER) RETURN NUMBER AS BEGIN RETURN x + 1; END;'),
            object('type', null, 'TY', 'CREATE OR REPLACE EDITIONABLE TYPE "TEX"."TY" AS OBJECT (a NUMBER)'),
            object('comment', 'T', 'table', 'the t'),
            object('comment', 'V', 'column.A', 'col  a'),
        ]);
    });

    it('names a partition the server named by #, and keeps the name of its table', async () => {
        const objects = await read({
            // a partition row names its table (H) and the partition (SYS_P808)
            generated: [{ name: 'SYS_P808' }],
            tables: [{
                name: 'H',
                ddl: 'CREATE TABLE "TEX"."H" ("A" NUMBER) PARTITION BY HASH ("A") (PARTITION "SYS_P808" , PARTITION "P2" )',
            }],
        });

        expect(objects[0].definition).toBe('CREATE TABLE "TEX"."H" PARTITION BY HASH ("A") (PARTITION "#" , PARTITION "P2" )');
        expect(ORACLE_STATEMENTS.generated).toContain('NVL(subobject_name, object_name)');
        // the server's own comment on a materialized view names the owner
        expect(ORACLE_STATEMENTS.comments).toContain('comments <> \'snapshot table for snapshot \' || USER');
    });

    it('removes volatile START WITH', async () => {
        const objects = await read({
            tables: [{
                name: 'T',
                ddl: '\n  CREATE TABLE "TEX"."T" \n   (\t"ID" NUMBER GENERATED BY DEFAULT AS IDENTITY START WITH 150 CACHE 20, ' +
                '\n\t"START WITH 1" NUMBER DEFAULT 1\n   ) ',
            }],
            definitions: [{
                kind: 'view',
                table: null,
                name: 'V',
                ddl: 'CREATE VIEW "TEX"."V" AS SELECT 1 a FROM dual CONNECT BY level < 3 START WITH 1 = 1',
            }],
        });

        expect(objects.map((item) => item.definition)).toEqual([
            'CREATE TABLE "TEX"."T"',
            'NUMBER GENERATED BY DEFAULT AS IDENTITY CACHE 20',
            'NUMBER DEFAULT 1',
            // a hierarchical query keeps its START WITH
            'CREATE VIEW "TEX"."V" AS SELECT 1 a FROM dual CONNECT BY level < 3 START WITH 1 = 1',
        ]);
        expect(objects[2].name).toBe('START WITH 1');
    });

    it('drops every object of an excluded table', async () => {
        const objects = await read({
            tables: [
                { name: 'LEGACY', ddl: 'CREATE TABLE "TEX"."LEGACY" ("ID" NUMBER, PRIMARY KEY ("ID") ENABLE)' },
                { name: 'KEPT', ddl: 'CREATE TABLE "TEX"."KEPT" ("L" NUMBER, CONSTRAINT "KEPT_L" FOREIGN KEY ("L") REFERENCES "TEX"."LEGACY" ("ID") ENABLE)' },
            ],
            indexes: [{
                table: 'LEGACY',
                name: 'LEGACY_I',
                ddl: 'CREATE INDEX "TEX"."LEGACY_I" ON "TEX"."LEGACY" ("ID")',
            }],
            definitions: [
                {
                    kind: 'trigger',
                    table: 'LEGACY',
                    name: 'LEGACY_T',
                    ddl: 'CREATE TRIGGER "TEX"."LEGACY_T" BEFORE INSERT ON legacy BEGIN NULL; END;',
                },
                {
                    kind: 'trigger',
                    table: null,
                    name: 'ON_LOGON',
                    ddl: 'CREATE TRIGGER "TEX"."ON_LOGON" AFTER LOGON ON SCHEMA BEGIN NULL; END;',
                },
            ],
            comments: [{
                table: 'LEGACY',
                name: 'column.ID',
                definition: 'id',
            }],
        });

        expect(objects.map((item) => `${item.kind} ${item.table} ${item.name}`)).toEqual([
            'table null KEPT',
            'column KEPT L',
            'constraint KEPT KEPT_L',
            'trigger null ON_LOGON',
        ]);
    });

    it('refuses a schema holding objects it does not read', async () => {
        const read1 = read({ unread: [{ kind: 'materialized view', name: 'MV' }, { kind: 'cluster', name: 'C' }] });

        await expect(read1).rejects.toThrow(SchemaSnapshotError);
        await expect(read1).rejects.toThrow('materialized view MV, cluster C');
    });

    it('refuses a table element or statement it does not know', async () => {
        await expect(read({ tables: [{ name: 'T', ddl: 'CREATE TABLE "TEX"."T" ("A" NUMBER, SUPPLEMENTAL LOG DATA (ALL) COLUMNS)' }] }))
            .rejects.toThrow('SUPPLEMENTAL LOG DATA (ALL) COLUMNS');
        await expect(read({ tables: [{ name: 'T', ddl: 'CREATE TABLE "TEX"."T" ("A" NUMBER) \nALTER TABLE "TEX"."T" MODIFY ("A" NOT NULL)' }] }))
            .rejects.toThrow(SchemaSnapshotError);
        await expect(read({ tables: [{ name: 'T', ddl: 'CREATE TABLE "TEX"."T" ("A" NUMBER) \nALTER TABLE "TEX"."T" MODIFY ("A" NOT NULL) ADD UNIQUE ("A")' }] }))
            .rejects.toThrow(SchemaSnapshotError);
        await expect(read({ tables: [{ name: 'T', ddl: 'CREATE TABLE "TEX"."T" OF "TEX"."TY"' }] }))
            .rejects.toThrow(SchemaSnapshotError);
        await expect(read({ tables: [{ name: 'T', ddl: 'CREATE TABLE "TEX"."T" ("A" VARCHAR2(5) DEFAULT q\'[x\')' }] }))
            .rejects.toThrow(SchemaSnapshotError);
    });

    it('refuses a column or object named like a generated name, before scrubbing', async () => {
        const log: string[] = [];
        const objects = read({ ambiguous: [{ name: 'SYS_C008930' }] }, log);

        await expect(objects).rejects.toThrow(SchemaSnapshotError);
        await expect(objects).rejects.toThrow('SYS_C008930 are both generated by the server and given by the user');
        expect(log).toEqual(['setup', 'unread', 'ambiguous', 'reset']);
        expect(ORACLE_STATEMENTS.ambiguous).toContain(ORACLE_STATEMENTS.generated);
        expect(ORACLE_STATEMENTS.ambiguous).toContain('user_tab_cols');
    });

    it('sets the session transforms and resets them, also after a failed read', async () => {
        const log: string[] = [];

        await read({ tables: new Error('ORA-03113: end-of-file on communication channel') }, log).catch(() => undefined);

        expect(log[0]).toBe('setup');
        expect(log.at(-1)).toBe('reset');
        expect(ORACLE_STATEMENTS.setup).toContain('\'DEFAULT\'');
        expect(ORACLE_STATEMENTS.reset).toContain('\'DEFAULT\'');
    });

    it('resets the session transforms after a setup failing half way', async () => {
        const log: string[] = [];

        await expect(read({ setup: new Error('ORA-31600: invalid input value') }, log)).rejects.toThrow('ORA-31600');
        expect(log).toEqual(['setup', 'reset']);
    });

    it('reports a catalogue view or column the server lacks as not readable', async () => {
        const error = Object.assign(new Error('ORA-00942: table or view does not exist'), { driverError: { errorNum: 942 } });

        await expect(read({ unread: error })).rejects.toThrow(SchemaSnapshotError);
    });
});
