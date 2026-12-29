/**
 * @fileoverview Shared DOC notices through each tool and the real source router.
 * @module tests/tools/doc-notices.test
 */
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { describe, expect, it, vi } from 'vitest';
import { gdeltGetCoverageBreakdown } from '@/mcp-server/tools/definitions/get-coverage-breakdown.tool.js';
import { gdeltGetCoverageTimeline } from '@/mcp-server/tools/definitions/get-coverage-timeline.tool.js';
import { gdeltGetToneDistribution } from '@/mcp-server/tools/definitions/get-tone-distribution.tool.js';
import { gdeltSearchArticles } from '@/mcp-server/tools/definitions/search-articles.tool.js';
import { docFilters } from '@/mcp-server/tools/doc-notice.js';
import { GKG_THEMES_URL } from '@/services/gdelt/gdelt-theme-service.js';
import type { MirrorResult } from '@/services/gkg-mirror/types.js';
import {
  attachMirror,
  FULL_COVERAGE,
  mirrorAnswers,
  ROUTED_WINDOW,
  useRoutedDoc,
} from '../helpers/doc-source-fakes.js';
import { expectLinearCost, fill, REGEX_SAFE_SIZES } from '../helpers/linear-cost.js';
import { literalHtml, renderingFailures } from './markdown-render.js';

const LOOKUP =
  'WB_435_AGRICULTURE_AND_FOOD_SECURITY\t900\nWB_199_FOOD_SECURITY\t800\nFOOD_SECURITY_SAFE\t700\nFOOD_SECURITY\t1\n';
useRoutedDoc();

it('reads DOC filters in linear time', () => {
  expectLinearCost(
    [
      ['digits', (n) => `theme:${'1'.repeat(n - 6)}`],
      ['prefixes', (n) => fill('theme:', n)],
      ['grouping', (n) => fill('-(theme:A OR ', n)],
      ['open quote', (n) => `theme:"${'a'.repeat(n - 7)}`],
      ['line ending', (n) => `${fill('§1 x', n - 2)}\ny`, REGEX_SAFE_SIZES],
      ['line breaks', (n) => fill('  \r\n', n), REGEX_SAFE_SIZES],
    ],
    docFilters,
  );
}, 0);

function serve(body: unknown, status = 200) {
  const lookup = vi.fn(async () => new Response(LOOKUP));
  vi.stubGlobal('fetch', async (url: URL | string) =>
    String(url) === GKG_THEMES_URL ? lookup() : Response.json(body, { status }),
  );
  return lookup;
}

function notices(result: { structuredContent?: unknown; content: unknown[] }) {
  const notice = (result.structuredContent as { notice?: string }).notice;
  const text = result.content.map((block) => (block as { text?: string }).text).join('\n');
  expect(notice).toBeTruthy();
  const line = text.split('\n').find((line) => line.startsWith('> '));
  expect(renderingFailures(line!.slice(2), `<p>${literalHtml(notice!)}</p>`, notice!)).toEqual([]);
  return notice!;
}

const tools = [
  {
    tool: gdeltSearchArticles,
    run: (query: string) => runToolContract(gdeltSearchArticles, { query, ...ROUTED_WINDOW }),
    answer: { kind: 'artlist', result: { articles: [], totalReturned: 0 } },
  },
  {
    tool: gdeltGetCoverageTimeline,
    run: (query: string) => runToolContract(gdeltGetCoverageTimeline, { query, ...ROUTED_WINDOW }),
    answer: {
      kind: 'timeline',
      result: [{ label: 'Volume Intensity', data: [{ date: '2026-10-31T00:00:00Z', value: 0 }] }],
      reportedResolution: 'day',
    },
  },
  {
    tool: gdeltGetToneDistribution,
    run: (query: string) => runToolContract(gdeltGetToneDistribution, { query, ...ROUTED_WINDOW }),
    answer: { kind: 'tonechart', result: [] },
  },
  {
    tool: gdeltGetCoverageBreakdown,
    run: (query: string) =>
      runToolContract(gdeltGetCoverageBreakdown, {
        query,
        ...ROUTED_WINDOW,
        breakdownBy: 'country',
      }),
    answer: { kind: 'breakdown', result: [], reportedResolution: 'day' },
  },
] as const satisfies readonly {
  tool: unknown;
  run: (query: string) => unknown;
  answer: MirrorResult;
}[];

