/**
 * @fileoverview The worker startup deadline, which a store upgrade lifts, and stopping an upgrade.
 * @module tests/services/gkg-mirror-deadlines.test
 */
import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GkgMirrorClient } from '@/services/gkg-mirror/gkg-mirror-client.js';

const worker = new EventEmitter();
const terminate = vi.fn();
vi.mock('node:worker_threads', async (original) => ({
  ...(await original<typeof import('node:worker_threads')>()),
  Worker: class {
    on = worker.on.bind(worker);
    terminate = terminate;
  },
}));

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  worker.removeAllListeners();
  terminate.mockClear();
});

const DATA = { path: ':memory:', windowDays: 1 };

it('gives a worker that is not upgrading 30 s to start', async () => {
  const rejected = expect(GkgMirrorClient.start(DATA)).rejects.toThrow('did not start within 30 s');
  await vi.advanceTimersByTimeAsync(29_999);
  expect(terminate).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(terminate).toHaveBeenCalledOnce();
  await rejected;
});

it('lets an upgrade run for as long as the store needs', async () => {
  const onUpgrade = vi.fn();
  const pending = GkgMirrorClient.start(DATA, { onUpgrade });
  worker.emit('message', { type: 'upgrading' });
  expect(onUpgrade).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(3 * 60 * 60_000);
  expect(terminate).not.toHaveBeenCalled();
  worker.emit('message', { type: 'ready' });
  await expect(pending).resolves.toBeInstanceOf(GkgMirrorClient);
});

it('stops the worker when the caller aborts an upgrade', async () => {
  const abort = new AbortController();
  const rejected = expect(
    GkgMirrorClient.start(DATA, { signal: abort.signal }),
  ).rejects.toMatchObject({ name: 'AbortError' });
  worker.emit('message', { type: 'upgrading' });
  abort.abort();
  await rejected;
  expect(terminate).toHaveBeenCalledOnce();
});
