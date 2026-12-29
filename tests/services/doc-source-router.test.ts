/**
 * @fileoverview The DOC source router at its own seam: every row of the DOC-then-mirror outcome
 * table (DOC answered, answered empty, or refused; the mirror answered, answered empty, or could
 * not answer), the gate-first refusal and the 45 s / 55 s bounds that keep each row under the 60 s
 * client timeout, the caller's cancellation in each phase, a stale DOC answer winning over the
 * mirror, the unchanged path with no mirror attached, and an explicit window under DOC's 30-minute
 * minimum, decided against the mirror before DOC is asked. The real `gdeltFetch`, retry ladder,
 * pacer (at production spacing), and response cache run with the global `fetch` stubbed; the mirror
 * is a fake honoring the client's contract.
 * @module tests/services/doc-source-router.test
 */

import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, getEnrichment } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type DocMirror,
  type DocRouted,
  disposeDocSourceRouter,
  initDocSourceRouter,
  routeArticleSearch,
  routeBreakdown,
  routeTimeline,
  routeToneDistribution,
} from '@/services/gdelt/doc-source-router.js';
import { getGdeltDocService, initGdeltDocService } from '@/services/gdelt/gdelt-doc-service.js';
import { gdeltFetch } from '@/services/gdelt/gdelt-fetch.js';
import { disposeGdeltPacer, getGdeltPacer, initGdeltPacer } from '@/services/gdelt/gdelt-pacer.js';
import {
  disposeGdeltResponseCache,
  initGdeltResponseCache,
} from '@/services/gdelt/gdelt-response-cache.js';
import type {
  MirrorCoverageStatus,
  MirrorRequest,
  MirrorResponse,
  MirrorResult,
  MirrorWindow,
} from '@/services/gkg-mirror/types.js';

const BASE_URL = 'https://api.gdeltproject.org/api/v2';
const NOW = Date.parse('2026-11-01T12:00:00Z');
const MINUTE = 60_000;

/** The production `GDELT_REQUEST_DELAY_MS` default. */
const PRODUCTION_GAP_MS = 5_300;
/** Past every settle the table expects, the 120 s DOC call deadline included. */
const HORIZON_MS = 150_000;

const OLDEST = '20261025120000';
const NEWEST = '20261101113000';
const READY: MirrorCoverageStatus = {
  ready: true,
  oldestSlot: OLDEST,
  newestSlot: NEWEST,
};

const RATE_LIMIT_TEXT = 'Please limit requests to one every 5 seconds.';
const RATE_LIMIT_HINT =
  'Back off before retrying; five seconds is minimum request spacing, not a recovery guarantee, and rate limiting may persist longer. Honor Retry-After when supplied.';
const UNAVAILABLE_HINT = 'Retry after a short delay; GDELT may be temporarily unavailable.';

const DOC_ARTICLE = {
  url: 'https://example.com/doc',
  title: 'From DOC',
  seendate: '20261101T110000Z',
  domain: 'example.com',
  language: 'English',
  sourcecountry: 'United States',
};
const MIRROR_ARTICLE = {
  url: 'https://example.org/mirror',
  title: 'From the mirror',
  seendate: '20261101T110000Z',
  domain: 'example.org',
  language: 'English',
  sourcecountry: '',
};

/** A 24-hour artlist call at NOW: requested 2026-10-31T12:00 – 2026-11-01T12:00. */
const SEARCH = { query: 'climate', timespan: '24h', maxRecords: 75, sort: 'relevance' } as const;

/** SEARCH with no timespan: DOC's default window, or explicit dates spread over it. */
const { timespan: _, ...UNTIMED } = SEARCH;

/** What the mirror answers SEARCH with: it holds slots only through NEWEST. */
const SEARCH_COVERAGE = {
  requestedStart: '2026-10-31T12:00:00Z',
  requestedEnd: '2026-11-01T12:00:00Z',
  answeredStart: '2026-10-31T12:00:00Z',
  answeredEnd: '2026-11-01T11:30:00Z',
  missingSlots: 0,
};

/** The part of SEARCH's window the mirror holds. */
const SEARCH_HELD = { startDatetime: '20261031120000', endDatetime: NEWEST };

/** An explicit window a second short of the 30 minutes DOC accepts, inside the mirror's slots. */
const SHORT = { startDatetime: '20261031120000', endDatetime: '20261031122959' } as const;
const SHORT_FAULT =
  'The window 20261031120000–20261031122959 spans 29 minutes 59 seconds, under the 30 minutes the GDELT DOC API accepts for a startDatetime/endDatetime window.';
const SHORT_HINT =
  'Set endDatetime at least 30 minutes after startDatetime, or omit both and use a timespan of 15 minutes or more for a window ending now.';

const MIRROR_ARTLIST: MirrorResult = {
  kind: 'artlist',
  result: { articles: [MIRROR_ARTICLE], totalReturned: 1 },
};
const MIRROR_NO_ARTICLES: MirrorResult = {
  kind: 'artlist',
  result: { articles: [], totalReturned: 0 },
};

// ─── Upstream and mirror fakes ────────────────────────────────────────────────

type Upstream = (url: string, init?: RequestInit) => Promise<Response>;
let upstream: ReturnType<typeof vi.fn<Upstream>>;

const ok = (body: unknown) => () => new Response(JSON.stringify(body), { status: 200 });
const refused = () => new Response(RATE_LIMIT_TEXT, { status: 429 });

