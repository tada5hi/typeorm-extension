import path from 'node:path';
import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

/**
 * Driver specific suites which need a real database server.
 * Configured through TYPEORM_CONNECTION / TYPEORM_HOST / ... — the suites skip
 * themselves if no driver is set.
 */
export default defineConfig({
    plugins: [
        swc.vite({
            jsc: {
                parser: {
                    syntax: 'typescript',
                    decorators: true,
                },
                transform: {
                    legacyDecorator: true,
                    decoratorMetadata: true,
                },
                target: 'es2022',
            },
        }),
    ],
    oxc: false,
    // the docs show the files of test/data/nestjs, which import the package by name
    resolve: { alias: { 'typeorm-extension': path.resolve(import.meta.dirname, '../src/index.ts') } },
    test: {
        globals: false,
        root: path.resolve(import.meta.dirname, '..'),
        include: ['test/integration/**/*.{test,spec}.{js,ts}'],
        setupFiles: ['test/vitest.setup.ts'],
        // a shared database server can not serve two suites at once
        fileParallelism: false,
        testTimeout: 60_000,
        hookTimeout: 60_000,
    },
});
