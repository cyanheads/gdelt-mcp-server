/**
 * @fileoverview GDELT 2.0 wire tests over ZIPs made from translated and English export rows.
 * @module tests/tools/search-events.tool.test
 */

import { readFileSync } from 'node:fs';
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gdeltSearchEvents as tool } from '@/mcp-server/tools/definitions/search-events.tool.js';
import { categoryCode, eventNames } from '@/services/events/cameo.js';
import {
  disposeEventService,
  eventWindow,
  initEventService,
} from '@/services/events/event-service.js';
import { buildGkgZip } from '../helpers/gkg-feed-fixtures.js';
import { contentText, displayedText, renderMarkdown, renderMicromark } from './markdown-render.js';

vi.mock('node:timers/promises', async (original) => ({
  ...(await original<typeof import('node:timers/promises')>()),
  setTimeout: vi.fn(async () => undefined),
}));

const rows = readFileSync(new URL('../fixtures/event-rows.tsv', import.meta.url), 'utf8')
  .trim()
  .split('\n');
const first = '20261227000000';
const second = '20261227001500';
const english = '.export.CSV.zip';
const translation = '.translation.export.CSV.zip';

function row(id: string, changes: Record<number, string> = {}, slot = first) {
  const values = rows[0]?.split('\t');
  if (!values) throw new Error('Missing fixture');
  return Object.assign(values, { 0: id, 59: slot }, changes).join('\t');
}

function zip(...lines: string[]) {
  return new Response(new Uint8Array(buildGkgZip(`${lines.join('\r\n')}\r\n`)));
}