/** Answer each DOC request by its `query`; `'hang'` holds it open until its signal aborts. */
function answerDoc(pick: (query: string) => 'hang' | (() => Response)): void {
  upstream.mockImplementation((url, init) => {
    const behaviour = pick(new URL(url).searchParams.get('query') ?? '');
    if (behaviour !== 'hang') return Promise.resolve(behaviour());
    const signal = init?.signal as AbortSignal;
    return new Promise<Response>((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  });
}

/** DOC requests sent for `query`. */
function requestsFor(query: string): number {
  return upstream.mock.calls.filter(([url]) => new URL(url).searchParams.get('query') === query)
    .length;
}

/** ISO 8601 for a 14-digit UTC stamp, as the mirror renders coverage. */
function iso(stamp: string): string {
  return `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}T${stamp.slice(8, 10)}:${stamp.slice(10, 12)}:${stamp.slice(12, 14)}Z`;
}

/**
 * An `answered` response over `window` clipped to the slots the fake holds, carrying a copy of
 * `result` so a routed answer compared with `result` shows a change made on the way.
 */
function answered(result: MirrorResult, matched: number) {
  return ({ window }: { window: MirrorWindow }): MirrorResponse => ({
    outcome: 'answered',
    answer: structuredClone(result),
    matched,
    coverage: {
      requestedStart: iso(window.startDatetime),
      requestedEnd: iso(window.endDatetime),
      answeredStart: iso(window.startDatetime > OLDEST ? window.startDatetime : OLDEST),
      answeredEnd: iso(window.endDatetime < NEWEST ? window.endDatetime : NEWEST),
      missingSlots: 0,
    },
  });
}

type FakeMirrorOptions = {
  status?: MirrorCoverageStatus | Error | (() => Promise<MirrorCoverageStatus>);
  respond?: (req: MirrorRequest) => MirrorResponse;
  /** How long `execute` takes; `Infinity` never answers. */
  delayMs?: number;
};

/**
 * Attach a fake mirror honoring the client's contract: `status()` and `execute()` reject with the
 * signal's reason, untouched, the moment it aborts.
 */
function attachMirror({
  status = READY,
  respond = answered(MIRROR_ARTLIST, 1),
  delayMs = 0,
}: FakeMirrorOptions = {}) {
  const signals: AbortSignal[] = [];
  const mirror = {
    status: vi.fn(async (signal?: AbortSignal) => {
      signal?.throwIfAborted();
      if (status instanceof Error) throw status;
      if (typeof status !== 'function') return status;
      const aborted = Promise.withResolvers<never>();
      signal?.addEventListener('abort', () => aborted.reject(signal.reason), { once: true });
      return Promise.race([status(), aborted.promise]);
    }),
    execute: vi.fn(
      (req: MirrorRequest, signal: AbortSignal) =>
        new Promise<MirrorResponse>((resolve, reject) => {
          signals.push(signal);
          if (signal.aborted) {
            reject(signal.reason);
            return;
          }
          // An instant answer settles on the microtask queue, adding nothing to the clock.
          if (delayMs === 0) {
            resolve(respond(req));
            return;
          }
          const onAbort = () => {
            clearTimeout(timer);
            reject(signal.reason);
          };
          const timer =
            delayMs === Number.POSITIVE_INFINITY
              ? undefined
              : setTimeout(() => {
                  signal.removeEventListener('abort', onAbort);
                  resolve(respond(req));
                }, delayMs);
          signal.addEventListener('abort', onAbort, { once: true });
        }),
    ),
  } satisfies DocMirror;
  initDocSourceRouter(() => mirror);
  return { ...mirror, signals };
}

/**
 * Watch `pending` without driving the clock: `result()` resolves to its value or error and how
 * long after now, on the fake clock, it settled.
 */
function timed<T>(pending: Promise<T>) {
  const startedAt = Date.now();
  let settledAt: number | undefined;
  const outcome = pending.then(
    (value) => {
      settledAt = Date.now();
      return { value, error: undefined };
    },
    (error: unknown) => {
      settledAt = Date.now();
      return { value: undefined, error: error as McpError };
    },
  );
  return {
    async result() {
      const settled = await outcome;
      if (settledAt === undefined) throw new Error('the call never settled');
      return { ...settled, afterMs: settledAt - startedAt };
    },
  };
}

/** Run `pending` to the horizon and measure on the fake clock how long after now it settled. */
async function settle<T>(pending: Promise<T>) {
  const watched = timed(pending);
  await vi.advanceTimersByTimeAsync(HORIZON_MS);
  return watched.result();
}

/** Close DOC's cooldown with one refused request for another query. */
async function closeCooldownGate(): Promise<void> {
  const refusal = gdeltFetch(
    `${BASE_URL}/doc/doc`,
    new URLSearchParams({ query: 'other' }),
    createMockContext(),
    'test',
    'GDELT DOC',
  ).catch((error: unknown) => error);
  await vi.advanceTimersByTimeAsync(0);
  await refusal;
  expect(getGdeltPacer(`${BASE_URL}/doc/doc`).cooldown.remainingMs).toBe(5_000);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  // The midpoint draw makes every retry backoff exactly its nominal value.
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  upstream = vi.fn<Upstream>(async () => {
    throw new Error('unmocked fetch');
  });
  vi.stubGlobal('fetch', upstream);
  initGdeltPacer(PRODUCTION_GAP_MS);
  initGdeltResponseCache();
  initGdeltDocService({} as never, {} as never, { baseUrl: BASE_URL } as never);
});

afterEach(() => {
  disposeDocSourceRouter();
  disposeGdeltPacer();
  disposeGdeltResponseCache();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

// ─── No mirror ────────────────────────────────────────────────────────────────

describe('with no mirror attached', () => {
  it('calls DOC exactly as the tools did before routing, and adds nothing to the answer', async () => {
    answerDoc(() => ok({ articles: [DOC_ARTICLE] }));
    const search = vi.spyOn(getGdeltDocService(), 'searchArticles');
    const ctx = createMockContext();

    const { value, afterMs } = await settle(routeArticleSearch(SEARCH, ctx));

    expect(value).toEqual({ result: { articles: [DOC_ARTICLE], totalReturned: 1 } });
    expect(search.mock.calls).toEqual([[SEARCH, ctx]]);
    expect(getEnrichment(ctx)).toEqual({});
    expect(afterMs).toBe(0);
  });

  it('passes an empty answer through untouched', async () => {
    answerDoc(() => ok({}));
    const ctx = createMockContext();

    const { value } = await settle(routeArticleSearch(SEARCH, ctx));

    expect(value).toEqual({ result: { articles: [], totalReturned: 0 } });
    expect(getEnrichment(ctx)).toEqual({});
  });

  it("rejects with DOC's own error, carrying no attempts", async () => {
    answerDoc(() => refused);

    const { error } = await settle(routeArticleSearch(SEARCH, createMockContext()));

    expect(error).toBeInstanceOf(McpError);
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.RateLimited,
      data: { reason: 'gdelt_rate_limited', recovery: { hint: RATE_LIMIT_HINT } },
    });
    expect(error?.data).not.toHaveProperty('attempts');
  });

  it('treats a disposed mirror client as no mirror', async () => {
    initDocSourceRouter(() => undefined);
    answerDoc(() => ok({ articles: [DOC_ARTICLE] }));
    const ctx = createMockContext();

    await settle(routeArticleSearch(SEARCH, ctx));

    expect(getEnrichment(ctx)).toEqual({});
  });
});

describe('filter-only mirror routing', () => {
  const search = { ...SEARCH, query: 'theme:MANMADE_DISASTER', sort: 'dateDesc' } as const;

  it.each([
    { query: 'earthquake' },
    { query: '"climate change"' },
    { query: 'theme:FLOOD -rain' },
    { query: '(theme:FLOOD OR rain)' },
    { query: 'near20:"rain flood"' },
    { query: 'unknown:value' },
    { query: 'sourcecountry:japan' },
    { query: 'theme:FLOOD -sourcecountry:japan' },
    { query: '(theme:FLOOD OR sourcecountry:japan)' },
    { sort: 'relevance' },
    { sort: 'hybridRel' },
    { timespan: '15min' },
    { startDatetime: '20261025115959', endDatetime: NEWEST },
    { startDatetime: OLDEST, endDatetime: '20261101113001' },
  ] as const)('keeps DOC first for %j', async (params) => {
    const mirror = attachMirror();
    answerDoc(() => ok({ articles: [DOC_ARTICLE] }));
    const ctx = createMockContext();
    const { value } = await settle(routeArticleSearch({ ...search, ...params }, ctx));
    expect(value?.result.articles).toEqual([DOC_ARTICLE]);
    expect(getEnrichment(ctx)).toEqual({ source: 'doc_api' });
    expect(mirror.execute).not.toHaveBeenCalled();
  });

  it.each([
    ['dateDesc', 'theme:MANMADE_DISASTER'],
    ['dateAsc', '(theme:FLOOD OR domain:example.org) -domainis:example.net'],
    ['toneAsc', 'sourcelang:english -toneabs>4'],
    ['toneDesc', 'tone<-2'],
  ] as const)('skips DOC for %s %s even on zero matches', async (sort, query) => {
    const mirror = attachMirror({ respond: answered(MIRROR_NO_ARTICLES, 0) });
    const doc = vi.spyOn(getGdeltDocService(), 'searchArticles');
    answerDoc(() => ok({ articles: [DOC_ARTICLE] }));
    const ctx = createMockContext();
    const { value } = await settle(routeArticleSearch({ ...search, sort, query }, ctx));
    expect(value?.result).toEqual(MIRROR_NO_ARTICLES.result);
    expect(value?.held).toEqual(SEARCH_HELD);
    expect(getEnrichment(ctx)).toEqual({ source: 'gkg_mirror', coverage: SEARCH_COVERAGE });
    expect(mirror.execute).toHaveBeenCalledOnce();
    expect(doc).not.toHaveBeenCalled();
    expect(upstream).not.toHaveBeenCalled();
  });

  it.each([
    [15, 'gkg_mirror'],
    [15 + 1 / 60, 'doc_api'],
    [20, 'doc_api'],
  ] as const)('routes a 24h window %s minutes after 30 minutes of lag', async (minutes, source) => {
    vi.setSystemTime(NOW + minutes * MINUTE);
    attachMirror();
    answerDoc(() => ok({ articles: [DOC_ARTICLE] }));
    const ctx = createMockContext();
    await settle(routeArticleSearch(search, ctx));
    expect(getEnrichment(ctx)).toMatchObject({
      source,
      ...(source === 'gkg_mirror' && { coverage: { answeredEnd: '2026-11-01T11:30:00Z' } }),
    });
  });

  it.each([
    ['20261031114500', 'gkg_mirror'],
    ['20261031120000', 'doc_api'],
    ['20261101000000', 'doc_api'],
    ['20261101113000', 'doc_api'],
  ] as const)('checks the missing slot %s inside the window only', async (slot, source) => {
    attachMirror({ status: { ...READY, missingSlots: [slot] } });
    answerDoc(() => ok({ articles: [DOC_ARTICLE] }));
    const ctx = createMockContext();
    await settle(routeArticleSearch(search, ctx));
    expect(getEnrichment(ctx)).toMatchObject({ source });
  });

  const failed = { outcome: 'store_error', detail: 'Store unavailable.' } as const;

  it.each([{}, { timespan: '   \n ' }])(
    'keeps DOC first for its default window even when the mirror covers it (%j)',
    async (params) => {
      const mirror = attachMirror({
        status: { ...READY, oldestSlot: '20260701120000', newestSlot: '20261101120000' },
      });
      answerDoc(() => ok({ articles: [DOC_ARTICLE] }));
      const ctx = createMockContext();
      await settle(
        routeArticleSearch({ ...UNTIMED, ...params, query: search.query, sort: search.sort }, ctx),
      );
      expect(getEnrichment(ctx)).toEqual({ source: 'doc_api' });
      expect(mirror.execute).not.toHaveBeenCalled();
    },
  );

  it('waits out a cooldown after a failed mirror and reuses DOC’s cached answer', async () => {
    const mirror = attachMirror({ respond: () => failed });
    answerDoc(() => refused);
    await closeCooldownGate();
    answerDoc(() => ok({ articles: [DOC_ARTICLE] }));
    const first = timed(routeArticleSearch(search, createMockContext()));
    await vi.advanceTimersByTimeAsync(PRODUCTION_GAP_MS);
    expect((await first.result()).afterMs).toBe(PRODUCTION_GAP_MS);
    const ctx = createMockContext();
    await settle(routeArticleSearch(search, ctx));
    expect(requestsFor(search.query)).toBe(1);
    expect(mirror.execute).toHaveBeenCalledTimes(2);
    expect(getEnrichment(ctx)).toEqual({
      source: 'doc_api',
      attempts: [
        { source: 'gkg_mirror', ...failed },
        { source: 'doc_api', outcome: 'answered' },
      ],
    });
  });

  it('never converts invalid_query into a mirror refusal or a retry', async () => {
    const mirror = attachMirror({ respond: () => failed });
    answerDoc(() => () => new Response('The specified phrase is too short or too long.'));
    const { error } = await settle(routeArticleSearch(search, createMockContext()));
    expect(error?.data?.reason).toBe('invalid_query');
    expect(mirror.execute).toHaveBeenCalledOnce();
    expect(upstream).toHaveBeenCalledOnce();
  });

  it('honors a supplied 30-minute window over timespan and rechecks its exact end', async () => {
    const window = { startDatetime: '20261101110000', endDatetime: NEWEST };
    const mirror = attachMirror({
      respond: () => ({
        outcome: 'answered',
        answer: MIRROR_ARTLIST,
        matched: 1,
        coverage: {
          requestedStart: iso(window.startDatetime),
          requestedEnd: iso(NEWEST),
          answeredStart: iso(window.startDatetime),
          answeredEnd: '2026-11-01T11:15:00Z',
          missingSlots: 0,
        },
      }),
    });
    answerDoc(() => ok({ articles: [DOC_ARTICLE] }));
    const ctx = createMockContext();
    await settle(routeArticleSearch({ ...search, ...window }, ctx));
    expect(mirror.execute).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ window }),
      expect.any(AbortSignal),
    );
    expect(getEnrichment(ctx)).toMatchObject({
      source: 'doc_api',
      attempts: [{ outcome: 'outside_coverage' }, { outcome: 'answered' }],
    });
  });
  it.each([
    { outcome: 'store_error', status: new Error('private path') },
    { outcome: 'store_error', respond: () => failed },
    { outcome: 'not_ready', respond: () => ({ outcome: 'not_ready', detail: 'Lost readiness.' }) },
    {
      outcome: 'outside_coverage',
      respond: () => ({ outcome: 'outside_coverage', detail: 'Expired.' }),
    },
    ...[
      { missingSlots: 1 },
      { answeredStart: '2026-10-31T12:15:00Z' },
      { answeredEnd: '2026-11-01T11:00:00Z' },
    ].map((change) => ({
      outcome: 'outside_coverage',
      respond: (): MirrorResponse => ({
        outcome: 'answered',
        answer: MIRROR_ARTLIST,
        matched: 1,
        coverage: { ...SEARCH_COVERAGE, ...change },
      }),
    })),
  ] satisfies (FakeMirrorOptions & { outcome: string })[])(
    'asks DOC once after $outcome',
    async ({ outcome, ...options }) => {
      const mirror = attachMirror(options);
      answerDoc(() => ok({ articles: [DOC_ARTICLE] }));
      const ctx = createMockContext();
      const { value } = await settle(routeArticleSearch(search, ctx));
      expect(value?.result.articles).toEqual([DOC_ARTICLE]);
      expect(getEnrichment(ctx)).toMatchObject({
        source: 'doc_api',
        attempts: [
          { source: 'gkg_mirror', outcome },
          { source: 'doc_api', outcome: 'answered' },
        ],
      });
      expect(JSON.stringify(getEnrichment(ctx))).not.toContain('private path');
      expect(mirror.status).toHaveBeenCalledOnce();
      expect(mirror.execute).toHaveBeenCalledTimes('status' in options ? 0 : 1);
      expect(upstream).toHaveBeenCalledOnce();
    },
  );

  it.each([
    ['empty', ok({})],
    ['rate_limited', refused],
    ['unavailable', 'hang'],
  ] as const)('retains both attempts on DOC %s after a store error', async (outcome, response) => {
    const mirror = attachMirror({ respond: () => failed, delayMs: 25_000 });
    answerDoc(() => response);
    const ctx = createMockContext();
    const { value, error, afterMs } = await settle(routeArticleSearch(search, ctx));
    const attempts = [
      { source: 'gkg_mirror', ...failed },
      { source: 'doc_api', outcome },
    ];
    if (outcome === 'empty') {
      expect(value?.result.articles).toEqual([]);
      expect(getEnrichment(ctx)).toEqual({ source: 'doc_api', attempts });
    } else {
      expect(error?.data).toMatchObject({ reason: `gdelt_${outcome}`, attempts });
      if (outcome === 'rate_limited') expect(error?.code).toBe(JsonRpcErrorCode.RateLimited);
      else expect(afterMs).toBe(55_000);
    }
    expect(mirror.execute).toHaveBeenCalledOnce();
  });

  it('reports only the mirror attempt if the deadline leaves no time to start DOC', async () => {
    attachMirror({ delayMs: Number.POSITIVE_INFINITY });
    answerDoc(() => ok({ articles: [DOC_ARTICLE] }));
    const { error, afterMs } = await settle(routeArticleSearch(search, createMockContext()));
    expect(afterMs).toBe(55_000);
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.ServiceUnavailable,
      message: expect.stringContaining('deadline passed before the DOC request could start'),
      data: {
        reason: 'gdelt_unavailable',
        retryable: true,
        attempts: [{ source: 'gkg_mirror', outcome: 'store_error' }],
      },
    });
    expect(upstream).not.toHaveBeenCalled();
  });

  it('can still dispatch DOC with one millisecond left after the mirror fails', async () => {
    attachMirror({ delayMs: 54_999, respond: () => failed });
    answerDoc(() => ok({ articles: [DOC_ARTICLE] }));
    const { value, afterMs } = await settle(routeArticleSearch(search, createMockContext()));
    expect(afterMs).toBe(54_999);
    expect(value?.result.articles).toEqual([DOC_ARTICLE]);
    expect(upstream).toHaveBeenCalledOnce();
  });

  it.each([0, 15])(
    'uses a %i-minute-old cached DOC answer at the routing deadline',
    async (age) => {
      const fixed = { ...search, startDatetime: '20261101110000', endDatetime: NEWEST };
      answerDoc(() => ok({ articles: [DOC_ARTICLE] }));
      await routeArticleSearch(fixed, createMockContext());
      vi.setSystemTime(NOW + age * MINUTE);
      attachMirror({ delayMs: Number.POSITIVE_INFINITY });
      const ctx = createMockContext();
      const { value, afterMs } = await settle(routeArticleSearch(fixed, ctx));
      expect(afterMs).toBe(55_000);
      expect(value?.result.articles).toEqual([DOC_ARTICLE]);
      expect(upstream).toHaveBeenCalledOnce();
      if (age === 0) expect(getEnrichment(ctx)).not.toHaveProperty('staleResponse');
      else
        expect(getEnrichment(ctx)).toMatchObject({
          staleResponse: { reason: 'gdelt_unavailable' },
        });
    },
  );

  it('propagates cancellation while the primary mirror answers', async () => {
    const controller = new AbortController();
    attachMirror({ delayMs: 1000 });
    answerDoc(() => ok({}));
    const ctx = createMockContext({ signal: controller.signal });
    const pending = timed(routeArticleSearch(search, ctx));
    await vi.advanceTimersByTimeAsync(1);
    controller.abort(new Error('cancelled'));
    expect((await pending.result()).error).toBe(controller.signal.reason);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('keeps the short-window decision ahead of a fully eligible query', async () => {
    attachMirror();
    const ctx = createMockContext();
    await settle(routeArticleSearch({ ...search, ...SHORT }, ctx));
    expect(getEnrichment(ctx)).toMatchObject({
      attempts: [
        { source: 'doc_api', outcome: 'window_too_short' },
        { source: 'gkg_mirror', outcome: 'answered' },
      ],
    });
    expect(upstream).not.toHaveBeenCalled();
  });
});

