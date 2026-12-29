/**
 * @fileoverview Tests for DOC mode emulation over the GKG mirror store: coverage from the slot
 * ledger, bucket width, volume/raw/info/tone timelines, the tone histogram, language and country
 * breakdowns, artlist sorts, and each predicate's SQL — against a real store built from the
 * production spec. Also: windows narrower than the store when rowids do not follow slot order,
 * ties at the artlist boundary, column predicates beside FTS membership in every mode, the
 * access path every statement takes to `gkg_articles`, and the index an older store gains.
 * @module tests/services/gkg-mirror-queries.test
 */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type SqliteHandle, type SqlValue, sqliteMirrorStore } from '@cyanheads/mcp-ts-core/mirror';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
} from 'vitest';
import { compileDocQuery } from '@/services/gkg-mirror/doc-query-compiler.js';
import {
  executeMirrorRequest,
  readMirrorCoverage,
} from '@/services/gkg-mirror/gkg-mirror-queries.js';
import {
  buildGkgMirrorStoreSpec,
  type GkgArticleRow,
} from '@/services/gkg-mirror/gkg-mirror-schema.js';
import type {
  MirrorQueryPlan,
  MirrorRequest,
  MirrorResponse,
  MirrorResult,
} from '@/services/gkg-mirror/types.js';
import {
  type GkgMirrorFixture,
  gkgRow,
  gkgSlotsBetween,
  openGkgMirrorFixture,
  seedGkgBothFeeds,
  seedGkgRows,
  seedGkgSlots,
} from '../helpers/gkg-mirror-fixture.js';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function plan(query: string): MirrorQueryPlan {
  const result = compileDocQuery(query);
  if (!result.ok) throw new Error(`${query}: ${result.detail}`);
  return result.plan;
}

type Answered = Extract<MirrorResponse, { outcome: 'answered' }>;

/** A request without its plan and window, one member per request kind. */
type RequestKind<R = MirrorRequest> = R extends MirrorRequest ? Omit<R, 'plan' | 'window'> : never;

function answered(fixture: GkgMirrorFixture, request: MirrorRequest): Answered {
  const response = executeMirrorRequest(fixture.handle, request);
  if (response.outcome !== 'answered')
    throw new Error(`expected an answer: ${JSON.stringify(response)}`);
  return response;
}

function resultOf<K extends MirrorResult['kind']>(
  response: Answered,
  kind: K,
): Extract<MirrorResult, { kind: K }> {
  if (response.answer.kind !== kind)
    throw new Error(`expected ${kind}, got ${response.answer.kind}`);
  return response.answer as Extract<MirrorResult, { kind: K }>;
}

const DAY = '20261101';
const at = (hhmm: string) => `${DAY}${hhmm}00`;

// ─── Coverage ─────────────────────────────────────────────────────────────────

describe('readMirrorCoverage', () => {
  let fixture: GkgMirrorFixture;
  beforeEach(async () => {
    fixture = await openGkgMirrorFixture();
  });
  afterEach(async () => {
    await fixture.cleanup();
  });

  it('reports no slots for an empty store', () => {
    expect(readMirrorCoverage(fixture.handle)).toEqual({});
  });

  it('does not count a pending head or tail as a hole inside coverage', () => {
    seedGkgBothFeeds(fixture.handle, [at('1100'), at('1115')]);
    seedGkgSlots(fixture.handle, [
      { feed: 'english', slot: at('1045') },
      { feed: 'translation', slot: at('1130') },
    ]);
    expect(readMirrorCoverage(fixture.handle)).toEqual({
      oldestSlot: at('1100'),
      newestSlot: at('1115'),
    });
  });

  it('bounds coverage by the slots ingested in both feeds', async () => {
    seedGkgSlots(fixture.handle, [
      { feed: 'english', slot: at('1045') },
      { feed: 'english', slot: at('1100') },
      { feed: 'translation', slot: at('1100') },
      { feed: 'english', slot: at('1115') },
      { feed: 'translation', slot: at('1115'), status: 'gap' },
      { feed: 'english', slot: at('1130') },
      { feed: 'translation', slot: at('1130') },
      { feed: 'english', slot: at('1145') },
    ]);
    await seedGkgRows(fixture.store, [
      gkgRow({ url: 'u/1', date: at('1100'), domain: 'a.com' }),
      gkgRow({ url: 'u/2', date: at('1145'), domain: 'a.com' }),
    ]);
    expect(readMirrorCoverage(fixture.handle)).toEqual({
      oldestSlot: at('1100'),
      newestSlot: at('1130'),
      missingSlots: [at('1115')],
    });
  });

  it('identifies unrecorded slots as well as incomplete feeds across midnight', () => {
    seedGkgBothFeeds(fixture.handle, ['20261031233000', at('0015')]);
    seedGkgSlots(fixture.handle, [{ feed: 'translation', slot: at('0000') }]);
    expect(readMirrorCoverage(fixture.handle).missingSlots).toEqual(['20261031234500', at('0000')]);
  });
});

describe('executeMirrorRequest — coverage', () => {
  let fixture: GkgMirrorFixture;
  const volRaw = (start: string, end: string): MirrorRequest => ({
    kind: 'timeline',
    mode: 'timelinevolraw',
    plan: plan('theme:TAX_FNCACT'),
    window: { startDatetime: start, endDatetime: end },
  });

  beforeEach(async () => {
    fixture = await openGkgMirrorFixture();
  });
  afterEach(async () => {
    await fixture.cleanup();
  });

  it('refuses every window while no slot is ingested in both feeds', () => {
    seedGkgSlots(fixture.handle, [{ feed: 'english', slot: at('1100') }]);
    expect(executeMirrorRequest(fixture.handle, volRaw(at('1000'), at('1200')))).toEqual({
      outcome: 'outside_coverage',
      detail: 'The GKG mirror holds no slot ingested in both feeds.',
    });
  });

  it.each([
    ['before the oldest slot', '20261101090000', '20261101105959'],
    ['after the newest slot', '20261101114600', '20261101130000'],
    ['holding only a one-feed gap slot', '20261101111000', '20261101112000'],
    ['between two slots', '20261101110100', '20261101111400'],
  ])('refuses a window %s', (_label, start, end) => {
    seedGkgBothFeeds(fixture.handle, [at('1100'), at('1130'), at('1145')]);
    seedGkgSlots(fixture.handle, [
      { feed: 'english', slot: at('1115') },
      { feed: 'translation', slot: at('1115'), status: 'gap' },
    ]);
    expect(executeMirrorRequest(fixture.handle, volRaw(start, end))).toEqual({
      outcome: 'outside_coverage',
      detail:
        'The requested window shares no slot with the GKG mirror, which covers 2026-11-01T11:00:00Z to 2026-11-01T11:45:00Z.',
      oldestSlot: at('1100'),
      newestSlot: at('1145'),
    });
  });

  it('clips the requested window to coverage and counts slots missing from either feed', () => {
    seedGkgBothFeeds(fixture.handle, [at('1000'), at('1015'), at('1100'), at('1115')]);
    seedGkgSlots(fixture.handle, [
      { feed: 'english', slot: at('1030') },
      { feed: 'translation', slot: at('1030'), status: 'gap' },
      { feed: 'english', slot: at('1045'), status: 'gap' },
      { feed: 'translation', slot: at('1045'), status: 'gap' },
      { feed: 'english', slot: at('1130') },
    ]);
    const response = answered(fixture, volRaw('20261101090000', '20261101120000'));
    expect(response.coverage).toEqual({
      requestedStart: '2026-11-01T09:00:00Z',
      requestedEnd: '2026-11-01T12:00:00Z',
      answeredStart: '2026-11-01T10:00:00Z',
      answeredEnd: '2026-11-01T11:15:00Z',
      missingSlots: 2,
    });
  });

  it('keeps an unclipped window as requested, with no missing slots', () => {
    seedGkgBothFeeds(fixture.handle, gkgSlotsBetween(at('1000'), at('1200')));
    expect(answered(fixture, volRaw('20261101100700', '20261101114459')).coverage).toEqual({
      requestedStart: '2026-11-01T10:07:00Z',
      requestedEnd: '2026-11-01T11:44:59Z',
      answeredStart: '2026-11-01T10:07:00Z',
      answeredEnd: '2026-11-01T11:44:59Z',
      missingSlots: 0,
    });
  });
});

