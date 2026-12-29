/**
 * @fileoverview How the mirror worker opens a store another process holds locked. A store at the
 * current version opens without the write lock, so only one that needs its upgrade meets it.
 * @module tests/services/gkg-mirror-worker.test
 */

import type { MessagePort } from 'node:worker_threads';
import { databaseError } from '@cyanheads/mcp-ts-core/errors';
import { beforeEach, expect, it, vi } from 'vitest';
import { serveGkgMirrorWorker } from '@/services/gkg-mirror/gkg-mirror-worker.js';

const raw = vi.hoisted(() => vi.fn<() => Promise<unknown>>());
vi.mock('@/services/gkg-mirror/gkg-mirror-store.js', () => ({ createGkgMirror: () => ({ raw }) }));

const port = { postMessage: vi.fn(), on: vi.fn(), close: vi.fn() };
const serve = () =>
  serveGkgMirrorWorker(
    port as unknown as MessagePort,
    { path: 'gkg.db', windowDays: 7 },
    {} as never,
  );
const posted = () => port.postMessage.mock.calls.map(([message]) => message.type);

function openFailure(code: string) {
  return databaseError(
    'Failed to initialize mirror store "gkg.db".',
    {},
    {
      cause: Object.assign(new Error('database is locked'), { code }),
    },
  );
}

beforeEach(() => {
  raw.mockReset();
  vi.clearAllMocks();
});

it.each(['SQLITE_BUSY', 'SQLITE_BUSY_RECOVERY'])(
  'waits out another process upgrading the store (%s), reporting the upgrade meanwhile',
  async (code) => {
    raw
      .mockRejectedValueOnce(openFailure(code))
      .mockRejectedValueOnce(openFailure(code))
      .mockResolvedValue({});
    await serve();
    expect(raw).toHaveBeenCalledTimes(3);
    expect(posted()).toEqual(['upgrading', 'upgrading', 'ready']);
    expect(port.close).not.toHaveBeenCalled();
  },
);

it('reports any other open failure at once', async () => {
  raw.mockRejectedValue(openFailure('SQLITE_NOTADB'));
  await serve();
  expect(raw).toHaveBeenCalledOnce();
  expect(posted()).toEqual(['start_failed']);
  expect(port.close).toHaveBeenCalledOnce();
});