// ─── Outcome table ────────────────────────────────────────────────────────────

describe('DOC answers with data', () => {
  it('returns it as doc_api without consulting the mirror', async () => {
    const mirror = attachMirror();
    answerDoc(() => ok({ articles: [DOC_ARTICLE] }));
    const search = vi.spyOn(getGdeltDocService(), 'searchArticles');
    const ctx = createMockContext();

    const { value, afterMs } = await settle(routeArticleSearch(SEARCH, ctx));

    expect(value).toEqual({
      result: { articles: [DOC_ARTICLE], totalReturned: 1 },
      held: SEARCH_HELD,
    });
    expect(getEnrichment(ctx)).toEqual({ source: 'doc_api' });
    expect(mirror.execute).not.toHaveBeenCalled();
    // The mirror could answer, so DOC was held to its fallback budget.
    expect(search.mock.calls).toEqual([[SEARCH, ctx, { hasFallback: true }]]);
    expect(afterMs).toBe(0);
  });

  it('returns a stale stored DOC answer as doc_api on a refused refetch, without the mirror', async () => {
    const mirror = attachMirror();
    answerDoc(() => ok({ articles: [DOC_ARTICLE] }));
    await settle(routeArticleSearch(SEARCH, createMockContext()));
    vi.setSystemTime(Date.now() + 15 * MINUTE);
    answerDoc(() => refused);
    const ctx = createMockContext();

    const { value } = await settle(routeArticleSearch(SEARCH, ctx));

    expect(value).toEqual({
      result: { articles: [DOC_ARTICLE], totalReturned: 1 },
      held: { ...SEARCH_HELD, startDatetime: '20261031121730' },
    });
    expect(getEnrichment(ctx)).toEqual({
      source: 'doc_api',
      staleResponse: expect.objectContaining({ reason: 'gdelt_rate_limited' }),
    });
    expect(requestsFor('climate')).toBe(2);
    expect(mirror.execute).not.toHaveBeenCalled();
  });
});

