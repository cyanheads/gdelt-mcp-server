/**
 * @fileoverview Read both quarter-hour event streams independently. The process shares
 * only validated public archives, never queries or their results.
 * @module services/events/event-service
 */
import { setTimeout as delay } from 'node:timers/promises';
import {
  addGkgSlots,
  GKG_FEEDS,
  GKG_SLOT_MS,
  GKG_SLOTS_PER_DAY,
  gkgSlotFromMs,
  parseGkgSlot,
} from '../gkg-mirror/gkg-feed.js';
import { type EventFilters, EventRows, type Feed } from './event-rows.js';

const BASE = 'https://data.gdeltproject.org/gdeltv2/';
const WORKERS = 20;
const CACHE_BYTES = 96 * 1024 * 1024;
const DAY_MS = GKG_SLOTS_PER_DAY * GKG_SLOT_MS;
const FILES_PER_DAY = GKG_FEEDS.length * GKG_SLOTS_PER_DAY;

type Failure = 'missing' | 'unavailable' | 'invalid' | 'deadline' | 'unpublished' | 'unknown';
type Slot = { feed: Feed; slot: string; count?: number; failure?: Failure };
type Window = { startDate: string; endDate: string };
type Query = Window & EventFilters & { offset: number; limit: number };

function date(ms: number) {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Select a chronological chunk, never including a future day. */
export function eventWindow(start?: string, end?: string) {
  const today = date(Date.now());
  const startDate = start ?? end ?? today;
  const last = end ?? today;
  if (startDate > last || last > today || startDate < '2015-02-18') return;
  const seventh = date(Date.parse(startDate) + 6 * DAY_MS);
  if (last <= seventh) return { startDate, endDate: last };
  return {
    startDate,
    endDate: seventh,
    remainingRange: { startDate: date(Date.parse(seventh) + DAY_MS), endDate: last },
  };
}

function suffix(feed: Feed) {
  return feed === 'english' ? '.export.CSV.zip' : '.translation.export.CSV.zip';
}

type Download = { bytes: Uint8Array } | { failure: 'missing' | 'unavailable' };
async function download(path: string, signal: AbortSignal, timeoutMs: number): Promise<Download> {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    const request = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
    try {
      const response = await fetch(BASE + path, {
        signal: request,
        redirect: 'error',
        headers: {
          'User-Agent': 'gdelt-mcp-server (+https://github.com/cyanheads/gdelt-mcp-server)',
        },
      });
      if (response.status === 200) return { bytes: new Uint8Array(await response.arrayBuffer()) };
      await response.body?.cancel();
      if (response.status === 404) return { failure: 'missing' };
      if (response.status < 500 && response.status !== 408) return { failure: 'unavailable' };
    } catch (error) {
      signal.throwIfAborted();
      if (
        !request.aborted &&
        !(error instanceof TypeError) &&
        !(error instanceof DOMException) &&
        !(error instanceof Error && 'code' in error)
      )
        throw error;
    }
    if (attempt) return { failure: 'unavailable' };
    await delay(250, undefined, { signal });
  }
}

async function publishedThrough(feed: Feed, signal: AbortSignal, timeoutMs: number) {
  const response = await download(
    feed === 'english' ? 'lastupdate.txt' : 'lastupdate-translation.txt',
    signal,
    timeoutMs,
  );
  if ('failure' in response) return;
  for (const line of new TextDecoder().decode(response.bytes).split('\n')) {
    const name = line.trim().split('/').at(-1);
    const slot = name?.slice(0, 14);
    if (slot && parseGkgSlot(slot) !== undefined && name === slot + suffix(feed)) return slot;
  }
  return;
}

function coverage(feed: Feed, slots: Slot[], published: string | undefined) {
  const gaps: { startSlot: string; endSlot: string; reason: Failure }[] = [];
  let filesRead = 0;
  let newestSlot: string | undefined;
  for (const { slot, failure } of slots) {
    if (!failure) {
      filesRead++;
      newestSlot = slot;
      continue;
    }
    const gap = gaps.at(-1);
    if (gap?.reason === failure && addGkgSlots(gap.endSlot, 1) === slot) gap.endSlot = slot;
    else gaps.push({ startSlot: slot, endSlot: slot, reason: failure });
  }
  return { feed, filesRead, newestSlot, publishedThrough: published, gaps };
}

/** The active scan limit bounds both in-flight downloads and retained ranking state. */
class EventService {
  #active = 0;
  #cache = new Map<string, Uint8Array>();
  #cacheBytes = 0;
  readonly #timeoutMs: number;
  constructor(timeoutMs: number) {
    this.#timeoutMs = Math.min(timeoutMs, 5_000);
  }