describe('executeMirrorRequest — window edges between slots', () => {
  it('answers a window in full when no slot separates its edges from coverage', async () => {
    const fixture = await openGkgMirrorFixture();
    onTestFinished(() => fixture.cleanup());
    seedGkgBothFeeds(fixture.handle, gkgSlotsBetween(at('0000'), at('2345')));
    const window = { startDatetime: '20261031234501', endDatetime: '20261101235959' };
    const request: MirrorRequest = {
      kind: 'timeline',
      mode: 'timelinevolraw',
      plan: plan('theme:TAX_FNCACT'),
      window,
    };
    expect(answered(fixture, request).coverage).toEqual({
      requestedStart: '2026-10-31T23:45:01Z',
      requestedEnd: '2026-11-01T23:59:59Z',
      answeredStart: '2026-10-31T23:45:01Z',
      answeredEnd: '2026-11-01T23:59:59Z',
      missingSlots: 0,
    });
    const late = { ...window, endDatetime: '20261102000000' };
    expect(answered(fixture, { ...request, window: late }).coverage).toMatchObject({
      answeredEnd: '2026-11-01T23:45:00Z',
    });
  });
});

describe('executeMirrorRequest — gaps inside coverage', () => {
  let fixture: GkgMirrorFixture;
  const window = { startDatetime: at('1100'), endDatetime: at('1145') };
  const query = plan('theme:TAX_FNCACT');
  beforeAll(async () => {
    fixture = await openGkgMirrorFixture();
    seedGkgBothFeeds(fixture.handle, [at('1100'), at('1130'), at('1145')]);
    seedGkgSlots(fixture.handle, [
      { feed: 'translation', slot: at('1115') },
      { feed: 'english', slot: at('1115'), status: 'gap' },
    ]);
    const row = (url: string, date: string, tone: number, themes = 'TAX_FNCACT') =>
      gkgRow({ url, date, domain: 'a.com', language: 'spa', source_country: 'SP', tone, themes });
    await seedGkgRows(fixture.store, [
      row('u/first', at('1100'), 2),
      row('u/partial', at('1115'), 99),
      row('u/other', at('1130'), 0, ''),
      row('u/last', at('1145'), 4),
    ]);
  });
  afterAll(async () => {
    await fixture.cleanup();
  });

  it('omits incomplete steps but keeps a fully observed zero and elapsed smoothing widths', () => {
    const request = { kind: 'timeline', mode: 'timelinevolraw', plan: query, window } as const;
    const raw = answered(fixture, request);
    expect(raw.coverage.missingSlots).toBe(1);
    expect(resultOf(raw, 'timeline').result[0]?.data).toEqual([
      { date: '2026-11-01T11:00:00Z', value: 1, norm: 1 },
      { date: '2026-11-01T11:30:00Z', value: 0, norm: 1 },
      { date: '2026-11-01T11:45:00Z', value: 1, norm: 1 },
    ]);
    const smoothed = answered(fixture, { ...request, smoothing: 2 });
    expect(resultOf(smoothed, 'timeline').result[0]?.data).toEqual([
      { date: '2026-11-01T11:30:00Z', value: 0, norm: 1 },
      { date: '2026-11-01T11:45:00Z', value: 0.5, norm: 1 },
    ]);
  });

  it('excludes the partial feed from articles, totals, tone bins and references', () => {
    const list = answered(fixture, {
      kind: 'artlist',
      sort: 'dateDesc',
      maxRecords: 10,
      plan: query,
      window,
    });
    expect(list.matched).toBe(2);
    expect(resultOf(list, 'artlist').result.articles.map((a) => a.url)).toEqual([
      'u/last',
      'u/first',
    ]);
    const chart = answered(fixture, { kind: 'tonechart', plan: query, window });
    expect(resultOf(chart, 'tonechart').result.map((bin) => bin.bin)).toEqual([2, 4]);
    const info = answered(fixture, {
      kind: 'timeline',
      mode: 'timelinevolinfo',
      plan: query,
      window,
    });
    expect(
      resultOf(info, 'timeline').result[0]?.data.flatMap(
        (p) => p.articles?.map((a) => a.url) ?? [],
      ),
    ).toEqual(['u/first', 'u/last']);
  });

  it('uses only common slots in hourly counts, tone means and breakdown denominators', () => {
    const base = { plan: query, window: { ...window, startDatetime: '20261029000000' } };
    const raw = answered(fixture, { ...base, kind: 'timeline', mode: 'timelinevolraw' });
    expect(resultOf(raw, 'timeline').result[0]?.data).toEqual([
      { date: '2026-11-01T11:00:00Z', value: 2, norm: 3 },
    ]);
    const tone = answered(fixture, { ...base, kind: 'timeline', mode: 'timelinetone' });
    expect(resultOf(tone, 'timeline').result[0]?.data[0]?.value).toBe(3);
    for (const mode of ['timelinelang', 'timelinesourcecountry'] as const) {
      const response = answered(fixture, { ...base, kind: 'breakdown', mode });
      expect(resultOf(response, 'breakdown').result[0]?.data).toEqual([
        { date: '2026-11-01T11:00:00Z', value: 66.6667 },
      ]);
      const fine = answered(fixture, { plan: query, window, kind: 'breakdown', mode });
      expect(resultOf(fine, 'breakdown').result[0]?.data.map((p) => p.value)).toEqual([
        100, 0, 100,
      ]);
    }
  });
});

// ─── Timelines ────────────────────────────────────────────────────────────────

describe('executeMirrorRequest — timelines', () => {
  let fixture: GkgMirrorFixture;
  const window = { startDatetime: at('1100'), endDatetime: '20261101121459' };
  const themed = (url: string, date: string, extra: Partial<GkgArticleRow> = {}) =>
    gkgRow({ url, date, domain: 'a.com', themes: 'TAX_FNCACT', ...extra });
  const plain = (url: string, date: string, extra: Partial<GkgArticleRow> = {}) =>
    gkgRow({ url, date, domain: 'a.com', ...extra });

  beforeAll(async () => {
    fixture = await openGkgMirrorFixture();
    // Both feeds through 11:45; 12:00 is English-only, past the newest both-feed slot.
    seedGkgBothFeeds(fixture.handle, [at('1100'), at('1115'), at('1130'), at('1145')]);
    seedGkgSlots(fixture.handle, [{ feed: 'english', slot: at('1200') }]);
    await seedGkgRows(fixture.store, [
      // 11:00 — 3 of 4 match, across both feeds' languages.
      themed('u/1100a', at('1100'), { tone: -2 }),
      themed('u/1100b', at('1100'), { tone: 4, language: 'deu' }),
      themed('u/1100c', at('1100'), { tone: null, language: 'spa' }),
      plain('u/1100d', at('1100'), { tone: 9 }),
      // 11:15 — rows, none matching.
      plain('u/1115a', at('1115')),
      plain('u/1115b', at('1115')),
      // 11:30 — no rows at all.
      // 11:45 — 1 of 2 match.
      themed('u/1145a', at('1145'), { tone: 1 }),
      plain('u/1145b', at('1145')),
      // 12:00 — past coverage.
      themed('u/1200a', at('1200')),
    ]);
  });
  afterAll(async () => {
    await fixture.cleanup();
  });

  const timeline = (
    mode: Extract<MirrorRequest, { kind: 'timeline' }>['mode'],
    smoothing?: number,
  ) =>
    answered(fixture, {
      kind: 'timeline',
      mode,
      plan: plan('theme:TAX_FNCACT'),
      window,
      ...(smoothing !== undefined && { smoothing }),
    });

  it('timelinevol: 100 × matches ÷ every row of the bucket across both feeds; 0 where nothing matched', () => {
    const response = timeline('timelinevol');
    expect(resultOf(response, 'timeline').result).toEqual([
      {
        label: 'Volume Intensity',
        data: [
          { date: '2026-11-01T11:00:00Z', value: 75 },
          { date: '2026-11-01T11:15:00Z', value: 0 },
          { date: '2026-11-01T11:30:00Z', value: 0 },
          { date: '2026-11-01T11:45:00Z', value: 50 },
        ],
      },
    ]);
    expect(response.matched).toBe(4);
  });

  it('timelinevolraw: matches and norm per bucket', () => {
    expect(resultOf(timeline('timelinevolraw'), 'timeline').result).toEqual([
      {
        label: 'Article Count',
        data: [
          { date: '2026-11-01T11:00:00Z', value: 3, norm: 4 },
          { date: '2026-11-01T11:15:00Z', value: 0, norm: 2 },
          { date: '2026-11-01T11:30:00Z', value: 0, norm: 0 },
          { date: '2026-11-01T11:45:00Z', value: 1, norm: 2 },
        ],
      },
    ]);
  });

  it('smooths as a trailing mean, omits the leading steps, and leaves norm unsmoothed', () => {
    expect(resultOf(timeline('timelinevolraw', 2), 'timeline').result[0]?.data).toEqual([
      { date: '2026-11-01T11:15:00Z', value: 1.5, norm: 2 },
      { date: '2026-11-01T11:30:00Z', value: 0, norm: 0 },
      { date: '2026-11-01T11:45:00Z', value: 0.5, norm: 2 },
    ]);
    expect(resultOf(timeline('timelinevol', 3), 'timeline').result[0]?.data).toEqual([
      { date: '2026-11-01T11:30:00Z', value: 25 },
      { date: '2026-11-01T11:45:00Z', value: 16.6667 },
    ]);
    expect(resultOf(timeline('timelinevolraw', 3), 'timeline').result[0]?.data).toEqual([
      { date: '2026-11-01T11:30:00Z', value: 1, norm: 0 },
      { date: '2026-11-01T11:45:00Z', value: 0.3333, norm: 2 },
    ]);
    expect(resultOf(timeline('timelinevol', 5), 'timeline').result[0]?.data).toEqual([]);
  });

  it('timelinetone: mean tone of matches; a bucket without a toned match is absent', () => {
    const response = timeline('timelinetone');
    expect(resultOf(response, 'timeline').result).toEqual([
      {
        label: 'Average Tone',
        data: [
          { date: '2026-11-01T11:00:00Z', value: 1 },
          { date: '2026-11-01T11:45:00Z', value: 1 },
        ],
      },
    ]);
    expect(response.matched).toBe(4);
  });

  it('smooths tone over elapsed grid steps instead of counting observations', async () => {
    const sparse = await openGkgMirrorFixture();
    try {
      const start = at('0000');
      seedGkgBothFeeds(sparse.handle, gkgSlotsBetween(start, at('0700')));
      seedGkgSlots(sparse.handle, [{ feed: 'translation', slot: at('0600'), status: 'gap' }]);
      await seedGkgRows(sparse.store, [
        themed('u/sparse-a', at('0015'), { tone: 9 }),
        themed('u/sparse-b', at('0315'), { tone: -3 }),
        themed('u/sparse-c', at('0500'), { tone: null }),
        themed('u/sparse-d', at('0615'), { tone: 6 }),
        themed('u/sparse-e', at('0645'), { tone: 0 }),
      ]);
      const response = answered(sparse, {
        kind: 'timeline',
        mode: 'timelinetone',
        plan: plan('theme:TAX_FNCACT'),
        window: { startDatetime: start, endDatetime: '20261103000000' },
        smoothing: 3,
      });
      expect(response.coverage.missingSlots).toBe(1);
      expect(response.matched).toBe(5);
      expect(resultOf(response, 'timeline').result[0]?.data).toEqual([
        { date: '2026-11-01T03:15:00Z', value: -3 },
        { date: '2026-11-01T06:15:00Z', value: 6 },
        { date: '2026-11-01T06:45:00Z', value: 3 },
      ]);
    } finally {
      await sparse.cleanup();
    }
  });

  it('timelinevolinfo: volume with newest-first references for a filter-only plan', () => {
    const data = resultOf(timeline('timelinevolinfo'), 'timeline').result[0]?.data;
    expect(data?.map((p) => p.articles?.map((a) => a.url))).toEqual([
      ['u/1100c', 'u/1100b', 'u/1100a'],
      undefined,
      undefined,
      ['u/1145a'],
    ]);
    expect(data?.[0]?.value).toBe(75);
  });

  it('caps references at 10 per bucket', async () => {
    const busy = await openGkgMirrorFixture();
    seedGkgBothFeeds(busy.handle, [at('1100')]);
    await seedGkgRows(
      busy.store,
      Array.from({ length: 12 }, (_, i) => themed(`u/${String(i).padStart(2, '0')}`, at('1100'))),
    );
    const data = resultOf(
      answered(busy, {
        kind: 'timeline',
        mode: 'timelinevolinfo',
        plan: plan('theme:TAX_FNCACT'),
        window,
      }),
      'timeline',
    ).result[0]?.data;
    expect(data?.[0]?.articles?.map((a) => a.url)).toEqual(
      ['11', '10', '09', '08', '07', '06', '05', '04', '03', '02'].map((n) => `u/${n}`),
    );
    expect(data?.[0]?.value).toBe(100);
    await busy.cleanup();
  });

  it('includes rows on both window boundaries', () => {
    const response = answered(fixture, {
      kind: 'timeline',
      mode: 'timelinevolraw',
      plan: plan('theme:TAX_FNCACT'),
      window: { startDatetime: at('1100'), endDatetime: at('1145') },
    });
    expect(response.matched).toBe(4);
  });
});

