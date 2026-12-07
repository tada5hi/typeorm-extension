import { TypeormExtensionError } from './base';

export class OptionsError extends TypeormExtensionError {
    constructor(message?: string) {
        super(message || 'A database options related error has occurred');
    }

    static undeterminable() {
        return new OptionsError('The database options could not be determined.');
    }

    static notFound() {
        return new OptionsError(
            'The database options could not be located/loaded. ' +
            'The data source file must export a DataSource, a promise of one, a default export function without parameters ' +
            'returning one (or a promise of one), or DataSourceOptions; ' +
            'otherwise the environment must name a database (DB_TYPE or DB_URL).',
        );
    }

    static timezoneUnsupported(timezone: unknown) {
        return new OptionsError(`The database timezone ${String(timezone)} is not supported, only UTC is.`);
    }

    static timezoneConflict(detail: string) {
        return new OptionsError(`The database timezone can not be pinned: ${detail}`);
    }

    static lockWhereRelation(property: string) {
        return new OptionsError(
            `The locked row can not be looked up through the relation ${property}, the join would lock its rows too. ` +
            'Use a find operator on it (e.g. Equal(id)) or the row\'s own columns.',
        );
    }

    static envDriverMissing(names: string[]) {
        return new OptionsError(
            `The environment sets ${names.join(', ')} (or a TYPEORM_* alias), but names no driver: ` +
            'set DB_TYPE (or TYPEORM_CONNECTION), or give DB_URL a scheme.',
        );
    }

    static envMissing() {
        return new OptionsError(
            'The environment names no database: set DB_TYPE (or TYPEORM_CONNECTION) and its connection settings, ' +
            'or DB_URL.',
        );
    }

    static entityDependentsChunkSize(value: unknown) {
        return new OptionsError(
            `The chunk size for removing entity dependents must be a positive integer, got ${String(value)}.`,
        );
    }

    static entityDependentsTransaction(mode: 'chunk' | 'caller') {
        if (mode === 'chunk') {
            return new OptionsError(
                'The entity dependents can not be removed chunk by chunk, the manager runs inside a transaction: ' +
                'pass transaction: \'caller\' to ride it, or use a manager outside of a transaction.',
            );
        }

        return new OptionsError(
            'The entity dependents can not ride the caller\'s transaction, the manager runs none: ' +
            'call it inside manager.transaction(), or pass transaction: \'chunk\'.',
        );
    }

    static entityDependentsParentScalar(entity: string) {
        return new OptionsError(
            `The entity ${entity} has a composite primary key: pass the parent as an object holding every primary column.`,
        );
    }

    static entityDependentsParentValue(entity: string, property: string, dependent: string) {
        return new OptionsError(
            `The parent ${entity} lacks the value of ${property}, which ${dependent} references: ` +
            'pass the loaded row or an object holding it.',
        );
    }

    static databaseNotDefined() {
        return new OptionsError('The database name to connect to is not defined.');
    }
}