describe('DOC answers empty', () => {
  it("replaces it with the mirror's answer when the mirror has a match", async () => {
    const mirror = attachMirror();
    answerDoc(() => ok({}));
    const ctx = createMockContext();

    const { value, afterMs } = await settle(routeArticleSearch(SEARCH, ctx));

    expect(value).toEqual({
      result: MIRROR_ARTLIST.result,
      standIn: { standsInFor: 'empty', matched: 1, keywords: 'required' },
      held: SEARCH_HELD,
    });
    expect(getEnrichment(ctx)).toEqual({
      source: 'gkg_mirror',
      attempts: [
        { source: 'doc_api', outcome: 'empty' },
        { source: 'gkg_mirror', outcome: 'answered' },
      ],
      coverage: SEARCH_COVERAGE,
    });
    expect(mirror.execute).toHaveBeenCalledOnce();
    expect(afterMs).toBe(0);
  });

  it("keeps DOC's empty answer when the mirror has no match either", async () => {
    attachMirror({ respond: answered(MIRROR_NO_ARTICLES, 0) });
    answerDoc(() => ok({}));
    const ctx = createMockContext();

    const { value } = await settle(routeArticleSearch(SEARCH, ctx));

    expect(value).toEqual({ result: { articles: [], totalReturned: 0 } });
    expect(getEnrichment(ctx)).toEqual({
      source: 'doc_api',
      attempts: [
        { source: 'doc_api', outcome: 'empty' },
        { source: 'gkg_mirror', outcome: 'empty' },
      ],
    });
  });

  it.each<[string, FakeMirrorOptions & { query?: string }, object]>([
    [
      'cannot compile the query',
      { query: 'near20:"flu virus"' },
      {
        outcome: 'not_compiled',
        detail:
          'It cannot evaluate "near20:\\"flu virus\\"": Proximity and repeat operators need article text, which the GKG mirror does not store.',
      },
    ],
    [
      'has not completed a sync',
      { status: { ready: false } },
      { outcome: 'not_ready', detail: 'The local GKG mirror has not completed an init run.' },
    ],
    [
      'fails in its store',
      {
        respond: () => ({ outcome: 'store_error', detail: 'The local GKG mirror did not answer.' }),
      },
      { outcome: 'store_error', detail: 'The local GKG mirror did not answer.' },
    ],
  ])("keeps DOC's empty answer when the mirror %s, listing why", async (_, options, attempt) => {
    const mirror = attachMirror(options);
    answerDoc(() => ok({}));
    const ctx = createMockContext();

    const { value } = await settle(
      routeArticleSearch({ ...SEARCH, query: options.query ?? SEARCH.query }, ctx),
    );

    expect(value).toEqual({ result: { articles: [], totalReturned: 0 } });
    expect(getEnrichment(ctx)).toEqual({
      source: 'doc_api',
      attempts: [
        { source: 'doc_api', outcome: 'empty' },
        { source: 'gkg_mirror', ...attempt },
      ],
    });
    if (options.query) expect(mirror.status).not.toHaveBeenCalled();
  });
});

describe('DOC refuses', () => {
  type Refusal = {
    trigger: string;
    arrange: (background: (pending: Promise<unknown>) => void) => void | Promise<void>;
    outcome: 'rate_limited' | 'unavailable';
    /** When DOC's refusal reaches the router, from the call's start. */
    afterMs: number;
    /** DOC requests the call itself sent. */
    requests: number;
  };

  const REFUSALS: Refusal[] = [
    {
      trigger: 'an HTTP 429',
      arrange: () => answerDoc(() => refused),
      outcome: 'rate_limited',
      afterMs: 0,
      requests: 1,
    },
    {
      trigger: 'an HTTP-200 plain-text rate-limit notice',
      arrange: () => answerDoc(() => () => new Response(RATE_LIMIT_TEXT, { status: 200 })),
      outcome: 'rate_limited',
      afterMs: 0,
      requests: 1,
    },
    {
      trigger: 'an HTTP-200 HTML rate-limit notice',
      arrange: () =>
        answerDoc(
          () => () =>
            new Response('<!DOCTYPE html><html><body>Rate limit exceeded.</body></html>', {
              status: 200,
            }),
        ),
      outcome: 'rate_limited',
      afterMs: 0,
      requests: 1,
    },
    {
      trigger: 'a pacer shed behind seventeen queued requests',
      arrange: (background) => {
        answerDoc(() => ok({}));
        for (let i = 0; i < 17; i++) {
          background(
            gdeltFetch(
              `${BASE_URL}/doc/doc`,
              new URLSearchParams({ query: `queued ${i}` }),
              createMockContext(),
              'test',
              'GDELT DOC',
            ),
          );
        }
      },
      outcome: 'rate_limited',
      afterMs: 0,
      requests: 0,
    },
    {
      trigger: 'a closed cooldown gate (gate first)',
      arrange: async () => {
        answerDoc(() => refused);
        await closeCooldownGate();
      },
      outcome: 'rate_limited',
      afterMs: 0,
      requests: 0,
    },
    {
      trigger: 'HTTP 503 on all four attempts',
      arrange: () => answerDoc(() => () => new Response('Unavailable', { status: 503 })),
      outcome: 'unavailable',
      afterMs: 35_900,
      requests: 4,
    },
    {
      trigger: 'a request that hangs until the 45 s fallback budget',
      arrange: () => answerDoc(() => 'hang'),
      outcome: 'unavailable',
      afterMs: 45_000,
      requests: 1,
    },
  ];

  describe.each(REFUSALS)('with $trigger', (row) => {
    it(`answers from the mirror ${row.afterMs} ms after the call starts`, async () => {
      const mirror = attachMirror();
      const background: Array<Promise<unknown>> = [];
      await row.arrange((pending) => background.push(pending));
      const ctx = createMockContext();

      const { value, afterMs } = await settle(routeArticleSearch(SEARCH, ctx));
      await Promise.allSettled(background);

      expect(afterMs).toBe(row.afterMs);
      expect(afterMs).toBeLessThan(60_000);
      expect(value).toEqual({
        result: MIRROR_ARTLIST.result,
        standIn: { standsInFor: row.outcome, matched: 1, keywords: 'required' },
        held: SEARCH_HELD,
      });
      expect(getEnrichment(ctx)).toEqual({
        source: 'gkg_mirror',
        attempts: [
          { source: 'doc_api', outcome: row.outcome, detail: expect.any(String) },
          { source: 'gkg_mirror', outcome: 'answered' },
        ],
        coverage: SEARCH_COVERAGE,
      });
      expect(requestsFor('climate')).toBe(row.requests);
      expect(mirror.execute).toHaveBeenCalledOnce();
    });
  });

  it('answers from the mirror with zero matches, as an answer rather than an error', async () => {
    attachMirror({ respond: answered(MIRROR_NO_ARTICLES, 0) });
    answerDoc(() => refused);
    const ctx = createMockContext();

    const { value } = await settle(routeArticleSearch(SEARCH, ctx));

    expect(value).toEqual({
      result: MIRROR_NO_ARTICLES.result,
      standIn: { standsInFor: 'rate_limited', matched: 0, keywords: 'required' },
      held: SEARCH_HELD,
    });
    expect(getEnrichment(ctx)).toMatchObject({
      source: 'gkg_mirror',
      attempts: [
        { source: 'doc_api', outcome: 'rate_limited' },
        { source: 'gkg_mirror', outcome: 'empty' },
      ],
    });
  });

  /** The plan's own table is `requiresKeyword` in doc-query-compiler.test.ts; one row per value. */
  it.each([
    ['earthquake sourcecountry:japan', 'required'],
    ['theme:NATURAL_DISASTER_EARTHQUAKE -aftershock', 'unrequired'],
    ['theme:NATURAL_DISASTER_EARTHQUAKE sourcecountry:japan', 'none'],
  ] as const)(
    'reads the keywords of %s from the plan the mirror answered: %s',
    async (query, keywords) => {
      attachMirror();
      answerDoc(() => refused);

      const { value } = await settle(routeArticleSearch({ ...SEARCH, query }, createMockContext()));

      expect(value?.standIn).toEqual({ standsInFor: 'rate_limited', matched: 1, keywords });
    },
  );

  it('omits coverage when the mirror answered the whole requested window', async () => {
    attachMirror();
    answerDoc(() => refused);
    const ctx = createMockContext();
    const window = { startDatetime: '20261030000000', endDatetime: '20261031000000' };

    await settle(routeArticleSearch({ ...UNTIMED, ...window }, ctx));

    expect(getEnrichment(ctx)).toMatchObject({ source: 'gkg_mirror' });
    expect(getEnrichment(ctx)).not.toHaveProperty('coverage');
  });

  it('discloses the slots missing inside an answered window', async () => {
    const coverage = { ...SEARCH_COVERAGE, missingSlots: 3 };
    attachMirror({
      respond: () => ({ outcome: 'answered', answer: MIRROR_ARTLIST, matched: 1, coverage }),
    });
    answerDoc(() => refused);
    const ctx = createMockContext();

    const { value } = await settle(routeArticleSearch(SEARCH, ctx));
    expect(value?.standIn?.partial).toEqual(coverage);
    expect(getEnrichment(ctx)).toMatchObject({ coverage });
  });

  it.each([
    [45, false],
    [46, true],
  ] as const)(
    'applies the publication allowance at %i minutes only for a relative window',
    async (minutes, partial) => {
      const coverage = {
        ...SEARCH_COVERAGE,
        answeredEnd: new Date(NOW - minutes * 60_000).toISOString(),
      };
      attachMirror({
        respond: () => ({ outcome: 'answered', answer: MIRROR_ARTLIST, matched: 1, coverage }),
      });
      answerDoc(() => refused);
      const { value } = await settle(routeArticleSearch(SEARCH, createMockContext()));
      expect(value?.standIn?.partial).toEqual(partial ? coverage : undefined);
      const explicit = await settle(
        routeArticleSearch(
          { ...UNTIMED, startDatetime: '20261031120000', endDatetime: '20261101120000' },
          createMockContext(),
        ),
      );
      expect(explicit.value?.standIn?.partial).toEqual(coverage);
    },
  );

  describe('and the mirror cannot answer', () => {
    type Row = {
      name: string;
      mirror: FakeMirrorOptions;
      params?: Partial<Parameters<typeof routeArticleSearch>[0]>;
      /** Drop SEARCH's timespan: DOC's default window, or the explicit dates in `params`. */
      untimed?: true;
      outcome: string;
      detail: string;
      hint: string;
      /** The pre-check settled it: DOC was not held to the fallback budget and execute never ran. */
      beforeDoc: boolean;
    };

    const ROWS: Row[] = [
      {
        name: 'a query it cannot compile',
        mirror: {},
        params: { query: 'climate near20:"flu virus"' },
        outcome: 'not_compiled',
        detail:
          'It cannot evaluate "near20:\\"flu virus\\"": Proximity and repeat operators need article text, which the GKG mirror does not store.',
        hint: 'Without "near20:\\"flu virus\\"" in the query, the local GKG mirror could answer while GDELT refuses.',
        beforeDoc: true,
      },
      {
        name: 'a query longer than it compiles',
        mirror: {},
        params: { query: `climate ${'a'.repeat(993)}` },
        outcome: 'not_compiled',
        detail: 'The query is longer than the 1,000 characters the GKG mirror compiles.',
        hint: 'A query of up to 1,000 characters lets the local GKG mirror answer while GDELT refuses.',
        beforeDoc: true,
      },
      {
        name: 'a timespan it cannot resolve',
        mirror: {},
        params: { timespan: '2fortnights' },
        outcome: 'not_compiled',
        detail: 'It cannot resolve timespan "2fortnights" to a window.',
        hint: 'A timespan such as "24h" or "7d", or an explicit startDatetime/endDatetime window, lets the local GKG mirror answer while GDELT refuses.',
        beforeDoc: true,
      },
      {
        name: 'no completed sync',
        mirror: { status: { ready: false } },
        outcome: 'not_ready',
        detail: 'The local GKG mirror has not completed an init run.',
        hint: "The local GKG mirror answers once the server operator's first sync (mirror:init) has completed.",
        beforeDoc: true,
      },
      {
        name: 'a window before its oldest slot',
        mirror: {},
        params: { startDatetime: '20261001000000', endDatetime: '20261002000000' },
        untimed: true,
        outcome: 'outside_coverage',
        detail:
          'The requested window 20261001000000–20261002000000 lies outside the slots the local GKG mirror holds, 20261025120000 to 20261101113000.',
        hint: 'A startDatetime/endDatetime window inside 20261025120000–20261101113000 lets the local GKG mirror answer while GDELT refuses.',
        beforeDoc: true,
      },
      {
        name: 'DOC’s three-month default window sharing no ingested slot, found only by the query',
        mirror: {
          respond: () => ({
            outcome: 'outside_coverage',
            detail: 'The requested window shares no slot with the GKG mirror.',
            oldestSlot: OLDEST,
            newestSlot: NEWEST,
          }),
        },
        untimed: true,
        outcome: 'outside_coverage',
        detail: 'The requested window shares no slot with the GKG mirror.',
        hint: 'A startDatetime/endDatetime window inside 20261025120000–20261101113000 lets the local GKG mirror answer while GDELT refuses.',
        beforeDoc: false,
      },
      {
        name: 'a status read that fails',
        mirror: { status: new Error('worker gone') },
        outcome: 'store_error',
        detail: 'The local GKG mirror did not report its status.',
        hint: 'The local GKG mirror is unavailable for now.',
        beforeDoc: true,
      },
      {
        name: 'a store error while answering',
        mirror: {
          respond: () => ({
            outcome: 'store_error',
            detail: 'The local GKG mirror did not answer.',
          }),
        },
        outcome: 'store_error',
        detail: 'The local GKG mirror did not answer.',
        hint: 'The local GKG mirror is unavailable for now.',
        beforeDoc: false,
      },
      {
        name: 'a sync that disappeared between the status read and the query',
        mirror: {
          respond: () => ({
            outcome: 'not_ready',
            detail:
              'The local GKG mirror has not completed an init run; the operator runs `mirror:init` to build it.',
          }),
        },
        outcome: 'not_ready',
        detail:
          'The local GKG mirror has not completed an init run; the operator runs `mirror:init` to build it.',
        hint: "The local GKG mirror answers once the server operator's first sync (mirror:init) has completed.",
        beforeDoc: false,
      },
    ];

    describe.each(ROWS)('because of $name', (row) => {
      it("rejects with DOC's code and reason, both attempts, and what lets the mirror answer", async () => {
        const mirror = attachMirror(row.mirror);
        answerDoc(() => refused);
        const search = vi.spyOn(getGdeltDocService(), 'searchArticles');
        const ctx = createMockContext();
        const params = { ...(row.untimed ? UNTIMED : SEARCH), ...row.params };

        const { error, afterMs } = await settle(routeArticleSearch(params, ctx));

        expect(afterMs).toBe(0);
        expect(error).toBeInstanceOf(McpError);
        expect(error?.code).toBe(JsonRpcErrorCode.RateLimited);
        expect(error?.message).toMatch(
          new RegExp(
            ` The local GKG mirror could not answer instead: ${row.detail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`,
          ),
        );
        expect(error?.data).toMatchObject({
          reason: 'gdelt_rate_limited',
          retryable: true,
          attempts: [
            { source: 'doc_api', outcome: 'rate_limited', detail: expect.any(String) },
            { source: 'gkg_mirror', outcome: row.outcome, detail: row.detail },
          ],
          recovery: { hint: `${RATE_LIMIT_HINT} ${row.hint}` },
        });
        expect(getEnrichment(ctx)).toEqual({});
        expect(search).toHaveBeenCalledOnce();
        expect(search.mock.calls[0]?.[0]).toEqual(params);
        expect(search.mock.calls[0]?.[2]).toEqual(
          row.beforeDoc ? undefined : { hasFallback: true },
        );
        expect(mirror.execute).toHaveBeenCalledTimes(row.beforeDoc ? 0 : 1);
      });
    });

    it('keeps a gdelt_unavailable refusal’s code, reason, and hint', async () => {
      attachMirror({ status: { ready: false } });
      answerDoc(() => () => new Response('Unavailable', { status: 503 }));

      const { error } = await settle(routeArticleSearch(SEARCH, createMockContext()));

      expect(error).toMatchObject({
        code: JsonRpcErrorCode.ServiceUnavailable,
        data: {
          reason: 'gdelt_unavailable',
          retryable: true,
          attempts: [
            { source: 'doc_api', outcome: 'unavailable' },
            { source: 'gkg_mirror', outcome: 'not_ready' },
          ],
          recovery: {
            hint: `${UNAVAILABLE_HINT} The local GKG mirror answers once the server operator's first sync (mirror:init) has completed.`,
          },
        },
      });
    });

    it('waits on DOC as without a mirror: a closed gate is waited out, not refused at once', async () => {
      attachMirror({ status: { ready: false } });
      answerDoc(() => refused);
      await closeCooldownGate();

      const { error, afterMs } = await settle(routeArticleSearch(SEARCH, createMockContext()));

      // The gate reopens at 5 s; the request gap after the refusal that closed it holds to 5.3 s.
      expect(afterMs).toBe(PRODUCTION_GAP_MS);
      expect(requestsFor('climate')).toBe(1);
      expect(error?.data).toMatchObject({ reason: 'gdelt_rate_limited' });
    });
  });

  it.each([
    [
      'invalid_query',
      () => new Response('The specified phrase is too short or too long.', { status: 200 }),
      JsonRpcErrorCode.ValidationError,
    ],
    [
      'a serialization failure',
      () => new Response('{"articles": [', { status: 200 }),
      JsonRpcErrorCode.SerializationError,
    ],
  ])('rethrows %s untouched, never consulting the mirror', async (_, response, code) => {
    const mirror = attachMirror();
    answerDoc(() => response);

    const { error } = await settle(routeArticleSearch(SEARCH, createMockContext()));

    expect(error?.code).toBe(code);
    expect(error?.data ?? {}).not.toHaveProperty('attempts');
    expect(error?.message).not.toContain('GKG mirror');
    expect(mirror.execute).not.toHaveBeenCalled();
  });
});