/**
 * Every value the mirror computes — a share, a tone mean, a smoothed mean — carries at most four
 * decimals, as GDELT's own normalized values do, rounded where the point is built and after
 * smoothing. Seven rows per bucket make each share a repeating decimal: 100 × 1 ÷ 7 and 100 × 2 ÷ 7.
 */
describe('executeMirrorRequest — computed values carry four decimals', () => {
  let fixture: GkgMirrorFixture;
  const window = { startDatetime: at('1100'), endDatetime: at('1115') };

  beforeAll(async () => {
    fixture = await openGkgMirrorFixture();
    seedGkgBothFeeds(fixture.handle, [at('1100'), at('1115')]);
    const row = (url: string, date: string, tone: number, match: boolean) =>
      gkgRow({
        url,
        date,
        domain: 'a.com',
        tone,
        source_country: 'US',
        themes: match ? 'TAX_FNCACT' : '',
      });
    await seedGkgRows(fixture.store, [
      // 11:00 — 1 of 7 matches, tone 0.5.
      row('u/a1', at('1100'), 0.5, true),
      ...Array.from({ length: 6 }, (_, i) => row(`u/a${i + 2}`, at('1100'), 0, false)),
      // 11:15 — 2 of 7 match, tones 0.1 and 0.2: a mean of 0.15000000000000002 as doubles.
      row('u/b1', at('1115'), 0.1, true),
      row('u/b2', at('1115'), 0.2, true),
      ...Array.from({ length: 5 }, (_, i) => row(`u/b${i + 3}`, at('1115'), 0, false)),
    ]);
  });
  afterAll(async () => {
    await fixture.cleanup();
  });

  const request = (kind: RequestKind) =>
    answered(fixture, { ...kind, plan: plan('theme:TAX_FNCACT'), window } as MirrorRequest);
  const values = (response: Answered) => {
    const { answer } = response;
    if (answer.kind !== 'timeline' && answer.kind !== 'breakdown')
      throw new Error(`expected a series, got ${answer.kind}`);
    return answer.result.map((s) => [s.label, s.data.map((p) => p.value)]);
  };

  it.each<[string, RequestKind, Array<[string, number[]]>]>([
    [
      'timelinevol shares',
      { kind: 'timeline', mode: 'timelinevol' },
      [['Volume Intensity', [14.2857, 28.5714]]],
    ],
    [
      'timelinevolinfo shares',
      { kind: 'timeline', mode: 'timelinevolinfo' },
      [['Volume Intensity', [14.2857, 28.5714]]],
    ],
    [
      'timelinetone means',
      { kind: 'timeline', mode: 'timelinetone' },
      [['Average Tone', [0.5, 0.15]]],
    ],
    [
      'timelinelang shares',
      { kind: 'breakdown', mode: 'timelinelang' },
      [['English Volume Intensity', [14.2857, 28.5714]]],
    ],
    [
      'timelinesourcecountry shares',
      { kind: 'breakdown', mode: 'timelinesourcecountry' },
      [['United States Volume Intensity', [14.2857, 28.5714]]],
    ],
    /**
     * Smoothing runs on the unrounded shares and the mean is then rounded: rounding first would
     * give (14.2857 + 28.5714) ÷ 2 = 21.42855, five decimals.
     */
    [
      'a smoothed timeline',
      { kind: 'timeline', mode: 'timelinevol', smoothing: 2 },
      [['Volume Intensity', [21.4286]]],
    ],
    [
      'a smoothed breakdown',
      { kind: 'breakdown', mode: 'timelinelang', smoothing: 2 },
      [['English Volume Intensity', [21.4286]]],
    ],
  ])('rounds %s to four decimals', (_label, kind, expected) => {
    expect(values(request(kind))).toEqual(expected);
  });

  it('leaves raw counts and norm whole', () => {
    expect(
      resultOf(request({ kind: 'timeline', mode: 'timelinevolraw' }), 'timeline').result[0]?.data,
    ).toEqual([
      { date: '2026-11-01T11:00:00Z', value: 1, norm: 7 },
      { date: '2026-11-01T11:15:00Z', value: 2, norm: 7 },
    ]);
  });
});

/**
 * Tone means of 1/3 and 1/2: rounded first, (0.3333 + 0.5) ÷ 2 is 0.41665, five decimals;
 * smoothed unrounded and then rounded, 5/12 is 0.4167.
 */
