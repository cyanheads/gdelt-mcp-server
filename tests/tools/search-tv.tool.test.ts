/**
 * @fileoverview Tests for gdelt_search_tv tool.
 * @module tests/tools/search-tv.tool.test
 */

import { JsonRpcErrorCode, requestCancelled } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, getEnrichment, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { gdeltSearchTv } from '@/mcp-server/tools/definitions/search-tv.tool.js';
import * as gdeltFetchModule from '@/services/gdelt/gdelt-fetch.js';
import * as tvServiceModule from '@/services/gdelt/gdelt-tv-service.js';
import { recordedTvAnswer, replayTvExchanges } from '../helpers/tv-answer-replay.js';
import { contentText, literalHtml, renderMarkdown } from './markdown-render.js';
import { CNN_RANGE, expectNotice, freezeClock } from './station-range-fixtures.js';

const TV_RESULT = {
  series: [
    {
      station: 'CNN',
      stationName: 'CNN',
      data: [
        { date: '2024-01-01', value: 0.5 },
        { date: '2024-01-02', value: 0.8 },
      ],
    },
  ],
  dateResolution: 'day' as const,
  normalized: true,
};

describe('gdeltSearchTv', () => {
  it('keeps a present station ID in both response surfaces when combined is true', async () => {
    vi.spyOn(tvServiceModule, 'getGdeltTvService').mockReturnValue({
      searchTv: vi.fn().mockResolvedValue(TV_RESULT),
    } as unknown as tvServiceModule.GdeltTvService);
    const result = await runToolContract(gdeltSearchTv, { query: 'storm', combined: true });
    expect(result.structuredContent).toMatchObject({
      series: [{ station: 'CNN', stationName: 'CNN' }],
    });
    expect(contentText(result)).toContain('### CNN (CNN)');
  });

  it('renders exact Combined point and peak values across count pages', async () => {
    const searchTv = vi.fn().mockResolvedValue({
      series: [
        {
          stationName: 'Combined',
          data: [
            { date: '2020-01-30T12:00:00Z', value: 0.2837 },
            { date: '2020-01-31T12:00:00Z', value: 0.19291234 },
          ],
        },
      ],
      dateResolution: 'day',
      normalized: true,
    });
    vi.spyOn(tvServiceModule, 'getGdeltTvService').mockReturnValue({
      searchTv,
    } as unknown as tvServiceModule.GdeltTvService);
    const first = await runToolContract(gdeltSearchTv, {
      query: 'climate market:"National"',
      combined: true,
      limit: 1,
    });
    expect(first.isError).toBeFalsy();
    expect(first.structuredContent).toMatchObject({
      series: [{ data: [{ date: '2020-01-30T12:00:00Z', value: 0.2837 }] }],
      nextOffset: 1,
    });
    expect(contentText(first)).toContain('- 2020-01-30T12:00:00Z: 0.2837');
    expect(contentText(first)).toContain('Page peak: 0.2837 at 2020-01-30T12:00:00Z');
    const second = await runToolContract(gdeltSearchTv, {
      query: 'climate market:"National"',
      combined: true,
      limit: 1,
      offset: 1,
    });
    expect(second.structuredContent).toMatchObject({
      series: [{ data: [{ date: '2020-01-31T12:00:00Z', value: 0.19291234 }] }],
    });
    expect(contentText(second)).toContain('- 2020-01-31T12:00:00Z: 0.19291234');
    expect(contentText(second)).toContain('Page peak: 0.19291234 at 2020-01-31T12:00:00Z');
    expect(searchTv).toHaveBeenCalledTimes(2);
  });
  it.each([true, false])(
    'renders pooled Combined coverage with normalize=%s without unresolved station notices',
    async (normalize) => {
      const searchTv = vi.fn().mockResolvedValue({
        series: [
          {
            stationName: 'Combined',
            data: [
              { date: '2020-01-30T12:00:00Z', value: 0.1987 },
              { date: '2020-01-31T12:00:00Z', value: 0.1929 },
            ],
          },
        ],
        dateResolution: 'day',
        normalized: normalize,
      });
      vi.spyOn(tvServiceModule, 'getGdeltTvService').mockReturnValue({
        searchTv,
      } as unknown as tvServiceModule.GdeltTvService);
      const response = await runToolContract(gdeltSearchTv, {
        query: '"climate change" market:"National"',
        combined: true,
        normalize,
        smoothing: 30,
        limit: 1,
      });
      expect(response.isError).toBeFalsy();
      expect(searchTv).toHaveBeenCalledWith(
        expect.objectContaining({ combined: true, normalize, smoothing: 30 }),
        expect.anything(),
      );
      expect(response.structuredContent).toMatchObject({
        combined: true,
        dateResolution: 'day',
        normalized: normalize,
        totalPoints: 2,
        nextOffset: 1,
        series: [
          { stationName: 'Combined', data: [{ date: '2020-01-30T12:00:00Z', value: 0.1987 }] },
        ],
      });
      expect(contentText(response)).toContain('### Combined\n');
      expect(contentText(response)).toContain('**Combined:** true');
      expect(contentText(response)).not.toContain('no station ID');
      expect(contentText(response)).not.toContain('could not be resolved');
      expect(contentText(response)).toContain('peaks may lag');
      expect(contentText(response)).toContain('**Next offset:** 1');
    },
  );

  beforeEach(() => {
    vi.spyOn(tvServiceModule, 'getGdeltTvService').mockReturnValue({
      searchTv: vi.fn().mockResolvedValue(TV_RESULT),
    } as unknown as tvServiceModule.GdeltTvService);
  });

  it('returns TV coverage series', async () => {
    const ctx = createMockContext({ errors: gdeltSearchTv.errors });
    const input = gdeltSearchTv.input.parse({ query: 'vaccine' });
    const result = await gdeltSearchTv.handler(input, ctx);
    expect(result.series).toHaveLength(1);
    expect(result.series[0]?.station).toBe('CNN');
    expect(result.normalized).toBe(true);
  });

  it('populates enrichment with query echo and station count', async () => {
    const ctx = createMockContext({ errors: gdeltSearchTv.errors });
    const input = gdeltSearchTv.input.parse({ query: 'vaccine' });
    await gdeltSearchTv.handler(input, ctx);
    const enrichment = getEnrichment(ctx);
    expect(enrichment.effectiveQuery).toBe('vaccine');
    expect(enrichment.totalCount).toBe(1);
  });

  it('passes stations filter to the service', async () => {
    const svc = {
      searchTv: vi.fn().mockResolvedValue(TV_RESULT),
    } as unknown as tvServiceModule.GdeltTvService;
    vi.spyOn(tvServiceModule, 'getGdeltTvService').mockReturnValue(svc);

    const ctx = createMockContext({ errors: gdeltSearchTv.errors });
    const input = gdeltSearchTv.input.parse({ query: 'test', stations: ['CNN', 'FOXNEWS'] });
    await gdeltSearchTv.handler(input, ctx);
    expect(svc.searchTv).toHaveBeenCalledWith(
      expect.objectContaining({ stations: ['CNN', 'FOXNEWS'] }),
      ctx,
    );
  });

  it('preserves selector-only and explicitly empty station requests', async () => {
    const svc = {
      searchTv: vi.fn().mockResolvedValue(TV_RESULT),
    } as unknown as tvServiceModule.GdeltTvService;
    vi.spyOn(tvServiceModule, 'getGdeltTvService').mockReturnValue(svc);

    const ctx = createMockContext({ errors: gdeltSearchTv.errors });
    const input = gdeltSearchTv.input.parse({ query: 'vaccine station:CNN', stations: [] });
    await gdeltSearchTv.handler(input, ctx);
    expect(svc.searchTv).toHaveBeenCalledWith(
      expect.not.objectContaining({ stations: expect.anything() }),
      ctx,
    );
  });

  it('passes the selected TV date resolution to the service', async () => {
    const svc = {
      searchTv: vi.fn().mockResolvedValue({ ...TV_RESULT, dateResolution: 'week' }),
    } as unknown as tvServiceModule.GdeltTvService;
    vi.spyOn(tvServiceModule, 'getGdeltTvService').mockReturnValue(svc);

    const ctx = createMockContext({ errors: gdeltSearchTv.errors });
    const input = gdeltSearchTv.input.parse({ query: 'test', dateres: 'week' });
    const result = await gdeltSearchTv.handler(input, ctx);
    expect(svc.searchTv).toHaveBeenCalledWith(expect.objectContaining({ dateres: 'week' }), ctx);
    expect(result.dateResolution).toBe('week');
  });

  /**
   * The service hands back what a `{}` answer normalizes to — no series, nothing to derive a
   * resolution or time range from — unless the caller pinned `dateres`.
   */
  describe('zero-match answer', () => {
    const EMPTY_RESULT = { series: [], normalized: true };

    function mockSearch(result: unknown) {
      vi.spyOn(tvServiceModule, 'getGdeltTvService').mockReturnValue({
        searchTv: vi.fn().mockResolvedValue(result),
        stationRanges: vi.fn().mockResolvedValue(CNN_RANGE),
      } as unknown as tvServiceModule.GdeltTvService);
    }

    it('returns an empty page with echoes and a notice, omitting derived values', async () => {
      mockSearch(EMPTY_RESULT);
      const result = await runToolContract(gdeltSearchTv, {
        query: 'zqxwvjkplmq',
        stations: ['CNN'],
        timespan: '1y',
      });
      expect(result.isError).toBeFalsy();
      expect(result.structuredContent).toEqual({
        combined: false,
        series: [],
        normalized: true,
        totalPoints: 0,
        offset: 0,
        limit: 500,
        effectiveQuery: 'zqxwvjkplmq',
        totalCount: 0,
        notice: expect.stringMatching(
          /No TV coverage for "zqxwvjkplmq"\. Timespan "1y" resolved to \d{4}-\d{2}-\d{2} – \d{4}-\d{2}-\d{2}\..*gdelt_list_tv_stations/,
        ),
      });
    });

    it('treats station series that carry no points as empty', async () => {
      mockSearch({ series: [{ station: 'CNN', stationName: 'CNN', data: [] }], normalized: true });
      const result = await runToolContract(gdeltSearchTv, { query: 'x', stations: ['CNN'] });
      expect(result.structuredContent).toMatchObject({
        series: [],
        totalPoints: 0,
        totalCount: 0,
        notice: expect.any(String),
      });
    });

    it('keeps a caller-pinned dateres as dateResolution', async () => {
      mockSearch({ ...EMPTY_RESULT, dateResolution: 'week' });
      const result = await runToolContract(gdeltSearchTv, {
        query: 'x',
        stations: ['CNN'],
        dateres: 'week',
      });
      expect(result.structuredContent).toMatchObject({ dateResolution: 'week' });
      expect(result.structuredContent).not.toHaveProperty('timeRange');
    });

    it('never turns an empty timeline into offset_out_of_range, and omits nextOffset', async () => {
      mockSearch(EMPTY_RESULT);
      const result = await runToolContract(gdeltSearchTv, {
        query: 'x',
        stations: ['CNN'],
        offset: 40,
      });
      expect(result.isError).toBeFalsy();
      expect(result.structuredContent).toMatchObject({ offset: 40, totalPoints: 0 });
      expect(result.structuredContent).not.toHaveProperty('nextOffset');
    });

    it('renders a coherent empty body — no blank range, no 1–0 page, no peak', async () => {
      mockSearch(EMPTY_RESULT);
      const result = await runToolContract(gdeltSearchTv, { query: 'x', stations: ['CNN'] });
      const text = result.content.map((b) => (b as { text?: string }).text ?? '').join('\n');
      expect(text).not.toContain('Time Range');
      expect(text).not.toContain('Date Resolution');
      expect(text).not.toMatch(/Points 1–0/);
      expect(text).not.toContain('Peak');
      expect(text).toContain('**Points:** 0 of 0');
    });

    it('no longer declares a no_tv_coverage contract entry', () => {
      expect(gdeltSearchTv.errors?.map((e) => e.reason)).not.toContain('no_tv_coverage');
    });

    it('describes the empty case on the notice field', () => {
      expect(gdeltSearchTv.enrichment?.notice?.description).not.toMatch(
        /Absent on successful responses/,
      );
    });
  });

  /**
   * An empty answer for selected stations names each one whose monitoring range the window
   * misses, right after the resolved-timespan sentence; the sentence itself is tabled in
   * station-ids.test.ts. The catalog is consulted only when that sentence can be built.
   */
  describe('selected stations outside the window', () => {
    const EMPTY = { series: [], normalized: true };
    const TAIL =
      'Archive coverage varies by station — verify monitoring dates with gdelt_list_tv_stations and choose a matching window, or broaden the query.';

    function mockService(result: unknown) {
      const svc = {
        searchTv: vi.fn().mockResolvedValue(result),
        stationRanges: vi.fn().mockResolvedValue(CNN_RANGE),
      };
      vi.spyOn(tvServiceModule, 'getGdeltTvService').mockReturnValue(
        svc as unknown as tvServiceModule.GdeltTvService,
      );
      return svc;
    }

    it('names a range the resolved timespan starts after, looked up once from the call start', async () => {
      freezeClock();
      const svc = mockService(EMPTY);
      // The main request takes time; the catalog wait still counts from the call's start.
      svc.searchTv.mockImplementation(async () => {
        vi.setSystemTime(new Date('2026-11-10T12:00:30Z'));
        return EMPTY;
      });
      const result = await runToolContract(gdeltSearchTv, {
        query: 'inflation',
        stations: [' cnn '],
        timespan: '6m',
      });
      expectNotice(
        result,
        `No TV coverage for "inflation". Timespan "6m" resolved to 2026-05-10 – 2026-11-10. CNN was monitored 2009-07-02 – 2024-10-10; the window starts after that range ends. Set startDatetime and endDatetime inside that range to search that station. ${TAIL}`,
      );
      expect(svc.stationRanges).toHaveBeenCalledTimes(1);
      expect(svc.stationRanges).toHaveBeenCalledWith(
        expect.anything(),
        Date.parse('2026-11-10T12:00:00Z'),
      );
    });

    it('names no range for a station active when the catalog was read', async () => {
      freezeClock();
      const svc = mockService(EMPTY);
      svc.stationRanges.mockResolvedValue(
        new Map([
          [
            'CNN',
            { stationId: 'CNN', startDate: '2009-07-02', endDate: '2024-10-10', isActive: true },
          ],
        ]),
      );
      const result = await runToolContract(gdeltSearchTv, {
        query: 'inflation',
        stations: ['CNN'],
        timespan: '6m',
      });
      expectNotice(
        result,
        `No TV coverage for "inflation". Timespan "6m" resolved to 2026-05-10 – 2026-11-10. ${TAIL}`,
      );
      expect(svc.stationRanges).toHaveBeenCalledTimes(1);
    });

    it('names a range an explicit window ends before', async () => {
      mockService(EMPTY);
      const result = await runToolContract(gdeltSearchTv, {
        query: 'x',
        stations: ['CNN'],
        startDatetime: '20080101000000',
        endDatetime: '20080201000000',
      });
      expectNotice(
        result,
        `No TV coverage for "x". CNN was monitored 2009-07-02 – 2024-10-10; the window ends before that range starts. Set startDatetime and endDatetime inside that range to search that station. ${TAIL}`,
      );
    });

    it('keeps the notice as it was when the catalog is unavailable to the call', async () => {
      freezeClock();
      const svc = mockService(EMPTY);
      svc.stationRanges.mockResolvedValue(undefined);
      const result = await runToolContract(gdeltSearchTv, {
        query: 'x',
        stations: ['CNN'],
        timespan: '6m',
      });
      expectNotice(
        result,
        `No TV coverage for "x". Timespan "6m" resolved to 2026-05-10 – 2026-11-10. ${TAIL}`,
      );
      expect(svc.stationRanges).toHaveBeenCalledTimes(1);
    });

    it.each<[string, Record<string, unknown>, unknown]>([
      ['no window is known', { stations: ['CNN'] }, EMPTY],
      ['stations are selected only in query', { query: 'x station:CNN', timespan: '6m' }, EMPTY],
      ['coverage was returned', { stations: ['CNN'], timespan: '6m' }, TV_RESULT],
      [
        'the catalog already failed to load in this call',
        { stations: ['CNN'], timespan: '6m' },
        {
          series: [{ stationName: 'CNN', data: [] }],
          normalized: true,
          stationCatalogUnavailable: true,
        },
      ],
    ])('never consults the catalog when %s', async (_case, input, answer) => {
      const svc = mockService(answer);
      const result = await runToolContract(gdeltSearchTv, { query: 'x', ...input } as never);
      expect(result.isError).toBeFalsy();
      expect(svc.stationRanges).not.toHaveBeenCalled();
      expect(String((result.structuredContent as { notice?: string }).notice)).not.toContain(
        'was monitored',
      );
    });

    it('fails a call cancelled during the lookup as cancelled', async () => {
      const svc = mockService(EMPTY);
      svc.stationRanges.mockRejectedValue(requestCancelled('Request cancelled.'));
      const result = await runToolContract(gdeltSearchTv, {
        query: 'x',
        stations: ['CNN'],
        timespan: '6m',
      });
      expect(result).toMatchObject({
        isError: true,
        structuredContent: { error: { code: JsonRpcErrorCode.RequestCancelled } },
      });
    });
  });

  it('formats output with all required fields', () => {
    const output = {
      combined: false,
      dateResolution: 'day' as const,
      timeRange: { start: '2024-01-01', end: '2024-01-02' },
      series: TV_RESULT.series.map((s) => ({
        ...s,
        pointCount: 2,
        peak: { date: '2024-01-02', value: 0.8 },
      })),
      normalized: true,
      totalPoints: 2,
      offset: 0,
      limit: 500,
    };
    const blocks = gdeltSearchTv.format!(output);
    const text = (blocks[0] as { text: string }).text;
    expect(text).toContain('day');
    expect(text).toContain('2024-01-01');
    expect(text).toContain('2024-01-02');
    expect(text).toContain('Yes');
    expect(text).toContain('CNN');
    // Peak value is 0.8
    expect(text).toContain('Page peak: 0.8 at 2024-01-02');
    expect(text).toContain('2024-01-01: 0.5');
    expect(text).toContain('2024-01-02: 0.8');
    expect(text).toContain('Points 1–2 of 2');
  });

  describe('bounded point pages', () => {
    const PAGED_RESULT = {
      ...TV_RESULT,
      series: [
        {
          station: 'CNN',
          stationName: 'CNN',
          data: [
            { date: '2024-01-01', value: 1 },
            { date: '2024-01-02', value: 2 },
            { date: '2024-01-03', value: 3 },
          ],
        },
        {
          station: 'FOXNEWS',
          stationName: 'FOX News',
          data: [
            { date: '2024-01-01', value: 4 },
            { date: '2024-01-02', value: 5 },
            { date: '2024-01-03', value: 6 },
          ],
        },
      ],
    };

    beforeEach(() => {
      vi.spyOn(tvServiceModule, 'getGdeltTvService').mockReturnValue({
        searchTv: vi.fn().mockResolvedValue(PAGED_RESULT),
      } as unknown as tvServiceModule.GdeltTvService);
    });

    it('returns a deterministic page with the same points in structured output and text', async () => {
      const ctx = createMockContext({ errors: gdeltSearchTv.errors });
      const input = gdeltSearchTv.input.parse({ query: 'test', limit: 3 });
      const result = await gdeltSearchTv.handler(input, ctx);
      const returned = result.series.flatMap((series) =>
        series.data.map((point) => `${series.station}:${point.date}:${point.value}`),
      );
      expect(result).toMatchObject({ totalPoints: 6, offset: 0, limit: 3, nextOffset: 3 });
      expect(returned).toEqual(['CNN:2024-01-01:1', 'CNN:2024-01-02:2', 'FOXNEWS:2024-01-01:4']);

      const text = (gdeltSearchTv.format!(result)[0] as { text: string }).text;
      for (const point of returned) {
        const [, date, value] = point.split(':');
        expect(text).toContain(`${date}: ${value}`);
      }
      expect(text).toContain('Next offset:** 3');
    });

    it('retrieves a non-overlapping later page and omits nextOffset on the final page', async () => {
      const ctx = createMockContext({ errors: gdeltSearchTv.errors });
      const input = gdeltSearchTv.input.parse({ query: 'test', limit: 3, offset: 3 });
      const result = await gdeltSearchTv.handler(input, ctx);
      expect(result).toMatchObject({ totalPoints: 6, offset: 3, limit: 3 });
      expect(result.nextOffset).toBeUndefined();
      expect(
        result.series.flatMap((series) =>
          series.data.map((point) => `${series.station}:${point.date}:${point.value}`),
        ),
      ).toEqual(['CNN:2024-01-03:3', 'FOXNEWS:2024-01-02:5', 'FOXNEWS:2024-01-03:6']);
    });

    it('rejects an offset past the result with a recovery-bearing error', async () => {
      const ctx = createMockContext({ errors: gdeltSearchTv.errors });
      const input = gdeltSearchTv.input.parse({ query: 'test', offset: 6 });
      await expect(gdeltSearchTv.handler(input, ctx)).rejects.toMatchObject({
        data: {
          reason: 'offset_out_of_range',
          recovery: { hint: expect.stringMatching(/offset 0.*5/s) },
        },
      });
    });
  });

  /**
   * A limit above the 20,000-point page bound runs exactly as limit 20,000: the same
   * page, nextOffset, and `limit` output, plus a `limitClamp` disclosure on both surfaces.
   */
  describe('limit clamp', () => {
    // Two stations, each with 10,001 points: the capped page leaves two points.
    const LONG_RESULT = {
      ...TV_RESULT,
      series: ['CNN', 'FOXNEWS'].map((station, s) => ({
        station,
        stationName: station,
        data: Array.from({ length: 10001 }, (_, d) => ({
          date: new Date(Date.UTC(2023, 0, 1 + d)).toISOString().slice(0, 10),
          value: s + d / 1000,
        })),
      })),
    };

    const run = (limit: number, result: unknown = LONG_RESULT) => {
      vi.spyOn(tvServiceModule, 'getGdeltTvService').mockReturnValue({
        searchTv: vi.fn().mockResolvedValue(result),
      } as unknown as tvServiceModule.GdeltTvService);
      return runToolContract(gdeltSearchTv, { query: 'x', stations: ['CNN'], limit });
    };

    const points = (structured: unknown) =>
      (structured as { series: Array<{ data: unknown[] }> }).series.reduce(
        (n, s) => n + s.data.length,
        0,
      );

    it('runs larger limits exactly as limit 20000, disclosing the clamp', async () => {
      const atCap = await run(20000);
      expect(atCap.structuredContent).toMatchObject({ limit: 20000, nextOffset: 20000 });
      expect(points(atCap.structuredContent)).toBe(20000);
      expect(atCap.structuredContent).not.toHaveProperty('limitClamp');
      expect(contentText(atCap)).not.toContain('Limit clamped');

      for (const requested of [20001, 200000]) {
        const clamped = await run(requested);
        const { limitClamp, ...rest } = clamped.structuredContent as Record<string, unknown>;
        expect(limitClamp).toEqual({ parameter: 'limit', requested, applied: 20000 });
        expect(rest).toEqual(atCap.structuredContent);
        expect(contentText(clamped)).toContain(
          `**Limit clamped:** limit ${requested} → 20000 (per-call cap)`,
        );
        expect(contentText(clamped)).toContain('**Point page:** offset 0, limit 20000');
        expect(contentText(clamped)).toContain('**Next offset:** 20000');
      }
    });

    it('keeps the empty-result notice beside the clamp disclosure', async () => {
      const clamped = await run(20001, { series: [], normalized: true });
      expect(clamped.structuredContent).toMatchObject({
        series: [],
        limit: 20000,
        notice: expect.stringMatching(/No TV coverage for "x"/),
        limitClamp: { parameter: 'limit', requested: 20001, applied: 20000 },
      });
      expect(contentText(clamped)).toContain('No TV coverage for "x"');
      expect(contentText(clamped)).toContain(
        '**Limit clamped:** limit 20001 → 20000 (per-call cap)',
      );
    });
  });

  /** Station names reach the content[] headings as literal text; structuredContent stays raw. */
  describe('Markdown escaping at the content[] boundary', () => {
    it('renders plain upstream values byte-identically to the expected format()', () => {
      const blocks = gdeltSearchTv.format!({
        combined: false,
        dateResolution: 'day',
        timeRange: { start: '2024-01-15', end: '2024-01-16' },
        series: [
          {
            station: 'CNN',
            stationName: 'CNN',
            data: [
              { date: '2024-01-15', value: 0.5 },
              { date: '2024-01-16', value: 0.25 },
            ],
            pointCount: 3,
            peak: { date: '2024-01-17', value: 0.75 },
          },
        ],
        normalized: true,
        totalPoints: 3,
        offset: 0,
        limit: 2,
        nextOffset: 2,
      });
      expect((blocks[0] as { text: string }).text).toBe(
        '## GDELT TV News Coverage\n**Date Resolution:** day\n**Time Range:** 2024-01-15 to 2024-01-16\n' +
          '**Normalized:** Yes (% of airtime)\n**Combined:** false\n**Stations:** 1\n**Point page:** offset 0, limit 2\n' +
          '**Points 1–2 of 3**\n**Next offset:** 2\n\n### CNN (CNN)\n' +
          'Points in the whole series: 3 | Whole-series peak: 0.75 at 2024-01-17\n' +
          'Points on this page: 2 | Sum on this page: 0.75\n' +
          'Page peak: 0.5 at 2024-01-15\n- 2024-01-15: 0.5\n- 2024-01-16: 0.25',
      );
    });

    it('escapes station headings and leaves structuredContent raw', async () => {
      const series = [
        { station: 'KGO', stationName: 'KGO <b>', data: [{ date: '2024-01-15', value: 0.5 }] },
        { stationName: 'WABC *x*', data: [{ date: '2024-01-16', value: 0.25 }] },
      ];
      vi.spyOn(tvServiceModule, 'getGdeltTvService').mockReturnValue({
        searchTv: vi.fn().mockResolvedValue({ series, dateResolution: 'day', normalized: true }),
      } as unknown as tvServiceModule.GdeltTvService);
      const result = await runToolContract(gdeltSearchTv, { query: 'x', stations: ['KGO'] });
      expect((result.structuredContent as { series: unknown }).series).toEqual(
        series.map((s) => ({ ...s, pointCount: 1, peak: s.data[0] })),
      );
      const text = (result.content[0] as { text: string }).text;
      expect(text).toContain(String.raw`### KGO \<b> (KGO)`);
      expect(text).toContain(String.raw`### WABC \*x\* (no station ID)`);

      const html = renderMarkdown(contentText(result));
      expect(html).toContain(`<h3>${literalHtml('KGO <b> (KGO)')}</h3>`);
      expect(html).toContain(`<h3>${literalHtml('WABC *x* (no station ID)')}</h3>`);
    });
  });

  /**
   * GDELT labels each series with the station's catalog description; the service resolves it to
   * the station ID. `station` carries that ID, `stationName` the label, on both surfaces.
   */
  describe('station IDs', () => {
    const point = (date: string, value = 1) => ({ date, value });

    function mockSearch(result: unknown) {
      vi.spyOn(tvServiceModule, 'getGdeltTvService').mockReturnValue({
        searchTv: vi.fn().mockResolvedValue(result),
      } as unknown as tvServiceModule.GdeltTvService);
    }

    it('returns the station ID and the label on both surfaces', async () => {
      const series = [
        { station: 'FOXNEWS', stationName: 'FOX News', data: [point('2024-01-01')] },
        { station: 'CNN', stationName: 'CNN', data: [point('2024-01-01')] },
      ];
      mockSearch({ series, normalized: true });
      const result = await runToolContract(gdeltSearchTv, {
        query: 'climate',
        stations: ['CNN', 'FOXNEWS'],
      });
      expect(result.structuredContent).toMatchObject({ series });
      expect(result.structuredContent).not.toHaveProperty('notice');
      expect(contentText(result)).toContain('### FOX News (FOXNEWS)');
      expect(contentText(result)).toContain('### CNN (CNN)');
    });

    /** Local affiliates' labels already end in their ID; the heading names it once. */
    it('renders a label that already ends in its (ID) alone, and appends the ID to one that does not', async () => {
      mockSearch({
        series: [
          { station: 'KYW', stationName: 'CBS - Philadelphia (KYW)', data: [point('2024-01-01')] },
          { station: 'FBC', stationName: 'FOX Business', data: [point('2024-01-01')] },
        ],
        normalized: true,
      });
      const text = contentText(
        await runToolContract(gdeltSearchTv, { query: 'x', stations: ['KYW'] }),
      );
      expect(text).toContain('### CBS - Philadelphia (KYW)\n');
      expect(text).not.toContain('(KYW) (KYW)');
      expect(text).toContain('### FOX Business (FBC)\n');
    });

    /**
     * Ordered by ID, FOXNEWS would precede KGO; ordered by label, "ABC - San Francisco (KGO)"
     * precedes "FOX News". The page keeps the label order it always had.
     */
    it('orders a page by date, then station name — not station ID', async () => {
      mockSearch({
        series: [
          { station: 'FOXNEWS', stationName: 'FOX News', data: [point('2024-01-01')] },
          { station: 'KGO', stationName: 'ABC - San Francisco (KGO)', data: [point('2024-01-01')] },
        ],
        normalized: true,
      });
      const first = await runToolContract(gdeltSearchTv, {
        query: 'x',
        stations: ['KGO'],
        limit: 1,
      });
      expect(first.structuredContent).toMatchObject({
        series: [{ station: 'KGO' }],
        nextOffset: 1,
      });
      const second = await runToolContract(gdeltSearchTv, {
        query: 'x',
        stations: ['KGO'],
        limit: 1,
        offset: 1,
      });
      expect(second.structuredContent).toMatchObject({ series: [{ station: 'FOXNEWS' }] });
    });

    it('names a label with no catalog entry in the notice and returns the rest of the result', async () => {
      const unmapped = { stationName: 'KZZZ Local News', data: [point('2024-01-01', 2)] };
      mockSearch({
        series: [
          { station: 'FOXNEWS', stationName: 'FOX News', data: [point('2024-01-01')] },
          unmapped,
        ],
        normalized: true,
      });
      const result = await runToolContract(gdeltSearchTv, { query: 'x', stations: ['FOXNEWS'] });
      const sc = result.structuredContent as { series: unknown[]; notice: string };
      expect(sc.series).toEqual([
        {
          station: 'FOXNEWS',
          stationName: 'FOX News',
          data: [point('2024-01-01')],
          pointCount: 1,
          peak: point('2024-01-01'),
        },
        { ...unmapped, pointCount: 1, peak: point('2024-01-01', 2) },
      ]);
      expect(sc.notice).toMatch(/labeled "KZZZ Local News".*gdelt_list_tv_stations/);
      expect(contentText(result)).toContain(sc.notice);
      expect(contentText(result)).toContain('### KZZZ Local News (no station ID)');
    });

    it('names only the unresolved labels on the returned page', async () => {
      mockSearch({
        series: [
          { station: 'CNN', stationName: 'CNN', data: [point('2024-01-01')] },
          { stationName: 'KZZZ Local News', data: [point('2024-01-02')] },
        ],
        normalized: true,
      });
      const first = await runToolContract(gdeltSearchTv, {
        query: 'x',
        stations: ['CNN'],
        limit: 1,
      });
      expect(first.structuredContent).not.toHaveProperty('notice');
      const second = await runToolContract(gdeltSearchTv, {
        query: 'x',
        stations: ['CNN'],
        limit: 1,
        offset: 1,
      });
      expect((second.structuredContent as { notice: string }).notice).toMatch(/"KZZZ Local News"/);
    });

    it('says station IDs could not be resolved when the catalog was unavailable', async () => {
      mockSearch({
        series: [{ stationName: 'FOX News', data: [point('2024-01-01')] }],
        normalized: true,
        stationCatalogUnavailable: true,
      });
      const result = await runToolContract(gdeltSearchTv, {
        query: 'x',
        stations: ['FOXNEWS'],
        limit: 20001,
      });
      const sc = result.structuredContent as Record<string, unknown>;
      expect(sc.series).toEqual([
        {
          stationName: 'FOX News',
          data: [point('2024-01-01')],
          pointCount: 1,
          peak: point('2024-01-01'),
        },
      ]);
      expect(sc.notice).toMatch(/Station IDs could not be resolved.*gdelt_list_tv_stations/);
      expect(sc.limitClamp).toEqual({ parameter: 'limit', requested: 20001, applied: 20000 });
      expect(contentText(result)).toContain(sc.notice as string);
      expect(contentText(result)).toContain('### FOX News (no station ID)');
    });

    /**
     * Through the real service, with only GDELT stubbed: a timeline series that carries no label
     * is not a label the catalog lacks, so the notice says GDELT sent it without one.
     */
    it('says GDELT returned a series without a station label, beside a label the catalog lacks', async () => {
      const svc = new tvServiceModule.GdeltTvService(
        {} as never,
        {} as never,
        {
          baseUrl: 'https://api.gdeltproject.org/api/v2',
          requestTimeoutMs: 60_000,
        } as never,
      );
      vi.spyOn(tvServiceModule, 'getGdeltTvService').mockReturnValue(svc);
      const fetchSpy = vi.spyOn(gdeltFetchModule, 'gdeltFetch');
      onTestFinished(() => fetchSpy.mockRestore());
      fetchSpy.mockImplementation(async (_url, params) =>
        params.get('mode') === 'stationdetails'
          ? {
              station_details: [
                {
                  StationID: 'FOXNEWS',
                  Description: 'FOX News',
                  Market: 'National',
                  Network: 'FOX',
                  StartDate: '20110101',
                  EndDate: '20241010',
                },
              ],
            }
          : {
              timeline: [
                { data: [{ date: '20240101T000000Z', value: 1 }] },
                { series: 'KZZZ Local News', data: [{ date: '20240101T000000Z', value: 2 }] },
                { series: 'FOX News', data: [{ date: '20240101T000000Z', value: 3 }] },
              ],
            },
      );
      const result = await runToolContract(gdeltSearchTv, { query: 'x', stations: ['FOXNEWS'] });
      const sc = result.structuredContent as {
        series: Array<{ station?: string; stationName: string }>;
        notice: string;
      };
      expect(sc.series.map((s) => [s.stationName, s.station])).toEqual([
        ['', undefined],
        ['KZZZ Local News', undefined],
        ['FOX News', 'FOXNEWS'],
      ]);
      expect(sc.notice).toBe(
        'GDELT returned 1 series without a station label, so its stationName is empty and station ' +
          'is absent. No station in GDELT\'s station catalog is labeled "KZZZ Local News", so station ' +
          'is absent where stationName is "KZZZ Local News"; find its ID with gdelt_list_tv_stations.',
      );
      expect(contentText(result)).toContain(sc.notice);
      expect(contentText(result)).toContain('### (no station label)\n');
      expect(contentText(result)).toContain('### FOX News (FOXNEWS)\n');
    });

    it('describes the station fields and the unresolved-ID notice', () => {
      const item = gdeltSearchTv.output.shape.series.element.shape;
      expect(item.station.description).toMatch(
        /^Station ID — the value the stations input and the station: operator take .*Absent when GDELT's label for the station could not be resolved to an ID/,
      );
      expect(item.stationName.description).toMatch(
        /^GDELT's display label for the station .*Empty when GDELT returned the series without one/,
      );
      expect(gdeltSearchTv.enrichment?.notice?.description).toMatch(
        /When a returned series has no station ID, why: GDELT returned it without a station label, or its station catalog did not load or has no entry for the named label — with how to look the ID up\./,
      );
    });
  });

  /**
   * The per-station lines in content[] summarize only the points on the returned page — a
   * timeline longer than one page has a different sum and peak on every page.
   */
  describe('page-scoped station summaries', () => {
    // One station, 600 hourly points valued 1..600: page 1 holds 1..500, page 2 holds 501..600.
    const LONG = {
      series: [
        {
          station: 'CNN',
          stationName: 'CNN',
          data: Array.from({ length: 600 }, (_, h) => ({
            date: new Date(Date.UTC(2024, 0, 1, h)).toISOString().replace('.000Z', 'Z'),
            value: h + 1,
          })),
        },
      ],
      dateResolution: 'hour' as const,
      normalized: false,
    };

    beforeEach(() => {
      vi.spyOn(tvServiceModule, 'getGdeltTvService').mockReturnValue({
        searchTv: vi.fn().mockResolvedValue(LONG),
      } as unknown as tvServiceModule.GdeltTvService);
    });

    it('labels both pages of a two-page timeline as covering that page', async () => {
      const first = contentText(
        await runToolContract(gdeltSearchTv, { query: 'x', stations: ['CNN'], limit: 500 }),
      );
      const second = contentText(
        await runToolContract(gdeltSearchTv, {
          query: 'x',
          stations: ['CNN'],
          limit: 500,
          offset: 500,
        }),
      );
      expect(first).toContain('Points on this page: 500 | Sum on this page: 125250');
      expect(first).toContain('Page peak: 500 at 2024-01-21T19:00:00Z');
      expect(second).toContain('Points on this page: 100 | Sum on this page: 55050');
      expect(second).toContain('Page peak: 600 at 2024-01-25T23:00:00Z');
      for (const text of [first, second]) {
        expect(text).not.toMatch(/Total:/);
        expect(text).not.toMatch(/^Peak:/m);
      }
    });

    it('labels a one-page result the same way', async () => {
      const short = {
        ...LONG,
        series: [{ ...LONG.series[0]!, data: LONG.series[0]!.data.slice(0, 3) }],
      };
      vi.spyOn(tvServiceModule, 'getGdeltTvService').mockReturnValue({
        searchTv: vi.fn().mockResolvedValue(short),
      } as unknown as tvServiceModule.GdeltTvService);
      const result = await runToolContract(gdeltSearchTv, { query: 'x', stations: ['CNN'] });
      expect(result.structuredContent).not.toHaveProperty('nextOffset');
      const text = contentText(result);
      expect(text).toContain('Points on this page: 3 | Sum on this page: 6');
      expect(text).toContain('Page peak: 3 at 2024-01-01T02:00:00Z');
      expect(text).not.toMatch(/Total:/);
    });

    /** Normalized values carry decimals; their page sum prints exactly, the values unrounded. */
    it('prints the exact sum of normalized values, which pass through as given', async () => {
      const values = [0.1, 0.2, 0.2837, 0.19291234];
      const normalized = {
        series: [
          {
            station: 'CNN',
            stationName: 'CNN',
            data: values.map((value, d) => ({ date: `2020-01-0${d + 1}`, value })),
          },
        ],
        dateResolution: 'day' as const,
        normalized: true,
      };
      vi.spyOn(tvServiceModule, 'getGdeltTvService').mockReturnValue({
        searchTv: vi.fn().mockResolvedValue(normalized),
      } as unknown as tvServiceModule.GdeltTvService);
      const result = await runToolContract(gdeltSearchTv, { query: 'x', stations: ['CNN'] });
      expect(result.structuredContent).toMatchObject({ series: normalized.series });
      const text = contentText(result);
      expect(text).toContain('Points on this page: 4 | Sum on this page: 0.77661234\n');
      expect(text).toContain('- 2020-01-04: 0.19291234');
      expect(text).toContain('Page peak: 0.2837 at 2020-01-03\n');
    });
  });

  /**
   * Each series carries its whole-series point count and peak on every page, as
   * gdelt_get_coverage_timeline's series do: the peak is the point with the largest absolute
   * value, the earliest timestep on a tie. The rule itself is tabled in peak-of.test.ts.
   */
  describe('whole-series point count and peak', () => {
    const hour = (h: number) =>
      new Date(Date.UTC(2024, 0, 1, h)).toISOString().replace('.000Z', 'Z');
    // One station, 600 hourly points valued 1..600: the peak, 600, is the last point, on page 2.
    const LONG = {
      series: [
        {
          station: 'CNN',
          stationName: 'CNN',
          data: Array.from({ length: 600 }, (_, h) => ({ date: hour(h), value: h + 1 })),
        },
      ],
      dateResolution: 'hour' as const,
      normalized: false,
    };

    function mockSearch(result: unknown) {
      vi.spyOn(tvServiceModule, 'getGdeltTvService').mockReturnValue({
        searchTv: vi.fn().mockResolvedValue(result),
      } as unknown as tvServiceModule.GdeltTvService);
    }

    type Page = {
      series: Array<{
        station?: string;
        stationName: string;
        data: Array<{ date: string; value: number }>;
        pointCount: number;
        peak: { date: string; value: number };
      }>;
      totalPoints: number;
      nextOffset?: number;
    };

    it('reports the same pointCount and peak on both pages of a two-page timeline', async () => {
      mockSearch(LONG);
      const first = await runToolContract(gdeltSearchTv, {
        query: 'x',
        stations: ['CNN'],
        limit: 500,
      });
      const second = await runToolContract(gdeltSearchTv, {
        query: 'x',
        stations: ['CNN'],
        limit: 500,
        offset: 500,
      });
      const peak = { date: '2024-01-25T23:00:00Z', value: 600 };
      for (const [result, points] of [
        [first, 500],
        [second, 100],
      ] as const) {
        const sc = result.structuredContent as Page;
        expect(sc.series).toHaveLength(1);
        expect(sc.series[0]?.pointCount).toBe(600);
        expect(sc.series[0]?.peak).toEqual(peak);
        expect(sc.series[0]?.data).toHaveLength(points);
        expect(sc.totalPoints).toBe(600);
      }
      expect((first.structuredContent as Page).nextOffset).toBe(500);
      expect(second.structuredContent).not.toHaveProperty('nextOffset');
      expect((first.structuredContent as Page).series[0]?.data.at(-1)).toEqual({
        date: '2024-01-21T19:00:00Z',
        value: 500,
      });
    });

    it('renders the whole-series values beside the page-scoped lines, labeled as such', async () => {
      mockSearch(LONG);
      const first = contentText(
        await runToolContract(gdeltSearchTv, { query: 'x', stations: ['CNN'], limit: 500 }),
      );
      const second = contentText(
        await runToolContract(gdeltSearchTv, {
          query: 'x',
          stations: ['CNN'],
          limit: 500,
          offset: 500,
        }),
      );
      expect(first).toContain(
        '### CNN (CNN)\nPoints in the whole series: 600 | Whole-series peak: 600 at 2024-01-25T23:00:00Z\n' +
          'Points on this page: 500 | Sum on this page: 125250\nPage peak: 500 at 2024-01-21T19:00:00Z\n' +
          '- 2024-01-01T00:00:00Z: 1\n',
      );
      expect(second).toContain(
        '### CNN (CNN)\nPoints in the whole series: 600 | Whole-series peak: 600 at 2024-01-25T23:00:00Z\n' +
          'Points on this page: 100 | Sum on this page: 55050\nPage peak: 600 at 2024-01-25T23:00:00Z\n' +
          '- 2024-01-21T20:00:00Z: 501\n',
      );
    });

    it('reports the earliest timestep on a tie, whatever order GDELT sent the points in', async () => {
      mockSearch({
        series: [
          {
            station: 'CNN',
            stationName: 'CNN',
            data: [
              { date: '2024-01-03', value: 5 },
              { date: '2024-01-01', value: 1 },
              { date: '2024-01-02', value: 5 },
            ],
          },
        ],
        dateResolution: 'day',
        normalized: false,
      });
      const result = await runToolContract(gdeltSearchTv, { query: 'x', stations: ['CNN'] });
      expect((result.structuredContent as Page).series[0]?.peak).toEqual({
        date: '2024-01-02',
        value: 5,
      });
      expect(contentText(result)).toContain('Whole-series peak: 5 at 2024-01-02\n');
      expect(contentText(result)).toContain('Page peak: 5 at 2024-01-02\n');
    });

    it("reports each station's own values on a three-station timeline", async () => {
      const days = ['2024-01-01', '2024-01-02', '2024-01-03'];
      const station = (id: string, name: string, values: number[]) => ({
        station: id,
        stationName: name,
        data: values.map((value, d) => ({ date: days[d] as string, value })),
      });
      mockSearch({
        series: [
          station('CNN', 'CNN', [1, 2, 9]),
          station('FOXNEWS', 'FOX News', [7, 3, 4]),
          station('MSNBC', 'MSNBC', [2, 8, 5]),
        ],
        dateResolution: 'day',
        normalized: false,
      });
      // Date-then-name order: page 1 holds the first day for all three, then CNN's second day.
      const result = await runToolContract(gdeltSearchTv, { query: 'x', limit: 4 });
      const sc = result.structuredContent as Page;
      expect(
        sc.series.map((s) => [s.station, s.data.length, s.pointCount, s.peak.date, s.peak.value]),
      ).toEqual([
        ['CNN', 2, 3, '2024-01-03', 9],
        ['FOXNEWS', 1, 3, '2024-01-01', 7],
        ['MSNBC', 1, 3, '2024-01-02', 8],
      ]);
    });

    it('reports them on the Combined series', async () => {
      mockSearch({
        series: [
          {
            stationName: 'Combined',
            data: [
              { date: '2020-01-30T12:00:00Z', value: 0.1987 },
              { date: '2020-01-31T12:00:00Z', value: 0.2837 },
            ],
          },
        ],
        dateResolution: 'day',
        normalized: true,
      });
      const result = await runToolContract(gdeltSearchTv, {
        query: 'x market:"National"',
        combined: true,
        limit: 1,
      });
      expect((result.structuredContent as Page).series).toEqual([
        {
          stationName: 'Combined',
          data: [{ date: '2020-01-30T12:00:00Z', value: 0.1987 }],
          pointCount: 2,
          peak: { date: '2020-01-31T12:00:00Z', value: 0.2837 },
        },
      ]);
      expect(contentText(result)).toContain(
        '### Combined\nPoints in the whole series: 2 | Whole-series peak: 0.2837 at 2020-01-31T12:00:00Z\n',
      );
    });

    it('describes both fields as whole-series values, and point dates as period labels', () => {
      const shape = gdeltSearchTv.output.shape.series.element.shape;
      expect(shape.pointCount.description).toMatch(/whole series, across every page/);
      expect(shape.peak.description).toMatch(/whole series.*earliest timestep on a tie/);
      for (const date of [shape.data.element.shape.date, shape.peak.shape.date]) {
        expect(date.description).toMatch(
          /the hour's start for hourly points, and 12:00:00Z of the period's first day for day, week, month, and year points/,
        );
      }
    });
  });

  /**
   * GDELT widens an explicit window outward to whole UTC periods of the response's resolution,
   * and the notice names the window the values cover. The boundary rules are tabled in
   * tv-covered-window.test.ts; these cases prove the wiring, one per side of each branch.
   */
  describe('covered window', () => {
    const POINTS = {
      series: [
        {
          station: 'CNN',
          stationName: 'CNN',
          data: [
            { date: '2019-12-15T12:00:00Z', value: 353 },
            { date: '2019-12-16T12:00:00Z', value: 407 },
          ],
        },
      ],
      normalized: false,
    };

    function mockSearch(result: unknown) {
      const svc = {
        searchTv: vi.fn().mockResolvedValue(result),
        stationRanges: vi.fn().mockResolvedValue(CNN_RANGE),
      };
      vi.spyOn(tvServiceModule, 'getGdeltTvService').mockReturnValue(
        svc as unknown as tvServiceModule.GdeltTvService,
      );
    }

    it('names the window at the resolution GDELT reported', async () => {
      mockSearch({ ...POINTS, dateResolution: 'day' });
      const result = await runToolContract(gdeltSearchTv, {
        query: 'impeachment',
        stations: ['CNN'],
        normalize: false,
        startDatetime: '20191215180000',
        endDatetime: '20200115060000',
      });
      expectNotice(
        result,
        'Values cover whole UTC days, 2019-12-15T00:00:00Z – 2020-01-15T23:59:59Z, wider than the requested 20191215180000–20200115060000.',
      );
    });

    it("names it at GDELT's window-length default when no resolution was established", async () => {
      mockSearch({
        series: [
          {
            station: 'CNN',
            stationName: 'CNN',
            data: [{ date: '2019-12-18T20:00:00Z', value: 55 }],
          },
        ],
        normalized: false,
      });
      const result = await runToolContract(gdeltSearchTv, {
        query: 'impeachment',
        stations: ['CNN'],
        startDatetime: '20191218203000',
        endDatetime: '20191218223000',
      });
      expectNotice(
        result,
        'Values cover whole clock hours, 2019-12-18T20:00:00Z – 2019-12-18T22:59:59Z, wider than the requested 20191218203000–20191218223000.',
      );
    });

    it.each<[string, Record<string, unknown>]>([
      [
        'both edges sit on period boundaries',
        { startDatetime: '20191215000000', endDatetime: '20200115235959' },
      ],
      ['the call ran on a timespan', { timespan: '1m' }],
    ])('adds nothing when %s', async (_label, window) => {
      mockSearch({ ...POINTS, dateResolution: 'day' });
      const result = await runToolContract(gdeltSearchTv, {
        query: 'impeachment',
        stations: ['CNN'],
        ...window,
      });
      expect(result.isError).toBeFalsy();
      expect(result.structuredContent).not.toHaveProperty('notice');
    });

    it('adds nothing on an empty result', async () => {
      mockSearch({ series: [], dateResolution: 'day', normalized: false });
      const result = await runToolContract(gdeltSearchTv, {
        query: 'impeachment',
        stations: ['CNN'],
        startDatetime: '20191215180000',
        endDatetime: '20200115060000',
      });
      const notice = (result.structuredContent as { notice: string }).notice;
      expect(notice).toMatch(/^No TV coverage for "impeachment"\./);
      expect(notice).not.toMatch(/cover whole/);
    });

    it('sits between the smoothing and unresolved-station segments, at the dateres sent', async () => {
      mockSearch({
        series: [
          {
            stationName: 'KZZZ Local News',
            data: [
              { date: '2019-12-15T12:00:00Z', value: 3229 },
              { date: '2020-01-12T12:00:00Z', value: 2329 },
            ],
          },
        ],
        dateResolution: 'week',
        normalized: false,
      });
      const result = await runToolContract(gdeltSearchTv, {
        query: 'impeachment',
        dateres: 'week',
        smoothing: 5,
        startDatetime: '20191218000000',
        endDatetime: '20200115235959',
      });
      const notice = (result.structuredContent as { notice: string }).notice;
      expect(notice).toMatch(
        /^Trailing moving average width 5 .*peaks may lag\. Values cover whole UTC weeks \(Sunday–Saturday\), 2019-12-15T00:00:00Z – 2020-01-18T23:59:59Z, wider than the requested 20191218000000–20200115235959\. .*"KZZZ Local News"/,
      );
      expect(contentText(result)).toContain(
        'Values cover whole UTC weeks (Sunday–Saturday), 2019-12-15T00:00:00Z – 2020-01-18T23:59:59Z, wider than the requested 20191218000000–20200115235959.',
      );
    });

    it('states the rule on the dateres, window, and notice descriptions', () => {
      const shape = gdeltSearchTv.input.shape;
      expect(shape.dateres.description).toMatch(
        /hourly up to 7 days, daily under 3 years, monthly beyond/,
      );
      expect(shape.dateres.description).toMatch(/Sunday–Saturday week/);
      expect(shape.startDatetime.description).toMatch(/back to the start of its UTC period/);
      expect(shape.endDatetime.description).toMatch(/through the end of its UTC period/);
      expect(shape.endDatetime.description).toMatch(
        /Windows under 30 minutes widen to the clock hours they touch/,
      );
      expect(shape.endDatetime.description).toMatch(
        /An end exactly on the hour excludes the period starting there, except when the window is exactly 30 minutes/,
      );
      expect(gdeltSearchTv.enrichment?.notice?.description).toMatch(
        /the resolution and the UTC window the values cover/,
      );
    });
  });

  /**
   * GDELT counts the whole period an end falls in, and every period starts on the clock hour, so
   * an end exactly on the hour is sent a second earlier. Each request gets the answer GDELT gave
   * that exact request (`tests/fixtures/tv/`); the end rule itself is tabled in date-range.test.ts.
   */
  describe('the window sent to GDELT', () => {
    type Timeline = { timeline: [{ data: Array<{ date: string; value: number }> }] };
    type Page = {
      dateResolution?: string;
      timeRange?: { start: string; end: string };
      totalPoints: number;
      series: Array<{ data: Array<{ date: string; value: number }> }>;
    };
    const HELENE_CNN = { query: 'hurricane helene', stations: ['CNN'] };
    const IMPEACHMENT_CNN = { query: 'impeachment', stations: ['CNN'] };
    const valuesOf = (answer: unknown) =>
      (answer as Timeline).timeline[0].data.map((point) => point.value);
    const pageValues = (result: { structuredContent?: unknown }) =>
      (result.structuredContent as Page).series[0]?.data.map((point) => point.value);

    function request(query: string, params: Record<string, string>) {
      return { query, mode: 'timelinevol', ...params };
    }

    it('drops the day starting at an end on midnight, and names no wider window', async () => {
      const untrimmed = recordedTvAnswer(
        'helene-cnn-timelinevol-perc-day-20240924000000-20241004000000',
      );
      const window = { datanorm: 'perc', dateres: 'day', startdatetime: '20240924000000' };
      const sent = replayTvExchanges([
        {
          request: request('hurricane helene station:CNN', {
            ...window,
            enddatetime: '20241004000000',
          }),
          answer: untrimmed,
        },
        {
          request: request('hurricane helene station:CNN', {
            ...window,
            enddatetime: '20241003235959',
          }),
          answer: recordedTvAnswer('helene-cnn-timelinevol-perc-day-20240924000000-20241003235959'),
        },
      ]);
      const result = await runToolContract(gdeltSearchTv, {
        ...HELENE_CNN,
        startDatetime: '20240924000000',
        endDatetime: '20241004000000',
        dateres: 'day',
      });
      expect(result.isError).toBeFalsy();
      expect(sent.map((params) => params.get('enddatetime'))).toEqual(['20241003235959']);
      expect(result.structuredContent).toMatchObject({
        dateResolution: 'day',
        totalPoints: 10,
        timeRange: { start: '2024-09-24T12:00:00Z', end: '2024-10-03T12:00:00Z' },
      });
      expect(pageValues(result)).toEqual(valuesOf(untrimmed).slice(0, -1));
      expect(result.structuredContent).not.toHaveProperty('notice');
      expect(contentText(result)).toContain('**Points 1–10 of 10**');
      expect(contentText(result)).not.toContain('2024-10-04');
    });

    /**
     * The window sent ends on a period's last second, so its values name no wider window; an end
     * off the hour goes as given and keeps the sentence for the period it falls in.
     */
    it.each<
      [string, string, string, string, 'day' | 'week' | 'month' | 'year' | undefined, string?]
    >([
      [
        'dateres week, a Sunday midnight',
        '20240922000000',
        '20241006000000',
        '20241005235959',
        'week',
      ],
      ['dateres month, the 1st', '20161201000000', '20191201000000', '20191130235959', 'month'],
      ['dateres year, 1 January', '20190101000000', '20210101000000', '20201231235959', 'year'],
      ['no dateres, a midnight', '20240924000000', '20241004000000', '20241003235959', undefined],
      [
        'dateres day, half past the hour',
        '20240924000000',
        '20241004063000',
        '20241004063000',
        'day',
        'Values cover whole UTC days, 2024-09-24T00:00:00Z – 2024-10-04T23:59:59Z, wider than the requested 20240924000000–20241004063000.',
      ],
      [
        "dateres month, a day's last second",
        '20191215000000',
        '20200115235959',
        '20200115235959',
        'month',
        'Values cover whole UTC months, 2019-12-01T00:00:00Z – 2020-01-31T23:59:59Z, wider than the requested 20191215000000–20200115235959.',
      ],
    ])('%s: sends %s–%s as ending %s', async (_label, start, end, sentEnd, dateres, notice) => {
      const sent = replayTvExchanges([
        {
          request: request('hurricane helene station:CNN', {
            datanorm: 'perc',
            ...(dateres && { dateres }),
            startdatetime: start,
            enddatetime: sentEnd,
          }),
          // Synthetic: one point on the window's first day, with no query_details, so the values
          // are read at the dateres sent or else at the window-length default.
          answer: {
            timeline: [
              { series: 'CNN', data: [{ date: `${start.slice(0, 8)}T120000Z`, value: 1 }] },
            ],
          },
        },
      ]);
      const result = await runToolContract(gdeltSearchTv, {
        ...HELENE_CNN,
        startDatetime: start,
        endDatetime: end,
        ...(dateres && { dateres }),
      });
      expect(result.isError).toBeFalsy();
      expect(sent).toHaveLength(1);
      expect(sent[0]?.get('startdatetime')).toBe(start);
      expect(sent[0]?.get('enddatetime')).toBe(sentEnd);
      expect(sent[0]?.get('dateres')).toBe(dateres ?? null);
      expect(result.structuredContent).toMatchObject({ totalPoints: 1 });
      if (notice) expectNotice(result, notice);
      else expect(result.structuredContent).not.toHaveProperty('notice');
    });

    /**
     * Measured on station charts (408 clips for an end at 06:00:00 and at 05:59:59), GDELT answers
     * an on-the-hour end inside a day as it answers the second before it, so both requests replay
     * one recorded answer.
     */
    it('keeps the notice an end on the hour inside a day draws, whose values do not change', async () => {
      const answer = recordedTvAnswer(
        'helene-cnn-timelinevol-perc-day-20240924000000-20241003235959',
      );
      const window = { datanorm: 'perc', dateres: 'day', startdatetime: '20240924000000' };
      const sent = replayTvExchanges(
        ['20241003060000', '20241003055959'].map((enddatetime) => ({
          request: request('hurricane helene station:CNN', { ...window, enddatetime }),
          answer,
        })),
      );
      const result = await runToolContract(gdeltSearchTv, {
        ...HELENE_CNN,
        startDatetime: '20240924000000',
        endDatetime: '20241003060000',
        dateres: 'day',
      });
      expect(sent.map((params) => params.get('enddatetime'))).toEqual(['20241003055959']);
      expectNotice(
        result,
        'Values cover whole UTC days, 2024-09-24T00:00:00Z – 2024-10-03T23:59:59Z, wider than the requested 20240924000000–20241003060000.',
      );
    });

    /**
     * Exactly 3 × 365 days, a second short, is answered daily: 1,095 points where the caller's
     * span asks for 37 months. The caller's monthly resolution goes as dateres, and the answer is
     * the untrimmed one less its last month (December 2019, 12,181 clips).
     */
    it('pins monthly points over exactly 3 × 365 days ending on the 1st', async () => {
      const untrimmed = recordedTvAnswer(
        'impeachment-cnn-timelinevol-raw-20161201000000-20191201000000',
      );
      const window = { datanorm: 'raw', startdatetime: '20161201000000' };
      const sent = replayTvExchanges([
        {
          request: request('impeachment station:CNN', {
            ...window,
            enddatetime: '20191201000000',
          }),
          answer: untrimmed,
        },
        {
          request: request('impeachment station:CNN', {
            ...window,
            dateres: 'month',
            enddatetime: '20191130235959',
          }),
          answer: recordedTvAnswer(
            'impeachment-cnn-timelinevol-raw-month-20161201000000-20191130235959',
          ),
        },
      ]);
      const result = await runToolContract(gdeltSearchTv, {
        ...IMPEACHMENT_CNN,
        normalize: false,
        startDatetime: '20161201000000',
        endDatetime: '20191201000000',
      });
      expect(result.isError).toBeFalsy();
      expect(sent).toHaveLength(1);
      expect(sent[0]?.get('enddatetime')).toBe('20191130235959');
      expect(sent[0]?.get('dateres')).toBe('month');
      expect(result.structuredContent).toMatchObject({
        dateResolution: 'month',
        totalPoints: 36,
        timeRange: { start: '2016-12-01T12:00:00Z', end: '2019-11-01T12:00:00Z' },
      });
      expect(pageValues(result)).toEqual(valuesOf(untrimmed).slice(0, -1));
      expect(pageValues(result)?.reduce((sum, value) => sum + value, 0)).toBe(37_301);
      expect(result.structuredContent).not.toHaveProperty('notice');
      expect(contentText(result)).toContain('**Date Resolution:** month');
      expect(contentText(result)).toContain('**Points 1–36 of 36**');
    });

    /** 7 days and a second, a second short, is answered hourly; the caller's span asks for days. */
    it('pins daily points over 7 days and a second ending at midnight', async () => {
      const untrimmed = recordedTvAnswer(
        'helene-cnn-timelinevol-raw-20240920235959-20240928000000',
      );
      const window = { datanorm: 'raw', startdatetime: '20240920235959' };
      const sent = replayTvExchanges([
        {
          request: request('hurricane helene station:CNN', {
            ...window,
            enddatetime: '20240928000000',
          }),
          answer: untrimmed,
        },
        {
          request: request('hurricane helene station:CNN', {
            ...window,
            dateres: 'day',
            enddatetime: '20240927235959',
          }),
          answer: recordedTvAnswer('helene-cnn-timelinevol-raw-day-20240920235959-20240927235959'),
        },
      ]);
      const result = await runToolContract(gdeltSearchTv, {
        ...HELENE_CNN,
        normalize: false,
        startDatetime: '20240920235959',
        endDatetime: '20240928000000',
      });
      expect(sent.map((params) => [params.get('enddatetime'), params.get('dateres')])).toEqual([
        ['20240927235959', 'day'],
      ]);
      expect(result.structuredContent).toMatchObject({ dateResolution: 'day', totalPoints: 8 });
      expect(pageValues(result)).toEqual(valuesOf(untrimmed).slice(0, -1));
      expect(contentText(result)).toContain('- 2024-09-27T12:00:00Z: 158');
      expect(contentText(result)).not.toContain('2024-09-28T12:00:00Z');
      expectNotice(
        result,
        'Values cover whole UTC days, 2024-09-20T00:00:00Z – 2024-09-27T23:59:59Z, wider than the requested 20240920235959–20240928000000.',
      );
    });

    it.each<['week' | 'hour', string, string, string]>([
      ['week', '20161201000000', '20191201000000', '20191130235959'],
      ['hour', '20240920235959', '20240928000000', '20240927235959'],
    ])(
      'never replaces a caller dateres %s at a threshold span',
      async (dateres, start, end, sentEnd) => {
        const sent = replayTvExchanges([
          {
            request: request('hurricane helene station:CNN', {
              datanorm: 'perc',
              dateres,
              startdatetime: start,
              enddatetime: sentEnd,
            }),
            answer: {},
          },
        ]);
        const result = await runToolContract(gdeltSearchTv, {
          ...HELENE_CNN,
          startDatetime: start,
          endDatetime: end,
          dateres,
        });
        expect(result.isError).toBeFalsy();
        expect(sent.map((params) => params.get('dateres'))).toEqual([dateres]);
      },
    );

    it('sends a timespan call as given, with no window and no dateres', async () => {
      const sent = replayTvExchanges([
        {
          request: request('hurricane helene station:CNN', { datanorm: 'perc', timespan: '1m' }),
          answer: {},
        },
      ]);
      const result = await runToolContract(gdeltSearchTv, { ...HELENE_CNN, timespan: '1m' });
      expect(result.isError).toBeFalsy();
      expect(sent).toHaveLength(1);
    });

    /**
     * A second less than 30 minutes is under GDELT TV's minimum and refused ("Timespan is too
     * short."), so a 30-minute window ending on the hour goes as given, as before: GDELT answers
     * the hour after it too, and the notice names it.
     */
    it('sends a 30-minute window ending on the hour as given, and names the hour it adds', async () => {
      const sent = replayTvExchanges([
        {
          request: request('hurricane helene station:CNN', {
            datanorm: 'raw',
            startdatetime: '20240927233000',
            enddatetime: '20240928000000',
          }),
          answer: recordedTvAnswer('helene-cnn-timelinevol-raw-20240927233000-20240928000000'),
        },
      ]);
      const result = await runToolContract(gdeltSearchTv, {
        ...HELENE_CNN,
        normalize: false,
        startDatetime: '20240927233000',
        endDatetime: '20240928000000',
      });
      expect(sent[0]?.has('dateres')).toBe(false);
      expect(result.structuredContent).toMatchObject({ dateResolution: 'hour', totalPoints: 2 });
      expectNotice(
        result,
        'Values cover whole clock hours, 2024-09-27T23:00:00Z – 2024-09-28T00:59:59Z, wider than the requested 20240927233000–20240928000000.',
      );
    });
  });
});
