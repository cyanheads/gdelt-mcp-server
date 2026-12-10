/**
 * @fileoverview TV query, relative-window, and short explicit-window behavior at the tool boundary.
 * @module tests/tools/tv-input-regressions.test
 */
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gdeltGetTvBreakdown } from '@/mcp-server/tools/definitions/get-tv-breakdown.tool.js';
import { gdeltGetTvClips } from '@/mcp-server/tools/definitions/get-tv-clips.tool.js';
import { gdeltGetTvContext } from '@/mcp-server/tools/definitions/get-tv-context.tool.js';
import { gdeltSearchArticles } from '@/mcp-server/tools/definitions/search-articles.tool.js';
import { gdeltSearchTv } from '@/mcp-server/tools/definitions/search-tv.tool.js';
import * as service from '@/services/gdelt/gdelt-tv-service.js';
import { contentText } from './markdown-render.js';

const searchTv = vi.fn();
const getTvBreakdown = vi.fn();
const getTvClips = vi.fn();
const getTvContext = vi.fn();
const input = { query: 'hurricane', stations: ['CNN'] };
type TvTestArgs = { query: string } & Record<string, unknown>;

const tools = [
  {
    name: 'timeline',
    schema: gdeltSearchTv.input,
    run: (args: TvTestArgs) => runToolContract(gdeltSearchTv, args),
    request: searchTv,
  },
  {
    name: 'breakdown',
    schema: gdeltGetTvBreakdown.input,
    run: (args: TvTestArgs) =>
      runToolContract(gdeltGetTvBreakdown, { breakdownBy: 'station', ...args }),
    request: getTvBreakdown,
  },
  {
    name: 'clips',
    schema: gdeltGetTvClips.input,
    run: (args: TvTestArgs) => runToolContract(gdeltGetTvClips, args),
    request: getTvClips,
  },
  {
    name: 'context',
    schema: gdeltGetTvContext.input,
    run: (args: TvTestArgs) => runToolContract(gdeltGetTvContext, args),
    request: getTvContext,
  },
];

beforeEach(() => {
  vi.resetAllMocks();
  searchTv.mockResolvedValue({ normalized: true, series: [] });
  getTvBreakdown.mockResolvedValue({ valueUnit: 'percent_station_airtime', rows: [] });
  getTvClips.mockResolvedValue({ clips: [] });
  getTvContext.mockResolvedValue({ words: [] });
  vi.spyOn(service, 'getGdeltTvService').mockReturnValue({
    searchTv,
    getTvBreakdown,
    getTvClips,
    getTvContext,
    stationRanges: vi
      .fn()
      .mockResolvedValue(
        new Map([
          [
            'CNN',
            { stationId: 'CNN', startDate: '2009-07-02', endDate: '2024-10-10', isActive: false },
          ],
        ]),
      ),
  } as unknown as service.GdeltTvService);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe.each(tools)('$name query and relative window', ({ run, request, schema }) => {
  it.each([
    ['war or peace', ['CNN'], '(war OR peace)'],
    ['"life or death"', ['CNN'], '"life or death"'],
    ['(war OR peace)', ['CNN'], '(war OR peace)'],
    ['hurricane or', [' ', '\u200b'], 'hurricane or'],
  ])('retains the existing reading of %s with stations %j', async (query, stations, sent) => {
    const result = await run({ query, stations });
    expect(result.isError).toBeFalsy();
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({ query: sent }),
      expect.anything(),
    );
  });

  it('gives explicit dates precedence over a malformed relative value', async () => {
    const dates = { startDatetime: '20240927040000', endDatetime: '20240927045959' };
    const result = await run({ ...input, ...dates, timespan: 'bad timespan' });
    expect(result.isError).toBeFalsy();
    expect(request).toHaveBeenCalledWith(expect.objectContaining(dates), expect.anything());
  });

  it('rejects a blank query at the schema', async () => {
    expect(schema.shape.query.safeParse(' \t\n').success).toBe(false);
    const result = await run({ query: ' \t\n' });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: { data: { reason: 'invalid_arguments' } },
    });
    expect(contentText(result)).toContain('at least one non-whitespace character');
    expect(request).not.toHaveBeenCalled();
  });

  it.each([
    ['hurricane or', ['CNN']],
    ['(war OR peace) Or \t', ['CNN', 'MSNBC']],
  ])('rejects dangling OR in %s before appending stations', async (query, stations) => {
    const result = await run({ query, stations });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: {
        data: { reason: 'invalid_query', recovery: { hint: expect.stringContaining('quote') } },
      },
    });
    expect(contentText(result)).toContain('quote');
    expect(request).not.toHaveBeenCalled();
  });

  it.each(['-7d', '0d', '+0 DAYS'])(
    'rejects an active invalid TV timespan %s locally',
    async (timespan) => {
      const result = await run({ ...input, timespan });
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        error: {
          data: {
            reason: 'invalid_query',
            recovery: { hint: expect.stringContaining('positive') },
          },
        },
      });
      expect(contentText(result)).toContain('positive');
      expect(request).not.toHaveBeenCalled();
    },
  );

  it.each(['7 d', '+7d', '+7 days'])(
    'forwards %s and resolves its empty-result dates',
    async (timespan) => {
      vi.useFakeTimers().setSystemTime(new Date('2024-10-20T12:00:00Z'));
      const result = await run({ ...input, timespan });
      expect(result.isError).toBeFalsy();
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({ timespan }),
        expect.anything(),
      );
      const notice = expect.stringContaining(
        `Timespan "${timespan}" resolved to 2024-10-13 – 2024-10-20.`,
      );
      expect(result.structuredContent).toMatchObject({ notice });
      expect(result.structuredContent).toMatchObject({
        notice: expect.stringContaining('starts after that range ends'),
      });
      expect(contentText(result)).toContain('2024-10-13 – 2024-10-20');
      expect(contentText(result)).toContain('starts after that range ends');
    },
  );
});

it('preserves DOC relative syntax and its compact-unit minimum', () => {
  for (const timespan of ['2 min', '7', '1.5d', '-7d']) {
    expect(gdeltSearchArticles.input.safeParse({ query: 'weather', timespan }).success).toBe(true);
  }
  expect(gdeltSearchArticles.input.safeParse({ query: 'weather', timespan: '2min' }).success).toBe(
    false,
  );
});

describe.each(tools.filter(({ name }) => name !== 'clips'))(
  '$name explicit window',
  ({ run, request }) => {
    it('requests a full clock hour for a shorter window and discloses its values', async () => {
      searchTv.mockResolvedValue({
        normalized: true,
        series: [
          {
            stationName: 'CNN',
            station: 'CNN',
            data: [{ date: '2024-09-27T04:00:00Z', value: 12.5 }],
          },
        ],
      });
      getTvBreakdown.mockResolvedValue({
        valueUnit: 'percent_station_airtime',
        rows: [{ label: 'CNN', station: 'CNN', value: 12.5 }],
      });
      getTvContext.mockResolvedValue({ words: [{ label: 'Helene', score: 12.5 }] });
      const result = await run({
        ...input,
        startDatetime: '20240927041500',
        endDatetime: '20240927043000',
      });
      expect(result.isError).toBeFalsy();
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({ startDatetime: '20240927040000', endDatetime: '20240927045959' }),
        expect.anything(),
      );
      const covered =
        '2024-09-27T04:00:00Z – 2024-09-27T04:59:59Z, wider than the requested 20240927041500–20240927043000.';
      expect(result.structuredContent).toMatchObject({ notice: expect.stringContaining(covered) });
      expect(contentText(result)).toContain(covered);
    });
  },
);
