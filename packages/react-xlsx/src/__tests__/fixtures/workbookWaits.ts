import { afterAll, beforeAll } from 'bun:test';
import { configure, getConfig } from '@testing-library/react';

/**
 * Let this file's waits last as long as a worker needs to load a whole
 * workbook. On a busy machine that takes longer than the default second.
 */
export function allowWorkbookLoads(): void {
  const { asyncUtilTimeout } = getConfig();
  beforeAll(() => { configure({ asyncUtilTimeout: 10_000 }); });
  afterAll(() => { configure({ asyncUtilTimeout }); });
}