// ─── A window under DOC's minimum ─────────────────────────────────────────────

/**
 * An explicit window under the 30 minutes DOC accepts (#92) is decided before DOC is touched:
 * no request, no pacing wait, no response-cache lookup — the DOC service is never called. The
 * mirror answers it whatever DOC would have done; otherwise it fails `invalid_date_range`.
 */
describe('an explicit window under the 30 minutes DOC accepts', () => {
  const SHORT_SEARCH = { ...UNTIMED, ...SHORT };
  const DOC_STATES = [
    ['answering', ok({ articles: [DOC_ARTICLE] })],
    ['refusing', refused],
  ] as const;

  it.each(DOC_STATES)(
    'with no mirror, fails invalid_date_range at once, sending nothing (DOC %s)',
    async (_, response) => {
      answerDoc(() => response);
      const search = vi.spyOn(getGdeltDocService(), 'searchArticles');
      const ctx = createMockContext();

      const { error, afterMs } = await settle(routeArticleSearch(SHORT_SEARCH, ctx));

      expect(error).toBeInstanceOf(McpError);
      expect(error?.code).toBe(JsonRpcErrorCode.ValidationError);
      expect(error?.message).toBe(SHORT_FAULT);
      expect(error?.data).toEqual({ reason: 'invalid_date_range', recovery: { hint: SHORT_HINT } });
      expect(afterMs).toBe(0);
      expect(upstream).not.toHaveBeenCalled();
      expect(search).not.toHaveBeenCalled();
      expect(getEnrichment(ctx)).toEqual({});
    },
  );

  it.each(DOC_STATES)(
    'answers from a ready mirror without asking DOC (DOC %s)',
    async (_, response) => {
      const mirror = attachMirror();
      answerDoc(() => response);
      const search = vi.spyOn(getGdeltDocService(), 'searchArticles');
      const ctx = createMockContext();

      const { value, afterMs } = await settle(routeArticleSearch(SHORT_SEARCH, ctx));

      expect(value).toEqual({
        result: MIRROR_ARTLIST.result,
        standIn: { standsInFor: 'window_too_short', matched: 1, keywords: 'required' },
        held: SHORT,
      });
      // The mirror answered the whole window, so no coverage is disclosed.
      expect(getEnrichment(ctx)).toEqual({
        source: 'gkg_mirror',
        attempts: [
          { source: 'doc_api', outcome: 'window_too_short', detail: SHORT_FAULT },
          { source: 'gkg_mirror', outcome: 'answered' },
        ],
      });
      expect(mirror.execute).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ kind: 'artlist', window: SHORT }),
        expect.any(AbortSignal),
      );
      expect(afterMs).toBe(0);
      expect(upstream).not.toHaveBeenCalled();
      expect(search).not.toHaveBeenCalled();
    },
  );

  it("returns the mirror's empty answer, not an error, when it matched nothing", async () => {
    attachMirror({ respond: answered(MIRROR_NO_ARTICLES, 0) });
    answerDoc(() => ok({ articles: [DOC_ARTICLE] }));
    const ctx = createMockContext();

    const { value, error } = await settle(routeArticleSearch(SHORT_SEARCH, ctx));

    expect(error).toBeUndefined();
    expect(value).toEqual({
      result: MIRROR_NO_ARTICLES.result,
      standIn: { standsInFor: 'window_too_short', matched: 0, keywords: 'required' },
      held: SHORT,
    });
    expect(getEnrichment(ctx)).toEqual({
      source: 'gkg_mirror',
      attempts: [
        { source: 'doc_api', outcome: 'window_too_short', detail: SHORT_FAULT },
        { source: 'gkg_mirror', outcome: 'empty' },
      ],
    });
    expect(upstream).not.toHaveBeenCalled();
  });

  it('discloses the slots missing inside the window, as any mirror answer does', async () => {
    const coverage = {
      requestedStart: '2026-10-31T12:00:00Z',
      requestedEnd: '2026-10-31T12:29:59Z',
      answeredStart: '2026-10-31T12:00:00Z',
      answeredEnd: '2026-10-31T12:29:59Z',
      missingSlots: 1,
    };
    attachMirror({
      respond: () => ({ outcome: 'answered', answer: MIRROR_ARTLIST, matched: 1, coverage }),
    });
    const ctx = createMockContext();

    await settle(routeArticleSearch(SHORT_SEARCH, ctx));

    expect(getEnrichment(ctx)).toMatchObject({ source: 'gkg_mirror', coverage });
  });

  it("takes no pacing wait and passes DOC's closed gate untouched", async () => {
    const mirror = attachMirror({ status: { ready: false } });
    answerDoc(() => refused);
    await closeCooldownGate();

    const { error, afterMs } = await settle(routeArticleSearch(SHORT_SEARCH, createMockContext()));

    // An open DOC request would wait out the gate: 5.3 s, then a request for "climate".
    expect(afterMs).toBe(0);
    expect(requestsFor('climate')).toBe(0);
    expect(error?.data).toMatchObject({ reason: 'invalid_date_range' });
    expect(mirror.execute).not.toHaveBeenCalled();
  });

  describe('and the mirror cannot answer', () => {
    const OUTSIDE = { startDatetime: '20261001120000', endDatetime: '20261001122959' };
    const OUTSIDE_FAULT =
      'The window 20261001120000–20261001122959 spans 29 minutes 59 seconds, under the 30 minutes the GDELT DOC API accepts for a startDatetime/endDatetime window.';
    const ROWS: Array<{
      name: string;
      mirror: FakeMirrorOptions;
      params?: Partial<Parameters<typeof routeArticleSearch>[0]>;
      fault?: string;
      outcome: string;
      detail: string;
      hint: string;
      executes: number;
    }> = [
      {
        name: 'a query it cannot compile',
        mirror: {},
        params: { query: 'climate near20:"flu virus"' },
        outcome: 'not_compiled',
        detail:
          'It cannot evaluate "near20:\\"flu virus\\"": Proximity and repeat operators need article text, which the GKG mirror does not store.',
        hint: 'Without "near20:\\"flu virus\\"" in the query, the local GKG mirror could answer while GDELT refuses.',
        executes: 0,
      },
      {
        name: 'no completed sync',
        mirror: { status: { ready: false } },
        outcome: 'not_ready',
        detail: 'The local GKG mirror has not completed an init run.',
        hint: "The local GKG mirror answers once the server operator's first sync (mirror:init) has completed.",
        executes: 0,
      },
      {
        name: 'a window before its oldest slot',
        mirror: {},
        params: OUTSIDE,
        fault: OUTSIDE_FAULT,
        outcome: 'outside_coverage',
        detail:
          'The requested window 20261001120000–20261001122959 lies outside the slots the local GKG mirror holds, 20261025120000 to 20261101113000.',
        hint: 'A startDatetime/endDatetime window inside 20261025120000–20261101113000 lets the local GKG mirror answer while GDELT refuses.',
        executes: 0,
      },
      {
        name: 'a window holding no slot it ingested',
        mirror: {
          respond: () => ({
            outcome: 'outside_coverage',
            detail: 'The requested window shares no slot with the GKG mirror.',
            oldestSlot: OLDEST,
            newestSlot: NEWEST,
          }),
        },
        outcome: 'outside_coverage',
        detail: 'The requested window shares no slot with the GKG mirror.',
        hint: 'A startDatetime/endDatetime window inside 20261025120000–20261101113000 lets the local GKG mirror answer while GDELT refuses.',
        executes: 1,
      },
      {
        name: 'a status read that fails',
        mirror: { status: new Error('worker gone') },
        outcome: 'store_error',
        detail: 'The local GKG mirror did not report its status.',
        hint: 'The local GKG mirror is unavailable for now.',
        executes: 0,
      },
      {
        name: 'a store error while answering',
        mirror: {
          respond: () => ({
            outcome: 'store_error',
            detail: 'The local GKG mirror did not answer.',
          }),
        },
        outcome: 'store_error',
        detail: 'The local GKG mirror did not answer.',
        hint: 'The local GKG mirror is unavailable for now.',
        executes: 1,
      },
    ];

    describe.each(ROWS)('because of $name', (row) => {
      it.each(DOC_STATES)(
        'fails invalid_date_range with both attempts and what lets the mirror answer, sending nothing (DOC %s)',
        async (_, response) => {
          const mirror = attachMirror(row.mirror);
          answerDoc(() => response);
          const search = vi.spyOn(getGdeltDocService(), 'searchArticles');
          const ctx = createMockContext();
          const fault = row.fault ?? SHORT_FAULT;

          const { error, afterMs } = await settle(
            routeArticleSearch({ ...SHORT_SEARCH, ...row.params }, ctx),
          );

          expect(error).toBeInstanceOf(McpError);
          expect(error?.code).toBe(JsonRpcErrorCode.ValidationError);
          expect(error?.message).toBe(
            `${fault} The local GKG mirror could not answer instead: ${row.detail}`,
          );
          expect(error?.data).toEqual({
            reason: 'invalid_date_range',
            attempts: [
              { source: 'doc_api', outcome: 'window_too_short', detail: fault },
              { source: 'gkg_mirror', outcome: row.outcome, detail: row.detail },
            ],
            recovery: { hint: `${SHORT_HINT} ${row.hint}` },
          });
          expect(afterMs).toBe(0);
          expect(upstream).not.toHaveBeenCalled();
          expect(search).not.toHaveBeenCalled();
          expect(mirror.execute).toHaveBeenCalledTimes(row.executes);
          expect(getEnrichment(ctx)).toEqual({});
        },
      );
    });
  });

  it('gives the mirror the whole answer deadline: an answer at 54.999 s is returned', async () => {
    attachMirror({ delayMs: 54_999 });

    const { value, afterMs } = await settle(routeArticleSearch(SHORT_SEARCH, createMockContext()));

    expect(afterMs).toBe(54_999);
    expect(value?.standIn).toMatchObject({ standsInFor: 'window_too_short', matched: 1 });
  });

  it('stops waiting at 55 s and fails invalid_date_range with a store_error attempt', async () => {
    const mirror = attachMirror({ delayMs: 55_001 });

    const { error, afterMs } = await settle(routeArticleSearch(SHORT_SEARCH, createMockContext()));

    expect(afterMs).toBe(55_000);
    expect(mirror.signals[0]?.aborted).toBe(true);
    expect(error?.data).toEqual({
      reason: 'invalid_date_range',
      attempts: [
        { source: 'doc_api', outcome: 'window_too_short', detail: SHORT_FAULT },
        {
          source: 'gkg_mirror',
          outcome: 'store_error',
          detail: "The local GKG mirror did not answer within 55s of the call's start.",
        },
      ],
      recovery: { hint: `${SHORT_HINT} The local GKG mirror is unavailable for now.` },
    });
    expect(upstream).not.toHaveBeenCalled();
  });

  it("rejects with the caller's abort reason untouched while the mirror answers", async () => {
    attachMirror({ delayMs: 20_000 });
    const controller = new AbortController();
    const ctx = createMockContext({ signal: controller.signal });

    const watched = timed(routeArticleSearch(SHORT_SEARCH, ctx));
    await vi.advanceTimersByTimeAsync(5_000);
    controller.abort();
    await vi.advanceTimersByTimeAsync(0);
    const { error, afterMs } = await watched.result();

    expect(error).toBe(controller.signal.reason);
    expect(afterMs).toBe(5_000);
    expect(upstream).not.toHaveBeenCalled();
    expect(getEnrichment(ctx)).toEqual({});
  });

  it("rejects with the caller's abort reason untouched while the mirror status is read", async () => {
    const status = Promise.withResolvers<MirrorCoverageStatus>();
    const mirror = attachMirror({ status: () => status.promise });
    const controller = new AbortController();

    const pending = settle(
      routeArticleSearch(SHORT_SEARCH, createMockContext({ signal: controller.signal })),
    );
    controller.abort();
    status.resolve(READY);
    const { error } = await pending;

    expect(error).toBe(controller.signal.reason);
    expect(upstream).not.toHaveBeenCalled();
    expect(mirror.execute).not.toHaveBeenCalled();
  });

  describe.each([
    ['exactly 30 minutes on a quarter hour', '20261031120000', '20261031123000'],
    ['exactly 30 minutes off a quarter hour', '20261031120500', '20261031123500'],
    ['60 minutes', '20261031120000', '20261031130000'],
  ])('a window of %s', (_, startDatetime, endDatetime) => {
    const params = { ...UNTIMED, startDatetime, endDatetime };

    it('goes to DOC as before with no mirror: one request, nothing added', async () => {
      answerDoc(() => ok({ articles: [DOC_ARTICLE] }));
      const ctx = createMockContext();

      const { value } = await settle(routeArticleSearch(params, ctx));

      expect(value).toEqual({ result: { articles: [DOC_ARTICLE], totalReturned: 1 } });
      expect(requestsFor('climate')).toBe(1);
      expect(getEnrichment(ctx)).toEqual({});
    });

    it('goes to DOC first with a mirror attached, answering doc_api', async () => {
      const mirror = attachMirror();
      answerDoc(() => ok({ articles: [DOC_ARTICLE] }));
      const ctx = createMockContext();

      const { value } = await settle(routeArticleSearch(params, ctx));

      expect(value).toEqual({
        result: { articles: [DOC_ARTICLE], totalReturned: 1 },
        held: { startDatetime, endDatetime },
      });
      expect(requestsFor('climate')).toBe(1);
      expect(getEnrichment(ctx)).toEqual({ source: 'doc_api' });
      expect(mirror.execute).not.toHaveBeenCalled();
    });
  });
});