describe('executeMirrorRequest — a smoothed tone timeline rounds after smoothing', () => {
  let fixture: GkgMirrorFixture;

  beforeAll(async () => {
    fixture = await openGkgMirrorFixture();
    seedGkgBothFeeds(fixture.handle, [at('1100'), at('1115')]);
    const row = (url: string, date: string, tone: number) =>
      gkgRow({ url, date, domain: 'a.com', tone, themes: 'TAX_FNCACT' });
    await seedGkgRows(fixture.store, [
      row('u/a1', at('1100'), 1),
      row('u/a2', at('1100'), 0),
      row('u/a3', at('1100'), 0),
      row('u/b1', at('1115'), 0.5),
    ]);
  });
  afterAll(async () => {
    await fixture.cleanup();
  });

  it('rounds the trailing mean of the unrounded means', () => {
    const response = answered(fixture, {
      kind: 'timeline',
      mode: 'timelinetone',
      smoothing: 2,
      plan: plan('theme:TAX_FNCACT'),
      window: { startDatetime: at('1100'), endDatetime: at('1115') },
    } as MirrorRequest);
    expect(resultOf(response, 'timeline').result).toEqual([
      { label: 'Average Tone', data: [{ date: '2026-11-01T11:15:00Z', value: 0.4167 }] },
    ]);
  });
});

describe('executeMirrorRequest — bucket width follows the requested window', () => {
  let fixture: GkgMirrorFixture;
  beforeAll(async () => {
    fixture = await openGkgMirrorFixture();
    seedGkgBothFeeds(fixture.handle, gkgSlotsBetween('20261101100000', '20261101114500'));
    await seedGkgRows(fixture.store, [
      gkgRow({ url: 'u/a', date: '20261101100000', domain: 'a.com', themes: 'TAX_FNCACT' }),
      gkgRow({ url: 'u/b', date: '20261101113000', domain: 'a.com', themes: 'TAX_FNCACT' }),
    ]);
  });
  afterAll(async () => {
    await fixture.cleanup();
  });

  const volume = (start: string, end: string) =>
    resultOf(
      answered(fixture, {
        kind: 'timeline',
        mode: 'timelinevolraw',
        plan: plan('theme:TAX_FNCACT'),
        window: { startDatetime: start, endDatetime: end },
      }),
      'timeline',
    );
  const dates = (start: string, end: string) =>
    volume(start, end).result[0]?.data.map((p) => p.date);

  it('uses 15-minute buckets under 72 hours (71 h)', () => {
    expect(dates('20261029130000', '20261101120000')).toHaveLength(8);
  });

  it('emits only buckets that hold a slot inside an unaligned window', () => {
    expect(dates('20261101100700', '20261101104459')).toEqual([
      '2026-11-01T10:15:00Z',
      '2026-11-01T10:30:00Z',
    ]);
  });

  it('uses hourly buckets from 72 hours (72 h)', () => {
    expect(dates('20261029120000', '20261101120000')).toEqual([
      '2026-11-01T10:00:00Z',
      '2026-11-01T11:00:00Z',
    ]);
  });

  it('uses hourly buckets up to one week (7 d)', () => {
    expect(dates('20261025120000', '20261101120000')).toEqual([
      '2026-11-01T10:00:00Z',
      '2026-11-01T11:00:00Z',
    ]);
  });

  it('uses daily buckets past one week (7 d + 1 s, 8 d)', () => {
    expect(dates('20261025115959', '20261101120000')).toEqual(['2026-11-01T00:00:00Z']);
    expect(dates('20261024120000', '20261101120000')).toEqual(['2026-11-01T00:00:00Z']);
  });

  it.each([
    ['20261029120001', '15min'],
    ['20261029120000', 'hour'],
    ['20261025120000', 'hour'],
    ['20261025115959', 'day'],
  ])(
    'reports the requested grid for %s through 20261101120000 despite clipping',
    (start, expected) => {
      const end = '20261101120000';
      expect(volume(start, end).reportedResolution).toBe(expected);
      const response = answered(fixture, {
        kind: 'breakdown',
        mode: 'timelinelang',
        plan: plan('unknownword'),
        window: { startDatetime: start, endDatetime: end },
      });
      expect(resultOf(response, 'breakdown')).toMatchObject({
        reportedResolution: expected,
        result: [],
      });
    },
  );
});

// ─── Tone histogram ───────────────────────────────────────────────────────────

describe('executeMirrorRequest — tonechart', () => {
  let fixture: GkgMirrorFixture;
  beforeAll(async () => {
    fixture = await openGkgMirrorFixture();
    seedGkgBothFeeds(fixture.handle, [at('1100'), at('1115')]);
    const row = (url: string, tone: number | null, date = at('1100')) =>
      gkgRow({ url, date, domain: 'a.com', themes: 'TAX_FNCACT', tone, title: url });
    await seedGkgRows(fixture.store, [
      row('u/neg-half', -0.5),
      row('u/pos-0.4', 0.4),
      row('u/neg-one', -1),
      row('u/neg-1.5', -1.5),
      row('u/pos-1.9', 1.9),
      row('u/neg-24', -24.19),
      row('u/null', null),
      row('u/later-0.2', 0.2, at('1115')),
      gkgRow({ url: 'u/other', date: at('1100'), domain: 'a.com', tone: 0 }),
    ]);
  });
  afterAll(async () => {
    await fixture.cleanup();
  });

  it('puts fractional negatives in the bin below zero and retains raw tone ordering', async () => {
    const sample = await openGkgMirrorFixture();
    try {
      seedGkgBothFeeds(sample.handle, [at('1100'), at('1115')]);
      await seedGkgRows(
        sample.store,
        [-2.1, -3, -0.5, 0, 1.1, null, -2.8].map((tone, i) =>
          gkgRow({
            url: String(i),
            date: i === 6 ? at('1115') : at('1100'),
            domain: 'a.com',
            tone,
          }),
        ),
      );
      const base = {
        window: { startDatetime: at('1100'), endDatetime: at('1115') },
        plan: plan('domain:a.com'),
      };
      const response = answered(sample, { ...base, kind: 'tonechart' });
      expect(response.matched).toBe(7);
      const bins = resultOf(response, 'tonechart').result;
      expect(bins.map(({ bin, count }) => [bin, count])).toEqual([
        [-3, 3],
        [-1, 1],
        [0, 1],
        [1, 1],
      ]);
      expect(bins[0]?.articles.map((a) => a.url)).toEqual(['6', '1', '0']);
      const sorted = answered(sample, {
        ...base,
        plan: plan('tone<-2.5'),
        kind: 'artlist',
        sort: 'toneAsc',
        maxRecords: 10,
      });
      expect(resultOf(sorted, 'artlist').result.articles.map((a) => a.url)).toEqual(['1', '6']);
    } finally {
      await sample.cleanup();
    }
  });

  it('floors tone, lists newest first, and counts toneless matches in matched', () => {
    const response = answered(fixture, {
      kind: 'tonechart',
      plan: plan('theme:TAX_FNCACT'),
      window: { startDatetime: at('1100'), endDatetime: at('1115') },
    });
    const bins = resultOf(response, 'tonechart').result;
    expect(bins.map((b) => [b.bin, b.count])).toEqual([
      [-25, 1],
      [-2, 1],
      [-1, 2],
      [0, 2],
      [1, 1],
    ]);
    expect(bins[2]?.articles).toEqual([
      { url: 'u/neg-one', title: 'u/neg-one' },
      { url: 'u/neg-half', title: 'u/neg-half' },
    ]);
    expect(Object.is(bins[3]?.bin, 0)).toBe(true);
    expect(bins[3]?.articles).toEqual([
      { url: 'u/later-0.2', title: 'u/later-0.2' },
      { url: 'u/pos-0.4', title: 'u/pos-0.4' },
    ]);
    expect(response.matched).toBe(8);
  });

  it('caps references at 10 per bin', async () => {
    const busy = await openGkgMirrorFixture();
    seedGkgBothFeeds(busy.handle, [at('1100')]);
    await seedGkgRows(
      busy.store,
      Array.from({ length: 15 }, (_, i) =>
        gkgRow({
          url: `u/${i}`,
          date: at('1100'),
          domain: 'a.com',
          themes: 'TAX_FNCACT',
          tone: 0.1,
        }),
      ),
    );
    const bins = resultOf(
      answered(busy, {
        kind: 'tonechart',
        plan: plan('theme:TAX_FNCACT'),
        window: { startDatetime: at('1100'), endDatetime: at('1100') },
      }),
      'tonechart',
    ).result;
    expect(bins).toHaveLength(1);
    expect(bins[0]?.count).toBe(15);
    expect(bins[0]?.articles).toHaveLength(10);
    await busy.cleanup();
  });

  it('returns no bins when nothing matches', () => {
    const response = answered(fixture, {
      kind: 'tonechart',
      plan: plan('theme:NOT_PRESENT'),
      window: { startDatetime: at('1100'), endDatetime: at('1115') },
    });
    expect(resultOf(response, 'tonechart').result).toEqual([]);
    expect(response.matched).toBe(0);
  });
});

// ─── Breakdowns ───────────────────────────────────────────────────────────────

