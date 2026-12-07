import { describe, expect, it } from 'vitest';
import { normalizeMysqlDefinition } from '../../../../../src/database/schema/snapshot/mysql';

describe('database/schema/snapshot/mysql', () => {
    it('drops the AUTO_INCREMENT counter of the table options only', () => {
        const sql = 'CREATE TABLE `t` (\n  `id` int NOT NULL AUTO_INCREMENT,\n  `n` varchar(9) DEFAULT \' AUTO_INCREMENT=5\'\n) ENGINE=InnoDB AUTO_INCREMENT=3 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci';

        expect(normalizeMysqlDefinition('table', sql)).toBe(
            sql.replace(' AUTO_INCREMENT=3', ''),
        );
    });

    it('keeps a table comment mentioning AUTO_INCREMENT', () => {
        const sql = 'CREATE TABLE `t` (\n  `id` int\n) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT=\'x AUTO_INCREMENT=3\'';

        expect(normalizeMysqlDefinition('table', sql)).toBe(sql);
    });

    it('drops the DEFINER of a view and keeps the rest', () => {
        const sql = 'CREATE ALGORITHM=UNDEFINED DEFINER=`root`@`localhost` SQL SECURITY DEFINER VIEW `v` AS select 1 AS `a`';

        expect(normalizeMysqlDefinition('view', sql)).toBe(
            'CREATE ALGORITHM=UNDEFINED SQL SECURITY DEFINER VIEW `v` AS select 1 AS `a`',
        );
        expect(normalizeMysqlDefinition('trigger', 'CREATE DEFINER=\'a\'@\'%\' TRIGGER t BEFORE INSERT ON u FOR EACH ROW SET @x = \'DEFINER=a@b \''))
            .toBe('CREATE TRIGGER t BEFORE INSERT ON u FOR EACH ROW SET @x = \'DEFINER=a@b \'');
    });

    it('drops STARTS of an event, only for events', () => {
        const sql = 'CREATE DEFINER=`root`@`%` EVENT `ev` ON SCHEDULE EVERY 1 DAY STARTS \'2026-12-01 09:50:29\' ON COMPLETION NOT PRESERVE ENABLE DO DELETE FROM role WHERE id < 0';

        expect(normalizeMysqlDefinition('event', sql)).toBe(
            'CREATE EVENT `ev` ON SCHEDULE EVERY 1 DAY ON COMPLETION NOT PRESERVE ENABLE DO DELETE FROM role WHERE id < 0',
        );
        expect(normalizeMysqlDefinition('function', 'CREATE FUNCTION f() RETURNS text RETURN \' ON SCHEDULE EVERY 1 DAY STARTS \'\'x\'\'\''))
            .toContain('STARTS');
    });
});