// ─── Bounds ───────────────────────────────────────────────────────────────────

/** What a capped article search reads to continue through the mirror's slots (#100). */
describe('the part of the requested window the mirror holds', () => {
  const run = async (window: { startDatetime: string; endDatetime: string }, query = 'climate') => {
    answerDoc(() => ok({ articles: [DOC_ARTICLE] }));
    const { value } = await settle(
      routeArticleSearch({ ...UNTIMED, query, ...window }, createMockContext()),
    );
    expect(value?.result.articles).toEqual([DOC_ARTICLE]);
    return value?.held;
  };

  it.each([
    ['inside its slots', '20261031120000', '20261031124500', '20261031120000', '20261031124500'],
    ['reaching past its newest slot', '20261101111000', '20261101114500', '20261101111000', NEWEST],
    [
      'reaching before its oldest slot',
      '20261025114500',
      '20261025122000',
      OLDEST,
      '20261025122000',
    ],
    ['reaching past both', '20261001000000', '20261130000000', OLDEST, NEWEST],
  ])('a window %s', async (_, startDatetime, endDatetime, heldStart, heldEnd) => {
    attachMirror();
    expect(await run({ startDatetime, endDatetime })).toEqual({
      startDatetime: heldStart,
      endDatetime: heldEnd,
    });
  });

  it.each([
    ['cannot evaluate the query', { query: 'near20:"a b"' }],
    [
      'does not hold the window',
      { startDatetime: '20261101114500', endDatetime: '20261101122000' },
    ],
  ])('is absent where the mirror %s', async (_, params) => {
    attachMirror();
    const { query, ...window } = {
      query: 'climate',
      startDatetime: '20261031120000',
      endDatetime: '20261031124500',
      ...params,
    };
    expect(await run(window, query)).toBeUndefined();
  });

  it('is absent with no mirror', async () => {
    expect(
      await run({ startDatetime: '20261031120000', endDatetime: '20261031124500' }),
    ).toBeUndefined();
  });
});

