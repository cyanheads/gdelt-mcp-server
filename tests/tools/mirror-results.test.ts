/**
 * @fileoverview Exercise mirror-first DOC tools from GKG records through the wire response.
 * @module tests/tools/mirror-results.test
 */

import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { gdeltGetToneDistribution } from '@/mcp-server/tools/definitions/get-tone-distribution.tool.js';
import { gdeltSearchArticles } from '@/mcp-server/tools/definitions/search-articles.tool.js';
import { parseGkgFile } from '@/services/gkg-mirror/gkg-feed.js';
import { executeMirrorRequest } from '@/services/gkg-mirror/gkg-mirror-queries.js';
import { attachMirror, ROUTED_WINDOW, useRoutedDoc } from '../helpers/doc-source-fakes.js';
import {
  type GkgMirrorFixture,
  gkgSlotsBetween,
  openGkgMirrorFixture,
  seedGkgBothFeeds,
  seedGkgRows,
} from '../helpers/gkg-mirror-fixture.js';
import { contentText } from './markdown-render.js';

function record(slot: string, id: string, tone: string): string {
  const columns = Array<string>(27).fill('');
  columns[0] = `${slot}-1`;
  columns[1] = slot;
  columns[3] = 'indiatimes.com';
  columns[4] = `https://timesofindia.indiatimes.com/${id}`;
  columns[7] = 'TAX_FNCACT;';
  columns[15] = tone;
  columns[26] = `<PAGE_TITLE>${id}</PAGE_TITLE>`;
  return columns.join('\t');
}

describe('mirror-first results from article records', () => {
  const doc = useRoutedDoc();
  let fixture: GkgMirrorFixture;
  beforeAll(async () => {
    fixture = await openGkgMirrorFixture();
    const { startDatetime, endDatetime } = ROUTED_WINDOW;
    seedGkgBothFeeds(fixture.handle, gkgSlotsBetween(startDatetime, endDatetime));
    const tsv = [
      record('20261031120000', 'early', '-2.1'),
      record('20261031121500', 'later', '-2.9'),
      record('20261031123000', 'neutral', '0'),
      record('20261031124500', 'positive', '3.5'),
      record('20261031130000', 'missing', ''),
    ].join('\n');
    const { rows } = parseGkgFile(tsv, (name) => (name === 'indiatimes.com' ? 'IN' : null));
    await seedGkgRows(fixture.store, rows);
  });
  afterAll(async () => fixture.cleanup());

  it('returns the host and the common name’s country without a DOC request', async () => {
    const fetch = doc.answerDoc('refuse');
    attachMirror((request) => executeMirrorRequest(fixture.handle, request));
    const result = await runToolContract(gdeltSearchArticles, {
      ...ROUTED_WINDOW,
      query: 'domainis:timesofindia.indiatimes.com',
      sort: 'dateDesc',
      maxRecords: 1,
    });
    expect(result.structuredContent).toMatchObject({
      source: 'gkg_mirror',
      articles: [
        { title: 'missing', domain: 'timesofindia.indiatimes.com', sourcecountry: 'India' },
      ],
    });
    expect(contentText(result)).toContain(
      '**Source:** timesofindia.indiatimes.com | **Country:** India',
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps the full histogram summary when selecting a negative bin or paging past it', async () => {
    const fetch = doc.answerDoc('refuse');
    attachMirror((request) => executeMirrorRequest(fixture.handle, request));
    const base = { ...ROUTED_WINDOW, query: 'theme:TAX_FNCACT' };
    const selected = await runToolContract(gdeltGetToneDistribution, { ...base, bins: [-3] });
    const page = await runToolContract(gdeltGetToneDistribution, { ...base, limit: 1, offset: 1 });
    for (const result of [selected, page]) {
      expect(result.structuredContent).toMatchObject({
        source: 'gkg_mirror',
        summary: { neutralPct: 25, peakNegativeBin: -3, peakPositiveBin: 3 },
      });
      expect(contentText(result)).toContain('**Peak negative bin:** -3');
      expect(contentText(result)).toContain('**Neutral articles (bins -2 to +2):** 25%');
    }
    expect(selected.structuredContent).toMatchObject({
      histogram: [{ bin: -3, count: 2, articles: [{ title: 'later' }, { title: 'early' }] }],
    });
    expect(contentText(selected)).toMatch(/Bin -3:.*2 articles.*\[later\].*\[early\]/s);
    expect(page.structuredContent).toMatchObject({ histogram: [{ bin: 0, count: 1 }] });
    expect(contentText(page)).not.toContain('Bin -3:');
    expect(fetch).not.toHaveBeenCalled();
  });
});