describe('executeMirrorRequest — breakdowns', () => {
  let fixture: GkgMirrorFixture;
  const window = { startDatetime: at('1100'), endDatetime: at('1115') };
  beforeAll(async () => {
    fixture = await openGkgMirrorFixture();
    seedGkgBothFeeds(fixture.handle, [at('1100'), at('1115')]);
    const row = (
      url: string,
      date: string,
      language: string,
      country: string | null,
      match: boolean,
    ) =>
      gkgRow({
        url,
        date,
        domain: 'a.com',
        language,
        source_country: country,
        themes: match ? 'TAX_FNCACT' : '',
      });
    await seedGkgRows(fixture.store, [
      row('u/e1', at('1100'), 'eng', 'US', true),
      row('u/e2', at('1100'), 'eng', 'US', true),
      row('u/e3', at('1100'), 'eng', 'UK', true),
      row('u/e4', at('1100'), 'eng', null, false),
      row('u/d1', at('1100'), 'deu', 'GM', true),
      row('u/d2', at('1100'), 'deu', 'GM', false),
      row('u/s1', at('1100'), 'spa', 'SP', false),
      row('u/r1', at('1100'), 'srp', 'RI', true),
      row('u/r2', at('1100'), 'srp', 'RB', true),
      row('u/r3', at('1100'), 'srp', 'RB', false),
      row('u/x1', at('1100'), 'xyz', null, true),
      row('u/o1', at('1100'), 'eng', 'OC', true),
      row('u/e5', at('1115'), 'eng', 'US', false),
    ]);
  });
  afterAll(async () => {
    await fixture.cleanup();
  });

  const breakdown = (mode: 'timelinelang' | 'timelinesourcecountry', smoothing?: number) =>
    answered(fixture, {
      kind: 'breakdown',
      mode,
      plan: plan('theme:TAX_FNCACT'),
      window,
      ...(smoothing !== undefined && { smoothing }),
    });

  it('timelinelang: each language over its own rows, labelled `<Name> Volume Intensity`', () => {
    const response = breakdown('timelinelang');
    const result = resultOf(response, 'breakdown');
    expect(result.result).toEqual([
      {
        label: 'English Volume Intensity',
        data: [
          { date: '2026-11-01T11:00:00Z', value: 80 },
          { date: '2026-11-01T11:15:00Z', value: 0 },
        ],
      },
      {
        label: 'Serbian Volume Intensity',
        data: [
          { date: '2026-11-01T11:00:00Z', value: 66.6667 },
          { date: '2026-11-01T11:15:00Z', value: 0 },
        ],
      },
      {
        label: 'German Volume Intensity',
        data: [
          { date: '2026-11-01T11:00:00Z', value: 50 },
          { date: '2026-11-01T11:15:00Z', value: 0 },
        ],
      },
      {
        label: 'xyz Volume Intensity',
        data: [
          { date: '2026-11-01T11:00:00Z', value: 100 },
          { date: '2026-11-01T11:15:00Z', value: 0 },
        ],
      },
    ]);
    expect(result.excludedWithoutCountry).toBeUndefined();
    expect(response.matched).toBe(8);
  });

  it('timelinesourcecountry: merges codes sharing a name and excludes rows without a named country', () => {
    const result = resultOf(breakdown('timelinesourcecountry'), 'breakdown');
    expect(result.result.map((s) => [s.label, s.data[0]?.value])).toEqual([
      ['Serbia Volume Intensity', 66.6667],
      ['United States Volume Intensity', 100],
      ['Germany Volume Intensity', 50],
      ['United Kingdom Volume Intensity', 100],
    ]);
    expect(result.result.every((s) => s.label.endsWith(' Volume Intensity'))).toBe(true);
    expect(result.excludedWithoutCountry).toBe(2);
  });

  it('smooths each breakdown series', () => {
    const result = resultOf(breakdown('timelinelang', 2), 'breakdown');
    expect(result.result[0]).toEqual({
      label: 'English Volume Intensity',
      data: [{ date: '2026-11-01T11:15:00Z', value: 40 }],
    });
  });
});

// ─── Artlist ──────────────────────────────────────────────────────────────────

describe('executeMirrorRequest — artlist', () => {
  let fixture: GkgMirrorFixture;
  const window = { startDatetime: at('1100'), endDatetime: at('1145') };
  beforeAll(async () => {
    fixture = await openGkgMirrorFixture();
    seedGkgBothFeeds(fixture.handle, [at('1100'), at('1115'), at('1130'), at('1145')]);
    await seedGkgRows(fixture.store, [
      gkgRow({
        url: 'u/flood-strong',
        date: at('1100'),
        domain: 'reuters.com',
        title: 'Flood flood flood',
        tone: -6,
        language: 'deu',
        source_country: 'US',
        image: 'https://img.example/a.jpg',
        themes: 'NATURAL_DISASTER',
      }),
      gkgRow({
        url: 'u/flood-weak',
        date: at('1145'),
        domain: 'bbc.co.uk',
        title: 'Report says a flood may come after many dry weeks across the region this year',
        tone: 3,
        language: 'xyz',
        source_country: null,
        themes: 'NATURAL_DISASTER',
      }),
      gkgRow({
        url: 'u/no-keyword',
        date: at('1130'),
        domain: 'apnews.com',
        title: 'Storm season',
        tone: 0.5,
        source_country: 'OC',
        themes: 'NATURAL_DISASTER',
      }),
      gkgRow({
        url: 'u/null-tone',
        date: at('1115'),
        domain: 'apnews.com',
        title: 'Quiet day',
        tone: null,
        themes: 'NATURAL_DISASTER',
      }),
    ]);
  });
  afterAll(async () => {
    await fixture.cleanup();
  });

  const urls = (
    query: string,
    sort: Extract<MirrorRequest, { kind: 'artlist' }>['sort'],
    maxRecords = 250,
  ) =>
    resultOf(
      answered(fixture, { kind: 'artlist', plan: plan(query), window, maxRecords, sort }),
      'artlist',
    ).result.articles.map((a) => a.url);

  it.each([
    ['dateDesc', ['u/flood-weak', 'u/no-keyword', 'u/null-tone', 'u/flood-strong']],
    ['dateAsc', ['u/flood-strong', 'u/null-tone', 'u/no-keyword', 'u/flood-weak']],
    ['toneDesc', ['u/flood-weak', 'u/no-keyword', 'u/flood-strong', 'u/null-tone']],
    ['toneAsc', ['u/flood-strong', 'u/no-keyword', 'u/flood-weak', 'u/null-tone']],
    ['relevance', ['u/flood-weak', 'u/no-keyword', 'u/null-tone', 'u/flood-strong']],
    ['hybridRel', ['u/flood-weak', 'u/no-keyword', 'u/null-tone', 'u/flood-strong']],
  ] as const)('sorts a filter-only plan by %s', (sort, expected) => {
    expect(urls('theme:NATURAL_DISASTER', sort)).toEqual(expected);
  });

  it.each(['relevance', 'hybridRel'] as const)(
    'ranks keyword matches by bm25 under %s, rows without a keyword hit last',
    (sort) => {
      expect(urls('(flood OR domainis:apnews.com)', sort)).toEqual([
        'u/flood-strong',
        'u/flood-weak',
        'u/no-keyword',
        'u/null-tone',
      ]);
    },
  );

  it('maps each row to DOC article fields', () => {
    const response = answered(fixture, {
      kind: 'artlist',
      plan: plan('theme:NATURAL_DISASTER'),
      window,
      maxRecords: 250,
      sort: 'dateAsc',
    });
    expect(resultOf(response, 'artlist').result).toEqual({
      totalReturned: 4,
      articles: [
        {
          url: 'u/flood-strong',
          title: 'Flood flood flood',
          seendate: '20261101T110000Z',
          domain: 'reuters.com',
          language: 'German',
          sourcecountry: 'United States',
          socialimage: 'https://img.example/a.jpg',
        },
        {
          url: 'u/null-tone',
          title: 'Quiet day',
          seendate: '20261101T111500Z',
          domain: 'apnews.com',
          language: 'English',
          sourcecountry: '',
        },
        {
          url: 'u/no-keyword',
          title: 'Storm season',
          seendate: '20261101T113000Z',
          domain: 'apnews.com',
          language: 'English',
          sourcecountry: '',
        },
        {
          url: 'u/flood-weak',
          title: 'Report says a flood may come after many dry weeks across the region this year',
          seendate: '20261101T114500Z',
          domain: 'bbc.co.uk',
          language: 'xyz',
          sourcecountry: '',
        },
      ],
    });
    expect(response.matched).toBe(4);
  });

  it('returns an empty list with matched 0 when nothing matches', () => {
    const response = answered(fixture, {
      kind: 'artlist',
      plan: plan('theme:NOT_PRESENT'),
      window,
      maxRecords: 75,
      sort: 'relevance',
    });
    expect(resultOf(response, 'artlist').result).toEqual({ articles: [], totalReturned: 0 });
    expect(response.matched).toBe(0);
  });

  it('honors maxRecords up to 250 and reports every match in matched', async () => {
    const busy = await openGkgMirrorFixture();
    seedGkgBothFeeds(busy.handle, [at('1100')]);
    await seedGkgRows(
      busy.store,
      Array.from({ length: 300 }, (_, i) =>
        gkgRow({
          url: `u/${String(i).padStart(3, '0')}`,
          date: at('1100'),
          domain: 'a.com',
          themes: 'X1',
        }),
      ),
    );
    const list = (maxRecords: number) =>
      answered(busy, {
        kind: 'artlist',
        plan: plan('theme:X1'),
        window: { startDatetime: at('1100'), endDatetime: at('1100') },
        maxRecords,
        sort: 'dateDesc',
      });
    const full = list(250);
    expect(resultOf(full, 'artlist').result.totalReturned).toBe(250);
    expect(full.matched).toBe(300);
    expect(resultOf(list(1), 'artlist').result.articles.map((a) => a.url)).toEqual(['u/000']);
    await busy.cleanup();
  });
});