  async #read(task: Slot, rows: EventRows, filters: EventFilters, signal: AbortSignal) {
    const { slot, feed } = task;
    const path = slot + suffix(feed);
    let zip = this.#cache.get(path);
    if (!zip) {
      const result = await download(path, signal, this.#timeoutMs);
      if ('failure' in result) {
        task.failure = result.failure;
        return;
      }
      zip = result.bytes;
    }
    signal.throwIfAborted();
    const count = await rows.add({ feed, slot, zip }, filters);
    if (count === undefined) {
      task.failure = 'invalid';
      return;
    }
    task.count = count;
    delete task.failure;
    if (!this.#cache.has(path)) {
      this.#cache.set(path, zip);
      this.#cacheBytes += zip.byteLength;
      for (const [key, bytes] of this.#cache) {
        if (this.#cacheBytes <= CACHE_BYTES) break;
        this.#cache.delete(key);
        this.#cacheBytes -= bytes.byteLength;
      }
    }
  }

  async search(query: Query, caller: AbortSignal) {
    // The scan stops first, leaving time to rank matches and inflate the page's archives again.
    const signal = AbortSignal.any([caller, AbortSignal.timeout(55_000)]);
    signal.throwIfAborted();
    if (this.#active >= 2) return { kind: 'busy' } as const;
    this.#active++;
    const stop = new AbortController();
    const deadline = AbortSignal.any([signal, stop.signal, AbortSignal.timeout(40_000)]);
    try {
      const rows = new EventRows();
      const start = Date.parse(query.startDate);
      const end = Date.parse(query.endDate) + DAY_MS;
      const slots: Slot[] = [];
      const heads = new Map<Feed, string>();
      if (end > Date.now() - DAY_MS) {
        await Promise.all(
          GKG_FEEDS.map(async (feed) => {
            const head = await publishedThrough(feed, deadline, this.#timeoutMs);
            if (head) heads.set(feed, head);
          }),
        );
      }
      const now = Date.now();
      const today = date(now).replaceAll('-', '');
      for (let ms = start; ms < end; ms += GKG_SLOT_MS) {
        const slot = gkgSlotFromMs(ms);
        for (const feed of GKG_FEEDS) {
          const head = heads.get(feed);
          const failure =
            head && slot > head ? 'unpublished' : !head && ms > now ? 'unknown' : 'deadline';
          slots.push({ feed, slot, failure });
        }
      }
      const work = slots.filter((t) => t.failure === 'deadline').values();
      const worker = async () => {
        for (const task of work) {
          if (deadline.aborted) return;
          try {
            await this.#read(task, rows, query, deadline);
          } catch (error) {
            if (deadline.aborted) return;
            throw error;
          }
          if (!heads.has(task.feed) && task.failure === 'missing' && task.slot.startsWith(today))
            task.failure = 'unknown';
        }
      };
      await Promise.all(Array.from({ length: WORKERS }, worker));
      signal.throwIfAborted();
      const feeds = GKG_FEEDS.map((feed) =>
        coverage(
          feed,
          slots.filter((t) => t.feed === feed),
          heads.get(feed),
        ),
      );
      if (feeds.every((feed) => !feed.filesRead)) return { kind: 'unavailable', feeds } as const;
      const days = [];
      for (let ms = start, i = 0; ms < end; ms += DAY_MS, i += FILES_PER_DAY) {
        const day = slots.slice(i, i + FILES_PER_DAY);
        const read = day.map((t) => t.count).filter((count) => count !== undefined);
        days.push({
          date: date(ms),
          partial: read.length < day.length,
          count: read.length ? read.reduce((sum, count) => sum + count, 0) : null,
        });
      }
      return {
        kind: 'ok',
        coverage: feeds,
        days,
        partial: days.some((d) => d.partial),
        ...(await rows.page(query.offset, query.limit, signal)),
      } as const;
    } catch (error) {
      if (error === signal.reason && !caller.aborted) return { kind: 'timeout' } as const;
      throw error;
    } finally {
      stop.abort();
      this.#active--;
    }
  }
}

let service: EventService | undefined;

/** Initialize the public export cache and shared scan limit at server startup. */
export function initEventService(timeoutMs: number) {
  service = new EventService(timeoutMs);
}

/** Release public archives during teardown. */
export function disposeEventService() {
  service = undefined;
}

/** Requires setup to have completed. */
export function getEventService() {
  if (!service) throw new Error('Event service is not initialized.');
  return service;
}
