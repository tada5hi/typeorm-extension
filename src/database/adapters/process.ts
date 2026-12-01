import { execFile } from 'node:child_process';
import { SchemaSnapshotError } from '../../errors';
import type { ToolInvocation } from '../core/types';

/**
 * Run an external tool without a shell and return its stdout.
 */
export function runTool(invocation: ToolInvocation, tool: string): Promise<string> {
    return new Promise((resolve, reject) => {
        execFile(
            invocation.file,
            invocation.args,
            {
                env: { ...process.env, ...invocation.env },
                maxBuffer: 256 * 1024 * 1024,
                timeout: 120_000,
            },
            (error, stdout, stderr) => {
                if (!error) {
                    resolve(stdout);

                    return;
                }

                if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
                    reject(SchemaSnapshotError.toolFailed(
                        tool,
                        'not found: install the postgresql client matching the server major version, or pass the command option',
                    ));

                    return;
                }

                reject(SchemaSnapshotError.toolFailed(tool, String(stderr).trim() || error.message));
            },
        );
    });
}