// ─── Predicates ───────────────────────────────────────────────────────────────

describe('executeMirrorRequest — predicates', () => {
  let fixture: GkgMirrorFixture;
  beforeAll(async () => {
    fixture = await openGkgMirrorFixture();
    seedGkgBothFeeds(fixture.handle, [at('1100')]);
    const row = (url: string, fields: Partial<GkgArticleRow> & { domain: string }) =>
      gkgRow({ url, date: at('1100'), ...fields });
    await seedGkgRows(fixture.store, [
      row('u/un', {
        domain: 'un.org',
        tone: -6,
        language: 'eng',
        source_country: 'US',
        themes: 'MANMADE_DISASTER TAX_DISEASE_COVID-19 TAX_TERROR_GROUP_HARKATULJIHAD_AL-ISLAMI',
        title: 'Early-warning report',
      }),
      row('u/catholicsun', {
        domain: 'catholicsun.org',
        tone: 6,
        language: 'deu',
        source_country: 'GM',
      }),
      row('u/unorg', {
        domain: 'unorg.com',
        tone: 0.5,
        language: 'spa',
        themes:
          'TAX_DISEASE_COVID 19 MANMADE_DISASTER_IMPLIED TAX_TERROR_GROUP_HARKATULJIHAD_AL_ISLAMI',
      }),
      row('u/un-uk', {
        domain: 'un.org.uk',
        tone: -12,
        language: 'eng',
        source_country: 'UK',
        themes: 'TAX_FNCACT TAX_DISEASE_HYDROPS_FETALIS_-',
      }),
      row('u/null', {
        domain: 'example.com',
        tone: null,
        title: 'Tax vote tonight',
        themes: 'TAX_FNCACT TAX_POLITICAL_PARTY_SOCIALIST_PARTY_-_DIFFERENT',
      }),
    ]);
  });
  afterAll(async () => {
    await fixture.cleanup();
  });

  const matching = (query: string) =>
    resultOf(
      answered(fixture, {
        kind: 'artlist',
        plan: plan(query),
        window: { startDatetime: at('1100'), endDatetime: at('1100') },
        maxRecords: 250,
        sort: 'dateDesc',
      }),
      'artlist',
    )
      .result.articles.map((a) => a.url)
      .sort();

  it.each([
    ['domain:un.org', ['u/catholicsun', 'u/un']],
    ['domainis:un.org', ['u/un']],
    ['-domain:un.org', ['u/null', 'u/un-uk', 'u/unorg']],
    ['sourcelang:german', ['u/catholicsun']],
    ['sourcelang:eng', ['u/null', 'u/un', 'u/un-uk']],
    ['sourcecountry:unitedstates', ['u/un']],
    ['-sourcecountry:US', ['u/catholicsun', 'u/null', 'u/un-uk', 'u/unorg']],
    ['tone<-5', ['u/un', 'u/un-uk']],
    ['tone>5', ['u/catholicsun']],
    ['-tone>5', ['u/null', 'u/un', 'u/un-uk', 'u/unorg']],
    ['toneabs<1', ['u/unorg']],
    ['toneabs>10', ['u/un-uk']],
    ['theme:MANMADE_DISASTER', ['u/un']],
    ['theme:MANMADE_DISASTER_IMPLIED', ['u/unorg']],
    ['theme:MANMADE_DISASTER-', []],
    ['theme:tax_disease_covid', ['u/unorg']],
    ['theme:19', ['u/unorg']],
    ['theme:"TAX_DISEASE_COVID-19"', ['u/un']],
    ['theme:TAX_DISEASE_COVID--19', []],
    ['theme:TAX_TERROR_GROUP_HARKATULJIHAD_AL-ISLAMI', ['u/un']],
    ['theme:TAX_TERROR_GROUP_HARKATULJIHAD_AL_ISLAMI', ['u/unorg']],
    ['(theme:TAX_DISEASE_COVID-19 OR theme:19)', ['u/un', 'u/unorg']],
    ['theme:TAX_DISEASE_COVID-19 -theme:19', ['u/un']],
    ['"early warning"', ['u/un']],
    ['warning', ['u/un']],
    ['theme:TAX_DISEASE_HYDROPS_FETALIS_', []],
    ['theme:TAX_DISEASE_HYDROPS_FETALIS_-', ['u/un-uk']],
    ['theme:TAX_POLITICAL_PARTY_SOCIALIST_PARTY_-_DIFFERENT', ['u/null']],
    ['-theme:TAX_DISEASE_COVID', ['u/catholicsun', 'u/null', 'u/un', 'u/un-uk']],
    ['-theme:TAX_DISEASE_COVID-19 theme:19', ['u/unorg']],
    ['(theme:TAX_DISEASE_COVID OR theme:TAX_FNCACT)', ['u/null', 'u/un-uk', 'u/unorg']],
    ['(theme:19 OR tax OR toneabs>10)', ['u/null', 'u/un-uk', 'u/unorg']],
    ['(theme:TAX_DISEASE_COVID OR domainis:un.org) -theme:19', ['u/un']],
    ['-theme:MANMADE_DISASTER', ['u/catholicsun', 'u/null', 'u/un-uk', 'u/unorg']],
    ['theme:TAX_FNCACT -tax', ['u/un-uk']],
    ['tax', ['u/null']],
    ['(theme:MANMADE_DISASTER OR domainis:unorg.com)', ['u/un', 'u/unorg']],
    ['(tax OR toneabs>10)', ['u/null', 'u/un-uk']],
    ['(sourcelang:deu OR sourcelang:spa) tone>0', ['u/catholicsun', 'u/unorg']],
    ['domain:un.org -theme:MANMADE_DISASTER', ['u/catholicsun']],
    ['theme:TAX_FNCACT sourcecountry:UK', ['u/un-uk']],
  ])('%s', (query, urls) => {
    expect(matching(query)).toEqual(urls);
  });

  it('never matches a keyword against a theme token', () => {
    expect(matching('fncact')).toEqual([]);
    expect(matching('disaster')).toEqual([]);
  });
});

// ─── Windows narrower than the store ──────────────────────────────────────────

describe('executeMirrorRequest — windows narrower than the store', () => {
  let fixture: GkgMirrorFixture;
  const themed = (url: string, date: string, title = '') =>
    gkgRow({ url, date, domain: 'a.com', themes: 'TAX_FNCACT', title });
  const plain = (url: string, date: string) => gkgRow({ url, date, domain: 'a.com' });

  beforeAll(async () => {
    fixture = await openGkgMirrorFixture();
    seedGkgBothFeeds(fixture.handle, [at('1100'), at('1115'), at('1130'), at('1145'), at('1200')]);
    /**
     * Rowids follow ingest order, not slot order: 11:15 lands before a late 11:00, and the
     * upsert moves u/moved from 11:15 to 11:30 under the rowid it took first.
     */
    await seedGkgRows(fixture.store, [
      themed('u/b1', at('1115'), 'Flood warning'),
      plain('u/b2', at('1115')),
      themed('u/moved', at('1115'), 'Storm'),
    ]);
    await seedGkgRows(fixture.store, [
      themed('u/a1', at('1100'), 'Flood flood flood'),
      plain('u/a2', at('1100')),
    ]);
    await seedGkgRows(fixture.store, [themed('u/d1', at('1145'), 'Flood flood flood')]);
    await seedGkgRows(fixture.store, [themed('u/moved', at('1130'), 'Flood report')]);
  });
  afterAll(async () => {
    await fixture.cleanup();
  });

  const list = (
    query: string,
    start: string,
    end: string,
    sort: Extract<MirrorRequest, { kind: 'artlist' }>['sort'] = 'dateDesc',
  ) => {
    const response = answered(fixture, {
      kind: 'artlist',
      plan: plan(query),
      window: { startDatetime: start, endDatetime: end },
      maxRecords: 250,
      sort,
    });
    const urls = resultOf(response, 'artlist').result.articles.map((a) => a.url);
    expect(response.matched).toBe(urls.length);
    return urls;
  };

  it.each([
    ['an upserted row under its first rowid', at('1130'), at('1130'), ['u/moved'], []],
    ['a slot ingested late', at('1100'), at('1100'), ['u/a1'], ['u/a2']],
    ['slots ingested out of order', at('1100'), at('1115'), ['u/a1', 'u/b1'], ['u/a2', 'u/b2']],
    ['a covered slot without rows', at('1200'), at('1200'), [], []],
  ])('matches and excludes FTS rows in %s', (_label, start, end, matching, excluded) => {
    expect(list('theme:TAX_FNCACT', start, end).sort()).toEqual(matching);
    expect(list('-theme:TAX_FNCACT', start, end).sort()).toEqual(excluded);
  });

  it('matches keywords against the rows the window holds, by their current title', () => {
    expect(list('flood', at('1115'), at('1130')).sort()).toEqual(['u/b1', 'u/moved']);
    expect(list('-flood', at('1100'), at('1115')).sort()).toEqual(['u/a2', 'u/b2']);
  });

  it('ranks only the window’s keyword matches under relevance', () => {
    expect(list('flood', at('1100'), at('1130'), 'relevance')).toEqual(['u/a1', 'u/moved', 'u/b1']);
  });

  it('counts each row in the slot its stored date names', () => {
    const response = answered(fixture, {
      kind: 'timeline',
      mode: 'timelinevolraw',
      plan: plan('theme:TAX_FNCACT'),
      window: { startDatetime: at('1100'), endDatetime: at('1200') },
    });
    expect(resultOf(response, 'timeline').result[0]?.data).toEqual([
      { date: '2026-11-01T11:00:00Z', value: 1, norm: 2 },
      { date: '2026-11-01T11:15:00Z', value: 1, norm: 2 },
      { date: '2026-11-01T11:30:00Z', value: 1, norm: 1 },
      { date: '2026-11-01T11:45:00Z', value: 1, norm: 1 },
      { date: '2026-11-01T12:00:00Z', value: 0, norm: 0 },
    ]);
    expect(response.matched).toBe(4);
  });
});