describe('under the 60 s client timeout', () => {
  it('gives the mirror until 55 s after the start: an answer at 54.999 s is returned', async () => {
    attachMirror({ delayMs: 9_999 });
    answerDoc(() => 'hang');
    const ctx = createMockContext();

    const { value, afterMs } = await settle(routeArticleSearch(SEARCH, ctx));

    expect(afterMs).toBe(54_999);
    expect(value?.standIn).toEqual({
      standsInFor: 'unavailable',
      matched: 1,
      keywords: 'required',
    });
  });

  it('stops waiting on the mirror at 55 s and rejects with both attempts', async () => {
    const mirror = attachMirror({ delayMs: 10_001 });
    answerDoc(() => 'hang');

    const { error, afterMs } = await settle(routeArticleSearch(SEARCH, createMockContext()));

    expect(afterMs).toBe(55_000);
    expect(mirror.signals[0]?.aborted).toBe(true);
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.ServiceUnavailable,
      data: {
        reason: 'gdelt_unavailable',
        attempts: [
          { source: 'doc_api', outcome: 'unavailable' },
          {
            source: 'gkg_mirror',
            outcome: 'store_error',
            detail: "The local GKG mirror did not answer within 55s of the call's start.",
          },
        ],
        recovery: { hint: `${UNAVAILABLE_HINT} The local GKG mirror is unavailable for now.` },
      },
    });
  });

  it('bounds a mirror that never answers after a fast refusal at 55 s', async () => {
    attachMirror({ delayMs: Number.POSITIVE_INFINITY });
    answerDoc(() => refused);

    const { error, afterMs } = await settle(routeArticleSearch(SEARCH, createMockContext()));

    expect(afterMs).toBe(55_000);
    expect(error?.data).toMatchObject({
      reason: 'gdelt_rate_limited',
      attempts: [{ outcome: 'rate_limited' }, { outcome: 'store_error' }],
    });
  });

  it('bounds the mirror after an empty DOC answer, keeping DOC’s empty answer at 55 s', async () => {
    attachMirror({ delayMs: Number.POSITIVE_INFINITY });
    answerDoc(() => ok({}));
    const ctx = createMockContext();

    const { value, afterMs } = await settle(routeArticleSearch(SEARCH, ctx));

    expect(afterMs).toBe(55_000);
    expect(value).toEqual({ result: { articles: [], totalReturned: 0 } });
    expect(getEnrichment(ctx)).toMatchObject({
      source: 'doc_api',
      attempts: [{ outcome: 'empty' }, { outcome: 'store_error' }],
    });
  });
});

// ─── Cancellation ─────────────────────────────────────────────────────────────

describe("the caller's cancellation", () => {
  it('while the mirror status is read: rejects with the abort reason, asking neither source', async () => {
    const status = Promise.withResolvers<MirrorCoverageStatus>();
    const mirror = attachMirror({ status: () => status.promise });
    answerDoc(() => ok({ articles: [DOC_ARTICLE] }));
    const controller = new AbortController();

    const pending = settle(
      routeArticleSearch(SEARCH, createMockContext({ signal: controller.signal })),
    );
    controller.abort();
    status.resolve(READY);
    const { error } = await pending;

    expect(error).toBe(controller.signal.reason);
    expect(upstream).not.toHaveBeenCalled();
    expect(mirror.execute).not.toHaveBeenCalled();
  });

  it('while the mirror status is read: rejects at once, without waiting for a status that never comes', async () => {
    const mirror = attachMirror({ status: () => new Promise<MirrorCoverageStatus>(() => {}) });
    answerDoc(() => ok({ articles: [DOC_ARTICLE] }));
    const controller = new AbortController();
    const ctx = createMockContext({ signal: controller.signal });

    let outcome: unknown = 'pending';
    routeArticleSearch(SEARCH, ctx).then(
      () => {
        outcome = 'answered';
      },
      (error: unknown) => {
        outcome = error;
      },
    );
    await vi.advanceTimersByTimeAsync(3_000);
    expect(outcome).toBe('pending');
    controller.abort();
    await vi.advanceTimersByTimeAsync(0);

    expect(mirror.status).toHaveBeenCalledExactlyOnceWith(ctx.signal);
    expect(outcome).toBe(controller.signal.reason);
    expect(upstream).not.toHaveBeenCalled();
    expect(mirror.execute).not.toHaveBeenCalled();
  });

  it('while DOC is asked: rejects as cancelled, never consulting the mirror', async () => {
    const mirror = attachMirror();
    answerDoc(() => 'hang');
    const controller = new AbortController();

    const watched = timed(
      routeArticleSearch(SEARCH, createMockContext({ signal: controller.signal })),
    );
    await vi.advanceTimersByTimeAsync(10_000);
    controller.abort();
    await vi.advanceTimersByTimeAsync(0);
    const { error, afterMs } = await watched.result();

    expect(afterMs).toBe(10_000);
    expect(error?.code).toBe(JsonRpcErrorCode.RequestCancelled);
    expect(error?.data ?? {}).not.toHaveProperty('attempts');
    expect(mirror.execute).not.toHaveBeenCalled();
  });

  it.each([
    ['refused', refused],
    ['answered empty', ok({})],
  ])(
    'while the mirror answers after DOC %s: rejects with the abort reason untouched',
    async (_, response) => {
      const mirror = attachMirror({ delayMs: 20_000 });
      answerDoc(() => response);
      const controller = new AbortController();
      const ctx = createMockContext({ signal: controller.signal });

      const watched = timed(routeArticleSearch(SEARCH, ctx));
      await vi.advanceTimersByTimeAsync(5_000);
      expect(mirror.execute).toHaveBeenCalledOnce();
      controller.abort();
      await vi.advanceTimersByTimeAsync(0);
      const { error, afterMs } = await watched.result();

      expect(error).toBe(controller.signal.reason);
      expect(afterMs).toBe(5_000);
      expect(getEnrichment(ctx)).toEqual({});
    },
  );
});

// ─── Per DOC call ─────────────────────────────────────────────────────────────