for (const { tool, run, answer } of tools) {
  describe(tool.name, () => {
    it('preserves the query and overload guidance on empty DOC results', async () => {
      serve({});
      const query = 'theme:foodsecurity sourcecountry:AU';
      const result = await run(query);
      expect(result.structuredContent).toMatchObject({ effectiveQuery: query });
      expect(notices(result)).toContain('overloaded');
    });
    it('explains FIPS and suggests themes after an empty DOC response', async () => {
      serve({});
      const notice = notices(await run('theme:FOODSECURITY sourcecountry:AU'));
      expect(notice).toContain('Austria');
      expect(notice).toContain('theme:FOOD_SECURITY');
      expect(tool.input.shape.query.description).toMatch(/FIPS.*CH.*GM.*sourcecountry:southkorea/);
    });
    it('uses mirror matches even with a zero grid and discloses partial coverage', async () => {
      serve({}, 429);
      attachMirror(
        mirrorAnswers(structuredClone(answer), 0, {
          ...FULL_COVERAGE,
          answeredEnd: '2026-10-31T23:59:59Z',
        }),
      );
      const notice = notices(await run('theme:FOODSECURITY -sourcecountry:GV'));
      expect(notice).toMatch(/^.*23:59:59Z.*2026-11-01T00:00:00Z/);
      expect(notice).not.toMatch(/extend|widen|Equatorial/);
      expect(notice).toContain('Guinea');
      expect(notice).toContain('theme:FOOD_SECURITY');
    });
  });
}

it('reads grouped and negated filters in context, promotes underscore matches and keeps rank', async () => {
  serve({});
  const notice = notices(
    await tools[0].run(
      '(sourcecountry:au OR SOURCECOUNTRY:"KR") -sourcecountry:CH sourcecountry:AU sourcecountry:GV sourcecountry:LO sourcecountry:southkorea sourcecountry:ZZ "sourcecountry:GM" (theme:foodsecurity OR THEME:"FOODSECURITY" OR theme:food_security OR theme:UNKNOWN) -theme:BAD -(theme:A OR (theme:B OR theme:C)) near10:"theme:OTHER foo" "theme:LITERAL"',
    ),
  );
  expect(notice.match(/Austria/g)).toHaveLength(1);
  expect(notice).toMatch(/Austria.*Kiribati.*China.*Equatorial Guinea.*Czechoslovakia/);
  expect(notice).not.toMatch(/Germany|South Korea/);
  expect(notice).toContain(
    'theme:FOOD_SECURITY, theme:WB_435_AGRICULTURE_AND_FOOD_SECURITY, theme:WB_199_FOOD_SECURITY',
  );
  expect(notice).not.toContain('theme:FOOD_SECURITY_SAFE');
  expect(notice.match(/absent from/g)).toHaveLength(2);
  expect(notice).toMatch(/theme:UNKNOWN is absent.*gdelt_search_themes/);
});

it('skips the lookup for excluded themes and other operators', async () => {
  const lookup = serve({});
  await tools[0].run(
    'earthquake -theme:BAD -(theme:A OR theme:B) near10:"theme:OTHER foo" "theme:LITERAL"',
  );
  expect(lookup).not.toHaveBeenCalled();
});