// ─── Artlist boundary ─────────────────────────────────────────────────────────

describe('executeMirrorRequest — artlist ties at the maxRecords boundary', () => {
  let fixture: GkgMirrorFixture;
  const window = { startDatetime: at('1100'), endDatetime: at('1100') };
  beforeAll(async () => {
    fixture = await openGkgMirrorFixture();
    seedGkgBothFeeds(fixture.handle, [at('1100')]);
    // Inserted against url order, so rowid order and url order disagree on every tie.
    const row = (url: string, title: string) =>
      gkgRow({ url, date: at('1100'), domain: 'a.com', themes: 'TAX_FNCACT', tone: 1, title });
    await seedGkgRows(fixture.store, [
      ...['u/e', 'u/d', 'u/c', 'u/b', 'u/a'].map((url) => row(url, 'Flood warning')),
      row('u/z', 'Flood flood flood'),
    ]);
  });
  afterAll(async () => {
    await fixture.cleanup();
  });

  const urls = (
    query: string,
    sort: Extract<MirrorRequest, { kind: 'artlist' }>['sort'],
    maxRecords: number,
  ) =>
    resultOf(
      answered(fixture, { kind: 'artlist', plan: plan(query), window, maxRecords, sort }),
      'artlist',
    ).result.articles.map((a) => a.url);

  it.each([
    ['flood', 'relevance', 3, ['u/z', 'u/a', 'u/b']],
    ['flood', 'hybridRel', 3, ['u/z', 'u/a', 'u/b']],
    ['flood', 'relevance', 250, ['u/z', 'u/a', 'u/b', 'u/c', 'u/d', 'u/e']],
    ['theme:TAX_FNCACT', 'toneDesc', 2, ['u/a', 'u/b']],
    ['theme:TAX_FNCACT', 'toneAsc', 2, ['u/a', 'u/b']],
    ['theme:TAX_FNCACT', 'dateDesc', 4, ['u/a', 'u/b', 'u/c', 'u/d']],
    ['theme:TAX_FNCACT', 'dateAsc', 1, ['u/a']],
  ] as const)('%s by %s, %i records: ties resolve by url', (query, sort, maxRecords, expected) => {
    expect(urls(query, sort, maxRecords)).toEqual(expected);
  });
});

// ─── Column predicates beside FTS membership ──────────────────────────────────

describe('executeMirrorRequest — column predicates beside FTS membership', () => {
  let fixture: GkgMirrorFixture;
  const window = { startDatetime: at('1100'), endDatetime: at('1100') };
  beforeAll(async () => {
    fixture = await openGkgMirrorFixture();
    seedGkgBothFeeds(fixture.handle, [at('1100')]);
    const row = (
      url: string,
      themes: string,
      language: string,
      tone: number | null,
      domain: string,
      country: string,
    ) => gkgRow({ url, date: at('1100'), domain, themes, language, tone, source_country: country });
    await seedGkgRows(fixture.store, [
      row('u/1', 'TAX_FNCACT', 'deu', -2.5, 'x.de', 'GM'),
      row('u/2', 'TAX_FNCACT', 'deu', 3.5, 'y.de', 'GM'),
      row('u/3', 'TAX_FNCACT', 'eng', 1.5, 'x.com', 'US'),
      row('u/4', '', 'deu', 0.5, 'x.de', 'GM'),
      row('u/5', 'TAX_FNCACT', 'spa', null, 'x.es', 'SP'),
    ]);
  });
  afterAll(async () => {
    await fixture.cleanup();
  });

  const request = (query: string, kind: RequestKind) =>
    answered(fixture, { ...kind, plan: plan(query), window } as MirrorRequest);
  const bins = (query: string) =>
    resultOf(request(query, { kind: 'tonechart' }), 'tonechart').result.map((b) => [
      b.bin,
      b.count,
    ]);
  const lang = (query: string) =>
    resultOf(request(query, { kind: 'breakdown', mode: 'timelinelang' }), 'breakdown').result.map(
      (s) => [s.label, s.data[0]?.value],
    );

  it('a language filter in the tone modes', () => {
    const query = 'theme:TAX_FNCACT sourcelang:deu';
    expect(bins(query)).toEqual([
      [-3, 1],
      [3, 1],
    ]);
    expect(
      resultOf(request(query, { kind: 'timeline', mode: 'timelinetone' }), 'timeline').result[0]
        ?.data,
    ).toEqual([{ date: '2026-11-01T11:00:00Z', value: 0.5 }]);
    expect(
      resultOf(request(query, { kind: 'timeline', mode: 'timelinevolraw' }), 'timeline').result[0]
        ?.data,
    ).toEqual([{ date: '2026-11-01T11:00:00Z', value: 2, norm: 5 }]);
    expect(lang(query)).toEqual([['German Volume Intensity', 66.6667]]);
  });

  it('an OR group mixing FTS and a domain beside an excluded language', () => {
    const query = '(theme:TAX_FNCACT OR domainis:x.de) -sourcelang:eng';
    expect(bins(query)).toEqual([
      [-3, 1],
      [0, 1],
      [3, 1],
    ]);
    expect(request(query, { kind: 'tonechart' }).matched).toBe(4);
    const countries = resultOf(
      request(query, { kind: 'breakdown', mode: 'timelinesourcecountry' }),
      'breakdown',
    );
    expect(countries.result.map((s) => [s.label, s.data[0]?.value])).toEqual([
      ['Germany Volume Intensity', 100],
      ['Spain Volume Intensity', 100],
    ]);
    expect(countries.excludedWithoutCountry).toBe(0);
  });

  it('a tone filter in the breakdown modes', () => {
    expect(lang('theme:TAX_FNCACT tone>0')).toEqual([
      ['English Volume Intensity', 100],
      ['German Volume Intensity', 33.3333],
    ]);
  });
});

// ─── Access path ──────────────────────────────────────────────────────────────