const routes = new Map<string, () => Response>();
const request = vi.fn(
  async (url: unknown) =>
    routes.get(String(url).split('/').at(-1) ?? '')?.() ?? new Response(null, { status: 404 }),
);
function call(input: Record<string, unknown> = {}) {
  return runToolContract(tool, { country: ['Sudan', 'ET'], ...input } as Parameters<
    typeof tool.handler
  >[0]);
}
function checkText(result: Awaited<ReturnType<typeof call>>, ...values: string[]) {
  const text = contentText(result);
  for (const html of [renderMicromark(text), renderMarkdown(text, { gfmAutolinks: false })]) {
    const shown = displayedText(html);
    for (const value of values) expect(shown).toContain(value);
    expect(html).not.toContain('<script>');
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-27T00:21:00Z'));
  vi.stubGlobal('fetch', request);
  initEventService(60000);
  routes.set(
    'lastupdate.txt',
    () => new Response(`123 abc http://data.gdeltproject.org/gdeltv2/${second}${english}\n`),
  );
  routes.set(
    'lastupdate-translation.txt',
    () => new Response(`123 abc http://data.gdeltproject.org/gdeltv2/${first}${translation}\n`),
  );
  routes.set(first + translation, () =>
    zip(row('5', { 52: 'Gedaref', 58: '-2177' }), row('6', { 52: 'Baghdad', 53: 'IZ' })),
  );
  routes.set(first + english, () =>
    zip(
      row('3', { 6: '', 16: 'SuDanese', 52: 'Al-Qadarif', 58: '-2177' }),
      row('4', { 26: '161', 28: '16', 31: '12', 52: 'Gallabat', 53: 'ET', 58: '-2177' }),
    ),
  );
  routes.set(second + english, () =>
    zip(row('7', { 26: '010', 28: '01', 29: '1', 52: 'Gallabat', 58: '2' }, second)),
  );
});
afterEach(() => {
  disposeEventService();
  request.mockReset();
  routes.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('gdelt_search_events', () => {
  it('keeps the two publication boundaries, separates action country from actor affiliation, and groups aliases before paging', async () => {
    const result = await call({ eventType: 'Material_Conflict', limit: 1 });
    expect(result.structuredContent).toMatchObject({
      countries: [
        { code: 'SU', name: 'Sudan' },
        { code: 'ET', name: 'Ethiopia' },
      ],
      startDate: '2026-12-27',
      endDate: '2026-12-27',
      totalEvents: 3,
      totalPlaces: 2,
      events: [
        {
          id: '4',
          country: 'ET',
          eventCode: '161',
          eventName: 'Reduce or break diplomatic relations',
          mentions: 12,
        },
      ],
      places: [{ country: 'SU', featureId: '-2177', count: 2 }],
      days: [{ date: '2026-12-27', count: 3, partial: true }],
      partial: true,
      coverage: [
        {
          feed: 'english',
          filesRead: 2,
          newestSlot: second,
          publishedThrough: second,
          gaps: [{ startSlot: '20261227003000', reason: 'unpublished' }],
        },
        {
          feed: 'translation',
          filesRead: 1,
          newestSlot: first,
          gaps: [{ startSlot: second, reason: 'unpublished' }],
        },
      ],
      nextOffset: 1,
    });
    checkText(
      result,
      '3 events',
      '2 places',
      'Reduce or break diplomatic relations',
      'Next offset: 1',
      'feature -2177',
      second,
      first,
      'unpublished',
      'first update only',
      'repeat an incident',
    );
    expect(request).toHaveBeenCalledTimes(5);
    for (const [offset, id] of [
      [1, '3'],
      [2, '5'],
    ] as const) {
      const page = await call({ eventType: 4, limit: 1, offset });
      expect(page.structuredContent).toMatchObject({ events: [{ id }], offset, totalEvents: 3 });
      if (offset === 2) {
        expect(page.structuredContent).toMatchObject({ places: [] });
        expect(page.structuredContent).not.toHaveProperty('nextOffset');
      }
    }
    expect(request).toHaveBeenCalledTimes(9);
    const past = await call({ eventType: '4', offset: 3 });
    expect(past.structuredContent).toMatchObject({ events: [], places: [], totalEvents: 3 });
    checkText(past, 'past both lists');
  });
  it('combines fields on either actor and distinguishes roots from classes and full codes', async () => {
    expect((await call({ eventType: 'FIGHT' })).structuredContent).toMatchObject({
      totalEvents: 2,
    });
    const result = await call({ eventType: 19, actor: 'SuDaN', place: 'aL-QAD' });
    expect(result.structuredContent).toMatchObject({
      totalEvents: 1,
      events: [{ id: '3', actor2: 'SuDanese', rootCode: '19' }],
    });
    checkText(result, 'Actor 1: unknown', 'Actor 2: SuDanese', 'Al-Qadarif', 'root 19');
    for (const eventType of ['01', 1, 'make public statement']) {
      const r = await call({ country: 'su', eventType });
      expect(r.structuredContent).toMatchObject({
        events: [{ id: '7', eventCode: '010', rootCode: '01', quadClass: '1' }],
      });
      checkText(r, 'CAMEO 010', 'root 01', 'class 1');
    }
    expect(eventNames.size).toBe(316);
    for (const [code, name] of eventNames)
      if (code.length === 2) expect(categoryCode(name)).toBe(code);
  });
  it('retains sparse geography, unknown event codes, real zeroes and Markdown literals on each surface', async () => {
    routes.set(first + english, () =>
      zip(
        row('101', {
          6: '[x](y) *b* <script>',
          26: '9999',
          30: '0',
          31: '',
          34: '',
          52: '',
          56: '',
          57: '0',
          58: '',
          60: '',
        }),
        row('102', { 52: 'Z', 58: '', 60: 'https://example.org/q(a)?a=1&b=2' }),
      ),
    );
    const result = await call({ country: 'SU', eventType: '19' });
    expect(result.structuredContent).toMatchObject({
      totalPlaces: 3,
      events: [
        { id: '5' },
        { id: '102' },
        { id: '101', goldstein: 0, longitude: 0, eventCode: '9999' },
      ],
    });
    const data = JSON.parse(JSON.stringify(result.structuredContent));
    for (const key of [
      'latitude',
      'place',
      'actor2',
      'mentions',
      'tone',
      'sourceUrl',
      'eventName',
      'featureId',
    ])
      expect(data.events[2]).not.toHaveProperty(key);
    checkText(
      result,
      '[x](y) *b* <script>',
      'lon 0',
      'CAMEO 9999 · unknown',
      'Mentions unknown',
      'Goldstein 0',
      'tone unknown',
    );
    expect(renderMicromark(contentText(result))).toContain(
      'href="https://example.org/q(a)?a=1&amp;b=2"',
    );
  });
  it('distinguishes exact country codes, multiple names, clamping and zero matches', async () => {
    const result = await call({
      country: ['South Sudan', 'Serbia', 'AU', 'Australia', 'YI'],
      limit: 101,
    });
    expect(result.structuredContent).toMatchObject({
      countries: [
        { code: 'OD', name: 'South Sudan' },
        { code: 'RI', name: 'Serbia' },
        { code: 'RB', name: 'Serbia' },
        { code: 'AU', name: 'Austria' },
        { code: 'AS', name: 'Australia' },
        { code: 'YI', name: 'Serbia and Montenegro' },
      ],
      limit: 100,
      limitClamp: { requested: 101, applied: 100 },
      events: [],
      places: [],
      totalEvents: 0,
    });
    checkText(result, 'No matching records', '101', '100', 'Austria (AU), Australia (AS)');
    expect((await call({ country: 'RB' })).structuredContent).toMatchObject({
      countries: [{ code: 'RB', name: 'Serbia' }],
    });
  });
  it.each([
    ['CN', 'CN', 'Comoros'],
    ['ps', 'PS', 'Palau'],
    ['KR', 'KR', 'Kiribati'],
    ['OC', 'OC', 'Oceans'],
  ])('names the country behind the code %s, even with no match', async (country, code, name) => {
    const result = await call({ country });
    expect(result.structuredContent).toMatchObject({ countries: [{ code, name }], totalEvents: 0 });
    checkText(result, `${name} (${code})`);
  });
  it.each([
    ['Congo', 'CF,CG'],
    ['Republic of the Congo', 'CF'],
    ['Congo-Brazzaville', 'CF'],
    ['DR Congo', 'CG'],
    ['Democratic Republic of Congo', 'CG'],
    ['Palestine', 'GZ,WE'],
    ['Gaza', 'GZ'],
    ['Burma', 'BM'],
    ['U.S.', 'US'],
    ['U.K.', 'UK'],
    ['Great Britain', 'UK'],
    ['The Netherlands', 'NL'],
    ['The Gambia', 'GA'],
    ['Timor Leste', 'TT'],
    ['Timor-Leste', 'TT'],
    ['Cote d’Ivoire', 'IV'],
    ["Côte d'Ivoire", 'IV'],
    ['Trinidad & Tobago', 'TD'],
    ['St. Lucia', 'ST'],
    ['ST', 'ST'],
    ['Falkland Islands', 'FK'],
    ['Cabo Verde', 'CV'],
    ['Republic of Korea', 'KS'],
    ['Russian Federation', 'RS'],
    ['Türkiye', 'TU'],
    ['Serbia', 'RI,RB'],
  ])('reads the written form %s as %s', async (country, codes) => {
    const result = await call({ country });
    const { countries } = result.structuredContent as { countries: { code: string }[] };
    expect(countries.map((c) => c.code).join()).toBe(codes);
  });
  it.each([
    [{ country: 'Gaza Strip' }, 'files most Gaza reports under Israel', true],
    [{ country: ['Israel', 'Gaza Strip'], place: 'gaza' }, 'files most Gaza reports', false],
    [{ country: 'DRC' }, 'name only "Congo" are filed under CF', true],
    [{ country: 'Congo' }, 'name only "Congo"', false],
    [{ country: 'Sudan' }, 'filed under', false],
  ])('says where GDELT files the reports %j misses', async (input, text, present) => {
    const result = await call(input);
    const { notice } = result.structuredContent as { notice: string };
    if (present) {
      expect(notice).toContain(text);
      checkText(result, text);
    } else expect(notice).not.toContain(text);
  });
  it('keeps a country centroid and earlier event date across gaps, separating unread days from zero', async () => {
    routes.set(`20150218221500${english}`, () => zip(rows[1] ?? ''));
    routes.set(`20150219000000${translation}`, () => zip(row('8', { 53: 'UK' }, '20150219000000')));
    const result = await call({ startDate: '2015-02-18', endDate: '2015-02-20' });
    expect(result.structuredContent).toMatchObject({
      events: [
        {
          id: '410402665',
          dateAdded: '20150218221500',
          eventDate: '2015-02-11',
          precision: 'country',
          latitude: 15,
          longitude: 30,
        },
      ],
      days: [{ count: 1 }, { count: 0 }, { count: null }],
    });
    checkText(
      result,
      '2015-02-11',
      '20150218221500',
      'country',
      'lat 15',
      'lon 30',
      '2015-02-19: 0',
      '2015-02-20: unread',
      'missing',
    );
    expect(eventWindow('2024-02-23', '2024-03-04')).toEqual({
      startDate: '2024-02-23',
      endDate: '2024-02-29',
      remainingRange: { startDate: '2024-03-01', endDate: '2024-03-04' },
    });
  });
  it('rejects a whole malformed file, classifies a failed download, and recognizes missing manifests', async () => {
    routes.set(first + english, () => zip(row('1'), 'bad'));
    routes.set(second + english, () => new Response('forbidden', { status: 403 }));
    routes.delete('lastupdate-translation.txt');
    const result = await call();
    expect(result.structuredContent).toMatchObject({
      totalEvents: 1,
      coverage: [
        {
          filesRead: 0,
          gaps: [{ reason: 'invalid' }, { reason: 'unavailable' }, { reason: 'unpublished' }],
        },
        { filesRead: 1, gaps: [{ reason: 'unknown' }] },
      ],
    });
    checkText(result, 'invalid', 'unavailable', 'unpublished', 'unknown');
  });
  it('rejects wholly unusable feeds and surfaces both affected slots', async () => {
    routes.delete(first + english);
    routes.set(second + english, () => new Response('corrupt'));
    routes.set(first + translation, () => zip(row('1', {}, second)));
    const result = await call();
    expect(result.structuredContent).toMatchObject({
      error: {
        data: {
          reason: 'events_unavailable',
          recovery: { hint: expect.stringContaining('Retry later') },
        },
      },
    });
    checkText(result, 'events_unavailable', 'Retry later', 'invalid', first, second, 'missing');
  });
  it.each([
    [{ country: ['Sudan', 'SD'] }, 'unknown_country', 'China is CH'],
    [{ country: 'Korea' }, 'unknown_country', 'South Korea'],
    [{ country: 'Sudan中' }, 'unknown_country', 'FIPS'],
    [{ eventType: '190' }, 'unknown_event_type', 'fight'],
    [{ startDate: '2015-02-17' }, 'invalid_date_range', '2015-02-18'],
    [{ endDate: '2026-12-28' }, 'invalid_date_range', '2015-02-18'],
    [{ startDate: '2026-12-26', endDate: '2026-12-25' }, 'invalid_date_range', '2015-02-18'],
  ] as const)('rejects %j before downloading', async (input, reason, hint) => {
    const r = await call(input);
    expect(r.structuredContent).toMatchObject({
      error: { data: { reason, recovery: { hint: expect.stringContaining(hint) } } },
    });
    checkText(r, reason, hint);
    expect(request).not.toHaveBeenCalled();
  });
  it('rejects malformed dates and page inputs', () => {
    for (const bad of [
      { country: [] },
      { country: [''] },
      { limit: 0 },
      { offset: -1 },
      { endDate: '2026-02-29' },
    ])
      expect(tool.input.safeParse({ country: 'SU', ...bad }).success).toBe(false);
  });
  it('returns the remaining date range and discloses slots the scan deadline prevented reading', async () => {
    const cutoff = new AbortController();
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    const timer = vi
      .spyOn(AbortSignal, 'timeout')
      .mockImplementation((ms) => (ms === 40_000 ? cutoff.signal : timeout(ms)));
    const slot = '20261220000000';
    // Hold all other workers until the first usable file is counted.
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      if (url.endsWith('.txt')) return request(url);
      if (url.endsWith(slot + english)) return zip(row('1', {}, slot));
      if (url.endsWith('20261220023000.export.CSV.zip')) cutoff.abort();
      init.signal?.throwIfAborted();
      return new Promise((_resolve, reject) =>
        init.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true }),
      );
    });
    try {
      const result = await call({ startDate: '2026-12-20', endDate: '2026-12-27' });
      expect(result.structuredContent).toMatchObject({
        startDate: '2026-12-20',
        endDate: '2026-12-26',
        remainingRange: { startDate: '2026-12-27', endDate: '2026-12-27' },
        totalEvents: 1,
        partial: true,
      });
      checkText(result, '2026-12-27–2026-12-27', 'deadline', 'unread');
    } finally {
      timer.mockRestore();
    }
  });
  it('names an overrun of the whole budget and how to get an answer', async () => {
    const budget = new AbortController();
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    const timer = vi
      .spyOn(AbortSignal, 'timeout')
      .mockImplementation((ms) => (ms === 55_000 ? budget.signal : timeout(ms)));
    routes.set(second + english, () => {
      budget.abort(new DOMException('The operation timed out.', 'TimeoutError'));
      return zip(row('7', {}, second));
    });
    try {
      const result = await call();
      expect(result.structuredContent).toMatchObject({
        error: {
          data: {
            reason: 'events_timeout',
            retryable: true,
            recovery: { hint: expect.stringContaining('fewer days') },
          },
        },
      });
      checkText(result, 'events_timeout', 'fewer days');
    } finally {
      timer.mockRestore();
    }
    routes.delete(second + english);
    expect((await call()).isError).toBeFalsy();
  });
  it('retries one transient outage, counts the successful retry only once and preserves a permanent failure', async () => {
    let attempts = 0;
    let failed = 0;
    routes.set(first + english, () =>
      ++attempts === 1 ? new Response(null, { status: 503 }) : zip(row('80')),
    );
    routes.set(second + english, () => {
      failed++;
      throw new TypeError('request failed');
    });
    const result = await call();
    expect(attempts).toBe(2);
    expect(failed).toBe(2);
    expect(result.structuredContent).toMatchObject({
      totalEvents: 2,
      coverage: [
        { filesRead: 1, gaps: [{ reason: 'unavailable' }, { reason: 'unpublished' }] },
        { filesRead: 1 },
      ],
    });
  });
  it('pages at the cap, returning all records tied on mentions without overlap', async () => {
    routes.set(first + english, () =>
      zip(...Array.from({ length: 101 }, (_, i) => row(String(i + 10)))),
    );
    const result = await call({ limit: 100 });
    expect(result.structuredContent).toMatchObject({
      totalEvents: 103,
      nextOffset: 100,
      events: expect.arrayContaining([expect.objectContaining({ id: '107' })]),
    });
    const last = await call({ limit: 100, offset: 100 });
    expect(last.structuredContent).toMatchObject({
      events: [{ id: '108' }, { id: '109' }, { id: '110' }],
      places: [],
    });
  });
  it('bounds simultaneous callers, propagates cancellation and releases capacity', async () => {
    const controller = new AbortController();
    const input = tool.input.parse({ country: 'SU', endDate: '2025-01-01' });
    const ctx = createMockContext({ errors: tool.errors, signal: controller.signal });
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener('abort', () => reject(init.signal?.reason), {
              once: true,
            });
          }),
      ),
    );
    const pending = Promise.allSettled([tool.handler(input, ctx), tool.handler(input, ctx)]);
    try {
      const busy = await call();
      expect(busy.structuredContent).toMatchObject({
        error: {
          data: {
            reason: 'events_busy',
            recovery: { hint: expect.stringContaining('Wait for a scan') },
          },
        },
      });
      checkText(busy, 'events_busy', 'Wait for a scan');
      expect(fetch).toHaveBeenCalledTimes(40);
    } finally {
      controller.abort();
    }
    expect(await pending).toMatchObject([
      { status: 'rejected', reason: controller.signal.reason },
      { status: 'rejected', reason: controller.signal.reason },
    ]);
    vi.stubGlobal('fetch', request);
    expect((await call()).isError).toBeFalsy();
  });
});