describe('each DOC call', () => {
  const WINDOW_24H = { startDatetime: '20261031120000', endDatetime: '20261101120000' };
  const PLAN = expect.objectContaining({ kinds: ['theme'], filterOnly: true });

  const CALLS = [
    {
      name: 'routeTimeline',
      run: (ctx: ReturnType<typeof createMockContext>) =>
        routeTimeline(
          { query: 'theme:TAX_FNCACT', mode: 'timelinevolraw', timespan: '24h', smoothing: 3 },
          ctx,
        ),
      short: (ctx: ReturnType<typeof createMockContext>) =>
        routeTimeline(
          { query: 'theme:TAX_FNCACT', mode: 'timelinevolraw', ...SHORT, smoothing: 3 },
          ctx,
        ),
      empty: { timeline: [{ series: 'Volume Intensity', data: [] }] },
      request: { kind: 'timeline', mode: 'timelinevolraw', smoothing: 3 },
      answer: {
        kind: 'timeline',
        reportedResolution: '15min',
        result: [
          {
            label: 'Volume Intensity',
            data: [{ date: '2026-11-01T11:00:00Z', value: 34, norm: 2_526 }],
          },
        ],
      },
    },
    {
      name: 'routeToneDistribution',
      run: (ctx: ReturnType<typeof createMockContext>) =>
        routeToneDistribution({ query: 'theme:TAX_FNCACT', timespan: '24h' }, ctx),
      short: (ctx: ReturnType<typeof createMockContext>) =>
        routeToneDistribution({ query: 'theme:TAX_FNCACT', ...SHORT }, ctx),
      empty: { tonechart: [] },
      request: { kind: 'tonechart' },
      answer: { kind: 'tonechart', result: [{ bin: 0, count: 400, articles: [] }] },
    },
    {
      name: 'routeBreakdown',
      run: (ctx: ReturnType<typeof createMockContext>) =>
        routeBreakdown(
          { query: 'theme:TAX_FNCACT', mode: 'timelinesourcecountry', timespan: '24h' },
          ctx,
        ),
      short: (ctx: ReturnType<typeof createMockContext>) =>
        routeBreakdown({ query: 'theme:TAX_FNCACT', mode: 'timelinesourcecountry', ...SHORT }, ctx),
      empty: {},
      request: { kind: 'breakdown', mode: 'timelinesourcecountry' },
      answer: {
        kind: 'breakdown',
        reportedResolution: '15min',
        result: [
          {
            label: 'Germany Volume Intensity',
            data: [{ date: '2026-11-01T11:00:00Z', value: 83.33 }],
          },
        ],
        excludedWithoutCountry: 12,
      },
    },
    {
      name: 'routeArticleSearch',
      run: (ctx: ReturnType<typeof createMockContext>) =>
        routeArticleSearch(
          { ...SEARCH, query: 'theme:TAX_FNCACT', sort: 'dateDesc', maxRecords: 250 },
          ctx,
        ),
      short: (ctx: ReturnType<typeof createMockContext>) =>
        routeArticleSearch(
          { ...UNTIMED, ...SHORT, query: 'theme:TAX_FNCACT', sort: 'dateDesc', maxRecords: 250 },
          ctx,
        ),
      empty: { articles: [] },
      request: { kind: 'artlist', maxRecords: 250, sort: 'dateDesc' },
      answer: MIRROR_ARTLIST,
    },
  ] as const;

  describe.each(CALLS)('$name', (call) => {
    it('answers the covered filter locally without consulting DOC', async () => {
      const mirror = attachMirror({ respond: answered(call.answer as MirrorResult, 3) });
      const ctx = createMockContext();
      const { value } = await settle<DocRouted<unknown>>(call.run(ctx));
      expect(upstream).not.toHaveBeenCalled();
      expect(mirror.execute).toHaveBeenCalledExactlyOnceWith(
        { ...call.request, plan: PLAN, window: WINDOW_24H },
        expect.any(AbortSignal),
      );
      expect(value?.standIn).toMatchObject({ standsInFor: 'preferred', matched: 3 });
      expect(getEnrichment(ctx)).toEqual({ source: 'gkg_mirror', coverage: SEARCH_COVERAGE });
    });

    it('builds its mirror request and returns the mirror’s answer when DOC refuses', async () => {
      const mirror = attachMirror({
        status: { ...READY, missingSlots: ['20261101000000'] },
        respond: answered(call.answer as MirrorResult, 3),
      });
      answerDoc(() => refused);
      const ctx = createMockContext();

      const { value } = await settle<DocRouted<unknown>>(call.run(ctx));

      expect(mirror.execute).toHaveBeenCalledExactlyOnceWith(
        { ...call.request, plan: PLAN, window: WINDOW_24H },
        expect.any(AbortSignal),
      );
      const { kind: _, ...mapped } = call.answer as MirrorResult & {
        excludedWithoutCountry?: number;
      };
      expect(value).toEqual({
        result:
          'reportedResolution' in call.answer
            ? { series: mapped.result, reportedResolution: call.answer.reportedResolution }
            : mapped.result,
        standIn: {
          standsInFor: 'rate_limited',
          matched: 3,
          keywords: 'none',
          ...(call.request.kind === 'tonechart' && { references: 'newest_first' }),
          ...('excludedWithoutCountry' in mapped && {
            excludedWithoutCountry: mapped.excludedWithoutCountry,
          }),
        },
        held: SEARCH_HELD,
      });
      expect(getEnrichment(ctx)).toMatchObject({ source: 'gkg_mirror' });
    });

    it('treats its own empty DOC shape as empty and consults the mirror', async () => {
      const mirror = attachMirror({
        status: { ...READY, missingSlots: ['20261101000000'] },
        respond: answered(call.answer as MirrorResult, 3),
      });
      answerDoc(() => ok(call.empty));
      const ctx = createMockContext();

      const { value } = await settle<DocRouted<unknown>>(call.run(ctx));

      expect(mirror.execute).toHaveBeenCalledOnce();
      expect(value?.standIn).toMatchObject({ standsInFor: 'empty', matched: 3 });
    });

    it('answers a window under 30 minutes from the mirror, never asking DOC', async () => {
      const mirror = attachMirror({ respond: answered(call.answer as MirrorResult, 3) });
      answerDoc(() => ok(call.empty));
      const ctx = createMockContext();

      const { value } = await settle<DocRouted<unknown>>(call.short(ctx));

      expect(upstream).not.toHaveBeenCalled();
      expect(mirror.execute).toHaveBeenCalledExactlyOnceWith(
        { ...call.request, plan: PLAN, window: SHORT },
        expect.any(AbortSignal),
      );
      expect(value?.standIn).toMatchObject({ standsInFor: 'window_too_short', matched: 3 });
      expect(getEnrichment(ctx)).toMatchObject({
        source: 'gkg_mirror',
        attempts: [
          { source: 'doc_api', outcome: 'window_too_short', detail: SHORT_FAULT },
          { source: 'gkg_mirror', outcome: 'answered' },
        ],
      });
    });

    it('fails a window under 30 minutes invalid_date_range with no mirror, never asking DOC', async () => {
      answerDoc(() => ok(call.empty));

      const { error } = await settle<DocRouted<unknown>>(call.short(createMockContext()));

      expect(error?.code).toBe(JsonRpcErrorCode.ValidationError);
      expect(error?.data).toEqual({ reason: 'invalid_date_range', recovery: { hint: SHORT_HINT } });
      expect(upstream).not.toHaveBeenCalled();
    });
  });

  it('asks the mirror for DOC’s three-month default when a call sets no window', async () => {
    const mirror = attachMirror();
    answerDoc(() => refused);

    await settle(routeArticleSearch(UNTIMED, createMockContext()));

    expect(mirror.execute.mock.calls[0]?.[0].window).toEqual({
      startDatetime: '20260801120000',
      endDatetime: '20261101120000',
    });
  });

  it('asks the mirror for an explicit window verbatim', async () => {
    const mirror = attachMirror();
    answerDoc(() => refused);
    const window = { startDatetime: '20261030000000', endDatetime: '20261031000000' };

    await settle(routeArticleSearch({ ...SEARCH, timespan: '1h', ...window }, createMockContext()));

    expect(mirror.execute.mock.calls[0]?.[0].window).toEqual(window);
  });

  /** Artlist searches three months, whatever timespan it is sent; DOC still gets the caller's value. */
  it('asks the mirror for three months on an article search with a longer timespan', async () => {
    const mirror = attachMirror();
    answerDoc(() => refused);

    await settle(routeArticleSearch({ ...SEARCH, timespan: '1y' }, createMockContext()));

    expect(mirror.execute.mock.calls[0]?.[0].window).toEqual({
      startDatetime: '20260801120000',
      endDatetime: '20261101120000',
    });
    expect(new URL(String(upstream.mock.calls[0]?.[0])).searchParams.get('timespan')).toBe('1y');
  });

  it('asks the mirror for the whole longer timespan on a timeline call', async () => {
    const mirror = attachMirror({
      respond: answered({ kind: 'timeline', reportedResolution: 'day', result: [] }, 0),
    });
    answerDoc(() => refused);

    await settle(
      routeTimeline({ query: 'climate', mode: 'timelinevol', timespan: '1y' }, createMockContext()),
    );

    expect(mirror.execute.mock.calls[0]?.[0].window).toEqual({
      startDatetime: '20251101120000',
      endDatetime: '20261101120000',
    });
  });

  /** A window reaching back past what a Date holds has no window to ask the mirror for. */
  it("keeps DOC's refusal for a timespan whose start no Date holds", async () => {
    const mirror = attachMirror();
    answerDoc(() => refused);

    const { error } = await settle(
      routeTimeline(
        { query: 'climate', mode: 'timelinevol', timespan: '99999999999d' },
        createMockContext(),
      ),
    );

    expect(error).toBeInstanceOf(McpError);
    expect(error?.data).toMatchObject({
      reason: 'gdelt_rate_limited',
      attempts: [
        { source: 'doc_api', outcome: 'rate_limited' },
        {
          source: 'gkg_mirror',
          outcome: 'not_compiled',
          detail: 'It cannot resolve timespan "99999999999d" to a window.',
        },
      ],
    });
    expect(new URL(String(upstream.mock.calls[0]?.[0])).searchParams.get('timespan')).toBe(
      '99999999999d',
    );
    expect(mirror.execute).not.toHaveBeenCalled();
  });
});
