// The API server (BACKGROUND_WORKER_ENABLED) and the dedicated worker both run queued jobs, from the same job_queue table. A job
// type registered in only one of them is marked FAILED wherever the other one is the process running jobs.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const registered = (file: string) =>
  [
    ...readFileSync(path.resolve(__dirname, '../src', file), 'utf8').matchAll(
      /registerHandler\(\s*([A-Z0-9_]+)/g,
    ),
  ]
    .map((m) => m[1]!)
    .sort();

describe('background job handlers', () => {
  it('TEST-JOB-001 the API server and the dedicated worker register the same job types', () => {
    const server = registered('server.ts');
    expect(server.length).toBeGreaterThan(5);
    expect(registered('worker.ts')).toEqual(server);
  });
});
