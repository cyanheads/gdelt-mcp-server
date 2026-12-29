/**
 * @fileoverview Empty optional dates through the argument repair and request boundary.
 * @module tests/tools/blank-dates.test
 */

import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { getServerConfig } from '@/config/server-config.js';
import { gdeltGetCoverageBreakdown } from '@/mcp-server/tools/definitions/get-coverage-breakdown.tool.js';
import { gdeltGetCoverageTimeline } from '@/mcp-server/tools/definitions/get-coverage-timeline.tool.js';
import { gdeltGetToneDistribution } from '@/mcp-server/tools/definitions/get-tone-distribution.tool.js';
import { gdeltGetTvBreakdown } from '@/mcp-server/tools/definitions/get-tv-breakdown.tool.js';
import { gdeltGetTvClips } from '@/mcp-server/tools/definitions/get-tv-clips.tool.js';
import { gdeltGetTvContext } from '@/mcp-server/tools/definitions/get-tv-context.tool.js';
import { gdeltSearchArticles } from '@/mcp-server/tools/definitions/search-articles.tool.js';
import { gdeltSearchSentences } from '@/mcp-server/tools/definitions/search-sentences.tool.js';
import { gdeltSearchTv } from '@/mcp-server/tools/definitions/search-tv.tool.js';
import { initGdeltContextService } from '@/services/gdelt/gdelt-context-service.js';
import { initGdeltTvService } from '@/services/gdelt/gdelt-tv-service.js';
import { useRoutedDoc } from '../helpers/doc-source-fakes.js';
import { contentText } from './markdown-render.js';

const stations = ['CNN'];

describe('optional date bounds', () => {
  const doc = useRoutedDoc();
  beforeEach(() => {
    initGdeltContextService({} as never, {} as never, getServerConfig());
    initGdeltTvService({} as never, {} as never, getServerConfig());
  });

  for (const [tool, options] of [
    [gdeltSearchArticles, {}],
    [gdeltGetCoverageTimeline, { mode: 'volume' }],
    [gdeltGetCoverageBreakdown, { breakdownBy: 'country' }],
    [gdeltGetToneDistribution, {}],
    [gdeltSearchSentences, {}],
    [gdeltSearchTv, { stations }],
    [gdeltGetTvBreakdown, { stations, breakdownBy: 'station' }],
    [gdeltGetTvClips, { stations }],
    [gdeltGetTvContext, { stations }],
  ] as const) {
    describe(tool.name, () => {
      const base = { query: 'quokka', timespan: '1d', ...options };

      it('sends only the relative window when both date fields are blank', async () => {
        const fetch = doc.answerDoc({ body: {} });
        const result = await runToolContract(tool, { ...base, startDatetime: '', endDatetime: '' });
        expect(result.isError).toBeFalsy();
        const params = new URL(String(fetch.mock.calls[0]?.[0])).searchParams;
        expect(params.get('timespan')).toBe('1d');
        expect(params.has('startdatetime')).toBe(false);
        expect(params.has('enddatetime')).toBe(false);
        expect(result.structuredContent).not.toHaveProperty('startDatetime', '');
        expect(result.structuredContent).not.toHaveProperty('endDatetime', '');
        expect(contentText(result)).not.toMatch(/(?:start|end)Datetime[:=] *""/i);
      });

      it.each([
        ['20260101000000', '', 'invalid_date_range'],
        ['', '20260101000000', 'invalid_date_range'],
        ['bad', '', 'invalid_arguments'],
        ['', '20260101', 'invalid_arguments'],
      ])('still refuses %j to %j before dispatch', async (startDatetime, endDatetime, reason) => {
        const fetch = doc.answerDoc({ body: {} });
        const result = await runToolContract(tool, { ...base, startDatetime, endDatetime });
        expect(result).toMatchObject({
          isError: true,
          structuredContent: { error: { data: { reason } } },
        });
        expect(contentText(result)).toContain(reason);
        expect(fetch).not.toHaveBeenCalled();
      });
    });
  }
});