describe('executeMirrorRequest — access path to gkg_articles', () => {
  let fixture: GkgMirrorFixture;
  const window = { startDatetime: at('1100'), endDatetime: at('1115') };
  beforeAll(async () => {
    fixture = await openGkgMirrorFixture();
    seedGkgBothFeeds(fixture.handle, [at('1100'), at('1115')]);
    await seedGkgRows(fixture.store, [
      gkgRow({ url: 'u/1', date: at('1100'), domain: 'a.com', themes: 'TAX_FNCACT' }),
      gkgRow({ url: 'u/2', date: at('1115'), domain: 'b.com', title: 'Flood', tone: -3 }),
    ]);
  });
  afterAll(async () => {
    await fixture.cleanup();
  });

  /** Wraps a handle, recording each statement as it runs. */
  function recording(handle: SqliteHandle, sink: Array<{ sql: string; params: SqlValue[] }>) {
    return {
      close: () => handle.close(),
      exec: (sql: string) => handle.exec(sql),
      transaction: <T>(fn: () => T) => handle.transaction(fn),
      prepare<T>(sql: string) {
        const statement = handle.prepare<T>(sql);
        return {
          all: (...params: SqlValue[]) => {
            sink.push({ sql, params });
            return statement.all(...params);
          },
          get: (...params: SqlValue[]) => {
            sink.push({ sql, params });
            return statement.get(...params);
          },
          run: (...params: SqlValue[]) => statement.run(...params),
        };
      },
    } satisfies SqliteHandle;
  }

  const kinds: RequestKind[] = [
    ...(['dateDesc', 'dateAsc', 'toneDesc', 'toneAsc', 'relevance'] as const).map((sort) => ({
      kind: 'artlist' as const,
      maxRecords: 250,
      sort,
    })),
    ...(['timelinevol', 'timelinevolraw', 'timelinevolinfo', 'timelinetone'] as const).map(
      (mode) => ({ kind: 'timeline' as const, mode }),
    ),
    { kind: 'tonechart' },
    { kind: 'breakdown', mode: 'timelinelang' },
    { kind: 'breakdown', mode: 'timelinesourcecountry' },
  ];

  function articleAccesses(request: MirrorRequest) {
    const statements: Array<{ sql: string; params: SqlValue[] }> = [];
    expect(executeMirrorRequest(recording(fixture.handle, statements), request).outcome).toBe(
      'answered',
    );
    return statements.flatMap(({ sql, params }) =>
      fixture.handle
        .prepare<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`)
        .all(...params)
        .map((row) => row.detail)
        .filter((detail) => /^(SEARCH|SCAN) a\b/.test(detail)),
    );
  }

  it.each([
    'theme:TAX_FNCACT',
    'theme:TAX_DISEASE_COVID-19',
    '(theme:TAX_DISEASE_COVID-19 OR theme:19)',
  ])('uses covering date indexes for %s counts and aggregates', (query) => {
    const request = { window, plan: plan(query) };
    for (const [kind, index] of [
      [{ kind: 'artlist', maxRecords: 5, sort: 'dateDesc' }, 'date'],
      [{ kind: 'timeline', mode: 'timelinevolraw' }, 'date'],
      [{ kind: 'timeline', mode: 'timelinetone' }, 'date_tone'],
      [{ kind: 'breakdown', mode: 'timelinelang' }, 'date_language'],
      [{ kind: 'breakdown', mode: 'timelinesourcecountry' }, 'date_source_country'],
    ] as const) {
      const reads = articleAccesses({ ...kind, ...request });
      expect(reads[0], JSON.stringify(kind)).toContain(
        `USING COVERING INDEX gkg_articles_${index}_idx`,
      );
    }
  });

  it('bounds the scan by the requested dates even with a gap in the ledger', () => {
    seedGkgBothFeeds(fixture.handle, [at('1145')]);
    const reads = articleAccesses({
      kind: 'timeline',
      mode: 'timelinevolraw',
      window: { ...window, endDatetime: at('1145') },
      plan: plan('theme:TAX_FNCACT'),
    });
    expect(reads).toHaveLength(2);
    for (const read of reads) expect(read).toContain('date>? AND date<?');
  });

  it.each(['theme:TAX_FNCACT', 'flood', 'theme:TAX_FNCACT -flood', '(flood OR domainis:a.com)'])(
    '%s: every mode reads matches through a date-leading index, never by FTS rowid',
    (query) => {
      for (const kind of kinds) {
        const request = { ...kind, plan: plan(query), window } as MirrorRequest;
        const accesses = articleAccesses(request);
        expect(accesses.length, JSON.stringify(kind)).toBeGreaterThan(0);
        for (const access of accesses) {
          expect(access, JSON.stringify(kind)).toMatch(
            /^(SEARCH|SCAN) a USING (COVERING )?INDEX gkg_articles_date/,
          );
        }
      }
    },
  );
});

// ─── Store schema ─────────────────────────────────────────────────────────────

describe('gkg mirror store schema', () => {
  it('upgrades v1 domains in place and keeps exact themes across writes and reopen', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'gkg-mirror-upgrade-'));
    let upgrades = 0;
    const spec = buildGkgMirrorStoreSpec(join(dir, 'gkg.db'), () => {
      upgrades++;
    });
    const old = sqliteMirrorStore({
      ...spec,
      version: 1,
      migrations: spec.migrations!.slice(0, 1),
    });
    const upgraded = sqliteMirrorStore(spec);
    const reopened = sqliteMirrorStore(spec);
    const url = 'https://WWW.News.Example.com:8443/report';
    const base = { date: at('1100'), domain: 'example.com', source_country: 'IN' };
    const score = (db: SqliteHandle) =>
      db
        .prepare(
          "SELECT rowid, bm25(gkg_articles_fts) AS score FROM gkg_articles_fts WHERE gkg_articles_fts MATCH 'title:warning'",
        )
        .get();
    const articles = (db: SqliteHandle, query: string) => {
      const result = executeMirrorRequest(db, {
        plan: plan(query),
        kind: 'artlist',
        maxRecords: 10,
        sort: 'dateDesc',
        window: { startDatetime: at('1100'), endDatetime: at('1100') },
      });
      if (result.outcome !== 'answered') throw new Error(result.outcome);
      return resultOf(result, 'artlist').result.articles;
    };
    try {
      await seedGkgRows(old, [
        gkgRow({ ...base, url, themes: 'A-B', title: 'Early-warning' }),
        gkgRow({ ...base, url: 'https://www.example.com/2', themes: 'A B' }),
        gkgRow({ ...base, url: 'broken', themes: 'A--B' }),
      ]);
      const before = await old.raw();
      seedGkgBothFeeds(before, [at('1100')]);
      const rank = score(before);
      expect(rank).toBeDefined();
      await old.close();
      const db = await upgraded.raw();
      expect(upgrades).toBe(1);
      expect(score(db)).toEqual(rank);
      expect(articles(db, 'domain:example.com')).toHaveLength(3);
      expect(articles(db, 'domainis:example.com')).toHaveLength(2);
      for (const query of [
        'domain:news.example.com',
        'domainis:news.example.com',
        '(domainis:news.example.com OR theme:A) -theme:B',
        'theme:A-B',
      ]) {
        expect(articles(db, query)).toMatchObject([
          { url, domain: 'news.example.com', sourcecountry: 'India' },
        ]);
      }
      expect(articles(db, 'theme:A--B')).toMatchObject([{ url: 'broken' }]);
      await upgraded.applyBatch(
        [gkgRow({ ...base, url, domain: 'news.example.com', themes: 'A B' })],
        ['broken'],
      );
      await upgraded.close();
      const after = await reopened.raw();
      expect(upgrades).toBe(1);
      expect(articles(after, 'theme:A-B')).toEqual([]);
      expect(articles(after, 'theme:A--B')).toEqual([]);
      expect(articles(after, 'theme:A')).toHaveLength(2);
      expect(articles(after, 'domain:news.example.com')).toMatchObject([{ url }]);
      expect((await reopened.integrityCheck()).ok).toBe(true);
    } finally {
      await Promise.all([old.close(), upgraded.close(), reopened.close()]);
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('adds the (date, tone) index to a store built before it was declared', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'gkg-mirror-upgrade-'));
    const path = join(dir, 'gkg-mirror.db');
    const indexNames = (handle: SqliteHandle) =>
      handle
        .prepare<{ name: string }>(`SELECT name FROM pragma_index_list('gkg_articles')`)
        .all()
        .map((row) => row.name);
    try {
      const spec = buildGkgMirrorStoreSpec(path, () => {
        throw new Error('Creating an empty store should not signal an upgrade');
      });
      const before = sqliteMirrorStore({
        ...spec,
        indexes: (spec.indexes ?? []).filter((index) => index.columns.join(',') !== 'date,tone'),
      });
      await seedGkgRows(before, [
        gkgRow({ url: 'u/1', date: at('1100'), domain: 'a.com', themes: 'X1', tone: -1.5 }),
        gkgRow({ url: 'u/2', date: at('1100'), domain: 'a.com', themes: 'X1', tone: 2.5 }),
      ]);
      const old = await before.raw();
      seedGkgSlots(old, [
        { feed: 'english', slot: at('1100') },
        { feed: 'translation', slot: at('1100') },
      ]);
      expect(indexNames(old)).not.toContain('gkg_articles_date_tone_idx');
      await before.close();

      const after = sqliteMirrorStore(buildGkgMirrorStoreSpec(path));
      const handle = await after.raw();
      expect(indexNames(handle)).toContain('gkg_articles_date_tone_idx');
      const response = executeMirrorRequest(handle, {
        kind: 'tonechart',
        plan: plan('theme:X1'),
        window: { startDatetime: at('1100'), endDatetime: at('1100') },
      });
      expect(
        response.outcome === 'answered' &&
          response.answer.kind === 'tonechart' &&
          response.answer.result.map((b) => [b.bin, b.count]),
      ).toEqual([
        [-2, 1],
        [2, 1],
      ]);
      await after.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
