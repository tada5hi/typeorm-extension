import type { DataSourceOptions } from 'typeorm';
import type { SnapshotReader } from './types';

/**
 * The reader of each supported driver; a driver without one is refused before connecting.
 */
export const READERS: Partial<Record<DataSourceOptions['type'], SnapshotReader>> = {};