it('flags mirror-only country codes without claiming a DOC mapping', async () => {
  serve({});
  expect(notices(await tools[0].run('sourcecountry:RB'))).toMatch(/Serbia.*DOC's lookup omits/);
});

it('keeps an empty answer if the theme file is unavailable', async () => {
  const lookup = serve({});
  lookup.mockResolvedValue(new Response('', { status: 503 }));
  expect(notices(await tools[0].run('theme:UNKNOWN'))).toContain('overloaded');
  expect(lookup).toHaveBeenCalledOnce();
});

it('does not check themes when a mirror hit lacks country labels', async () => {
  const lookup = serve({}, 429);
  attachMirror(
    mirrorAnswers(
      { kind: 'breakdown', result: [], reportedResolution: 'day', excludedWithoutCountry: 3 },
      3,
    ),
  );
  expect(notices(await tools[3].run('theme:UNKNOWN sourcecountry:AU'))).toContain(
    '3 matching articles',
  );
  expect(lookup).not.toHaveBeenCalled();
});

it('explains the FIPS code on an uncut DOC article page without loading themes', async () => {
  const lookup = serve({
    articles: [
      {
        url: 'https://example.org/a',
        title: 'News',
        seendate: '20261031T120000Z',
        domain: 'example.org',
        language: 'German',
        sourcecountry: 'Austria',
      },
    ],
  });
  const result = await tools[0].run('theme:UNKNOWN sourcecountry:AU');
  expect(result.structuredContent).toMatchObject({ totalCount: 1 });
  expect(notices(result)).toBe('sourcecountry:AU is the FIPS code for Austria.');
  expect(lookup).not.toHaveBeenCalled();
});

it('does not check themes after filtering out-of-window articles', async () => {
  const lookup = serve({
    articles: [{ url: 'https://example.org/a', title: 'News', seendate: '20260901T000000Z' }],
  });
  expect(notices(await tools[0].run('theme:UNKNOWN'))).toContain('outside');
  expect(lookup).not.toHaveBeenCalled();
});

it('counts zero tone over all returned steps before paging, preserving gaps and ignoring missing dates', async () => {
  const lookup = serve({
    query_details: { date_resolution: 'hour' },
    timeline: [
      {
        series: 'Average Tone',
        data: [
          { date: '20261031T000000Z', value: 1 },
          { date: '20261031T020000Z', value: 0 },
          { date: '20261031T030000Z', value: 0.0001 },
        ],
      },
    ],
  });
  const result = await runToolContract(gdeltGetCoverageTimeline, {
    query: 'theme:UNKNOWN',
    mode: 'tone',
    limit: 1,
    ...ROUTED_WINDOW,
  });
  expect(result.structuredContent).toMatchObject({ missingTimesteps: 1, nextOffset: 1 });
  expect(notices(result)).toMatch(
    /1 of 3.*zero.*no matching coverage.*average tone.*unsmoothed volume/,
  );
  const selection = await runToolContract(gdeltGetCoverageTimeline, {
    query: 'theme:UNKNOWN',
    mode: 'tone',
    points: ['2026-10-31T00:00:00Z'],
    ...ROUTED_WINDOW,
  });
  expect(notices(selection)).toContain('1 of 3 returned timesteps have zero tone');
  expect(lookup).not.toHaveBeenCalled();
});

it('keeps a DOC zero grid distinct from an empty answer', async () => {
  const lookup = serve({
    timeline: [{ series: 'Volume Intensity', data: [{ date: '20261031T000000Z', value: 0 }] }],
  });
  const result = await tools[1].run('theme:UNKNOWN sourcecountry:AU');
  expect(notices(result)).toBe('sourcecountry:AU is the FIPS code for Austria.');
  expect(lookup).not.toHaveBeenCalled();
});

it('does not warn about zero tone on the mirror', async () => {
  const lookup = serve({}, 429);
  attachMirror(
    mirrorAnswers(
      {
        kind: 'timeline',
        reportedResolution: 'day',
        result: [{ label: 'Average Tone', data: [{ date: '2026-10-31T00:00:00Z', value: 0 }] }],
      },
      1,
      FULL_COVERAGE,
    ),
  );
  const result = await runToolContract(gdeltGetCoverageTimeline, {
    query: 'theme:UNKNOWN sourcecountry:LO',
    mode: 'tone',
    ...ROUTED_WINDOW,
  });
  const notice = notices(result);
  expect(notice).toContain('Slovak Republic');
  expect(notice).not.toMatch(/zero tone|Czechoslovakia|searched portion/);
  expect(lookup).not.toHaveBeenCalled();
});

it('leaves a nonzero unsmoothed DOC tone series alone', async () => {
  serve({
    timeline: [{ series: 'Average Tone', data: [{ date: '20261031T000000Z', value: 0.0001 }] }],
  });
  const result = await runToolContract(gdeltGetCoverageTimeline, {
    query: 'climate',
    mode: 'tone',
    smoothing: 1,
    ...ROUTED_WINDOW,
  });
  expect(result.structuredContent).toMatchObject({ totalCount: 1 });
  expect(result.structuredContent).not.toHaveProperty('notice');
});

it('warns about missing coverage even when smoothed tone has no zeros', async () => {
  serve({ timeline: [{ series: 'Average Tone', data: [{ date: '20261031T020000Z', value: 1 }] }] });
  const result = await runToolContract(gdeltGetCoverageTimeline, {
    query: 'climate',
    mode: 'tone',
    smoothing: 3,
    ...ROUTED_WINDOW,
  });
  expect(notices(result)).toMatch(/moving average.*may include.*without matching coverage/);
});

it('describes historical windows for all timeline modes and sample links from article search', () => {
  expect(gdeltGetCoverageTimeline.description).toContain('all four modes');
  for (const date of ['startDatetime', 'endDatetime'] as const)
    expect(gdeltGetCoverageTimeline.input.shape[date].description).toContain('all four modes');
  expect(gdeltSearchArticles.description).toContain('volume_with_articles');
});

it.each([
  {
    mode: 'volume_raw',
    query: 'measles',
    expected: 'timelinevolraw',
    series: 'Article Count',
    point: { date: '20190101T000000Z', value: 130, norm: 297788 },
    evidence: 'monitored: 297788',
  },
  {
    mode: 'volume_with_articles',
    query: 'quokka',
    expected: 'timelinevolinfo',
    series: 'Volume Intensity',
    point: {
      date: '20190102T000000Z',
      value: 0.0007,
      toparts: [
        {
          title: 'Roger Federer spotted relaxing at Hotel Rottnest pub',
          url: 'https://thewest.com.au/news/wa/roger-federer-spotted-relaxing-at-hotel-rottnest-pub-ng-b881063426z',
        },
      ],
    },
    evidence: 'Roger Federer',
  },
] as const)(
  'passes older dates through to $mode and returns dated evidence',
  async ({ mode, query, expected, series, point, evidence }) => {
    const startDatetime = '20190101000000';
    const endDatetime = '20190201000000';
    const fetch = vi.fn(async (_url: string) =>
      Response.json({
        query_details: { date_resolution: 'day' },
        timeline: [{ series, data: [point] }],
      }),
    );
    vi.stubGlobal('fetch', fetch);
    const result = await runToolContract(gdeltGetCoverageTimeline, {
      mode,
      query,
      startDatetime,
      endDatetime,
    });
    const params = new URL(fetch.mock.calls[0]![0]).searchParams;
    expect(Object.fromEntries(params)).toMatchObject({
      mode: expected,
      startdatetime: startDatetime,
      enddatetime: endDatetime,
    });
    expect(result.structuredContent).toMatchObject({
      series: [{ data: [{ date: expect.stringMatching(/^2019-01-0[12]/), value: point.value }] }],
    });
    expect(JSON.stringify(result.content)).toContain(evidence);
  },
);
