import type { SchemaSnapshotDifference } from '../database/schema/snapshot/types';
import { TypeormExtensionError } from './base';

function buildMessage(differences: SchemaSnapshotDifference[]): string {
    const lines = differences.map((difference) => {
        const table = difference.table === null ? '' : ` on ${difference.table}`;
        const head = `${difference.kind} ${difference.name}${table}: ${difference.type}`;

        if (difference.type === 'changed') {
            return `${head}\n  expected: ${difference.expected}\n  actual:   ${difference.actual}`;
        }

        return `${head}\n  ${difference.expected ?? difference.actual}`;
    });

    return [
        `The schema snapshots differ (${differences.length} difference(s)):`,
        ...lines,
    ].join('\n');
}

/**
 * @experimental The schema snapshot API may change in a minor release.
 */
export class SchemaSnapshotError extends TypeormExtensionError {
    /**
     * The differences between the expected and the actual snapshot.
     */
    readonly differences: SchemaSnapshotDifference[];

    constructor(differences: SchemaSnapshotDifference[] = [], message?: string) {
        super(message || buildMessage(differences));

        this.differences = differences;
    }

    static differs(differences: SchemaSnapshotDifference[]) {
        return new SchemaSnapshotError(differences);
    }

    /**
     * An object kind the reader can not read on the server: the snapshot is refused rather than
     * returned without it.
     */
    static notReadable(kind: string, detail: string) {
        return new SchemaSnapshotError(
            [],
            `The ${kind} objects of the schema can not be read (${detail}), so the snapshot would be incomplete.`,
        );
    }

    static queryRunnerInUse() {
        return new SchemaSnapshotError(
            [],
            'The query runner is already reading a schema snapshot: a query runner is one session and ' +
            'can not run two snapshots at once. Await the first one or pass another query runner.',
        );
    }
}
