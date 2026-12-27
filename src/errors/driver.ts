import { TypeormExtensionError } from './base';

export class DriverError extends TypeormExtensionError {
    constructor(message?: string, options?: ErrorOptions) {
        super(message || 'A database driver related error has occurred.', options);
    }

    static undeterminable() {
        return new DriverError('The driver could not be determined.');
    }

    static notSupported(driverName: string) {
        return new DriverError(`The driver ${driverName} is not supported yet.`);
    }

    static schemaAlterationNotSupported(driverName: string) {
        return new DriverError(`Schema alterations are not supported for the driver ${driverName}.`);
    }

    static lockNotSupported(driverName: string) {
        return new DriverError(`Database locks are not supported for the driver ${driverName}.`);
    }

    static lockNowaitNotSupported(driverName: string) {
        return new DriverError(`The lock option onLocked: 'nowait' is not supported for the driver ${driverName}.`);
    }

    static transactionNotSupported(driverName: string) {
        return new DriverError(`The connections of the driver ${driverName} can not isolate a transaction.`);
    }

    static savepointNotSupported(driverName: string) {
        return new DriverError(`Nested transactions (savepoints) are not supported for the driver ${driverName}.`);
    }

    static transactionAborted(cause: unknown) {
        return new DriverError(
            'The transaction can not be committed: a failure aborted it, and it has been rolled back.',
            { cause },
        );
    }

    static transactionAbortedUnopened(cause: unknown) {
        return new DriverError(
            'The callback aborted in a call which opened no transaction, so nothing has been rolled back by it.',
            { cause },
        );
    }

    static columnConversionExpressionNotSupported(driverName: string) {
        return new DriverError(
            `A conversion expression (\`using\`) can not be expressed for the driver ${driverName}, ` +
            'which would convert the values on its own terms instead.',
        );
    }

    static columnGenerationExpressionUnknown(columnName: string) {
        return new DriverError(
            `The generation expression of the column ${columnName} could not be read back, ` +
            'and altering it would turn it into a regular column.',
        );
    }

    static entityDependentsNotRemoved(entity: string) {
        return new DriverError(
            `Rows of ${entity} are still there after they were removed (e.g. a trigger ignoring the delete), ` +
            'removing them again would not end.',
        );
    }

    static entityDependentsCycle(entity: string) {
        return new DriverError(
            `Rows of ${entity} reference each other in a cycle: removing one would take ` +
            'the others along through the database cascade, unobserved.',
        );
    }

    static connectionClosed() {
        return new DriverError('The database connection has already been closed.');
    }

    static databaseNotFound(database: string) {
        return new DriverError(`The database ${database} does not exist.`);
    }
}
