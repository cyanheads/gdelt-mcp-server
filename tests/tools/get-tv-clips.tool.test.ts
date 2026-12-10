/**
 * @fileoverview Tests for gdelt_get_tv_clips tool.
 * @module tests/tools/get-tv-clips.tool.test
 */

import { createMockContext, getEnrichment, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { gdeltGetTvClips } from '@/mcp-server/tools/definitions/get-tv-clips.tool.js';
import { parseGdeltJson } from '@/services/gdelt/gdelt-fetch.js';
import { disposeGdeltPacer, initGdeltPacer } from '@/services/gdelt/gdelt-pacer.js';
import {
  disposeGdeltResponseCache,
  initGdeltResponseCache,
} from '@/services/gdelt/gdelt-response-cache.js';
import * as tvServiceModule from '@/services/gdelt/gdelt-tv-service.js';
import { initGdeltTvService } from '@/services/gdelt/gdelt-tv-service.js';
import {
  contentText,
  hrefFor,
  literalHtml,
  renderingFailures,
  renderMarkdown,
} from './markdown-render.js';
import { CNN_RANGE, expectNotice, freezeClock } from './station-range-fixtures.js';

const CLIP = {
  show: 'Anderson Cooper 360',
  station: 'CNN',
  stationName: 'CNN',
  date: '2024-01-15T20:00:00Z',
  snippet: 'The vaccine rollout continues as health officials…',
  archiveUrl: 'https://archive.org/details/CNN_20240115',
  thumbnail: 'https://archive.org/thumb/CNN_20240115.jpg',
};

describe('gdeltGetTvClips', () => {
  it('preserves the default request count', async () => {
    mockClips([]);
    const result = await runToolContract(gdeltGetTvClips, { query: 'climate' });
    expect(result.isError).toBeFalsy();
    expect(gdeltGetTvClips.input.parse({ query: 'climate' }).maxRecords).toBe(50);
    expect(tvServiceModule.getGdeltTvService().getTvClips).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ maxRecords: 50 }),
      expect.anything(),
    );
  });

  it('returns every same-second record on both surfaces', async () => {
    const fetched = Array.from({ length: 3000 }, (_, i) => ({
      ...CLIP,
      archiveUrl: `https://archive.org/details/retained-${i}`,
      snippet: `record ${i} ${'ü'.repeat(500)}`,
      date: '2024-01-15T20:00:00Z',
    }));
    mockClips(fetched);
    const result = await runToolContract(gdeltGetTvClips, {
      query: 'climate',
      maxRecords: 3000,
      sort: 'dateDesc',
      startDatetime: '20240115000000',
      endDatetime: '20240116000000',
    });
    expect(result.isError).toBeFalsy();
    const sc = result.structuredContent as { clips: typeof fetched; totalCount: number };
    expect(sc.clips).toEqual(fetched);
    expect(sc.totalCount).toBe(3000);
    expect(sc).not.toHaveProperty('withheldCount');
    const text = contentText(result);
    expect(text.match(/^### /gm)).toHaveLength(3000);
    // Every record's URL, read off the text in one pass: a search per record is quadratic.
    const printed = new Set(Array.from(text.matchAll(/retained-(\d+)/g), (m) => Number(m[1])));
    expect([...printed].sort((a, b) => a - b)).toEqual(fetched.map((_, i) => i));
  });
  beforeEach(() => {
    vi.spyOn(tvServiceModule, 'getGdeltTvService').mockReturnValue({
      getTvClips: vi.fn().mockResolvedValue({ clips: [CLIP] }),
    } as unknown as tvServiceModule.GdeltTvService);
  });

  it('returns clips for a valid query', async () => {
    const ctx = createMockContext({ errors: gdeltGetTvClips.errors });
    const input = gdeltGetTvClips.input.parse({ query: 'vaccine' });
    const result = await gdeltGetTvClips.handler(input, ctx);
    expect(result.clips).toHaveLength(1);
    expect(result.clips[0]?.station).toBe('CNN');
  });

  it('populates enrichment with query echo and clip count', async () => {
    const ctx = createMockContext({ errors: gdeltGetTvClips.errors });
    const input = gdeltGetTvClips.input.parse({ query: 'vaccine' });
    await gdeltGetTvClips.handler(input, ctx);
    const enrichment = getEnrichment(ctx);
    expect(enrichment.effectiveQuery).toBe('vaccine');
    expect(enrichment.totalCount).toBe(1);
  });

  it('passes stations and maxRecords to the service', async () => {
    const svc = {
      getTvClips: vi.fn().mockResolvedValue({ clips: [CLIP] }),
    } as unknown as tvServiceModule.GdeltTvService;
    vi.spyOn(tvServiceModule, 'getGdeltTvService').mockReturnValue(svc);

    const ctx = createMockContext({ errors: gdeltGetTvClips.errors });
    const input = gdeltGetTvClips.input.parse({
      query: 'test',
      stations: ['CNN'],
      maxRecords: 10,
      sort: 'dateDesc',
    });
    await gdeltGetTvClips.handler(input, ctx);
    expect(svc.getTvClips).toHaveBeenCalledWith(
      expect.objectContaining({ stations: ['CNN'], maxRecords: 10, sort: 'dateDesc' }),
      ctx,
    );
  });

  describe('zero-match answer', () => {
    beforeEach(() => {
      vi.spyOn(tvServiceModule, 'getGdeltTvService').mockReturnValue({
        getTvClips: vi.fn().mockResolvedValue({ clips: [] }),
        stationRanges: vi.fn().mockResolvedValue(CNN_RANGE),
      } as unknown as tvServiceModule.GdeltTvService);
    });

    it('returns an empty clip list with echoes and the archive-window guidance', async () => {
      const result = await runToolContract(gdeltGetTvClips, {
        query: 'zqxwvjkplmq',
        stations: ['CNN'],
        startDatetime: '20240901000000',
        endDatetime: '20241001000000',
      });
      expect(result.isError).toBeFalsy();
      expect(result.structuredContent).toEqual({
        clips: [],
        effectiveQuery: 'zqxwvjkplmq',
        totalCount: 0,
        notice: expect.stringMatching(
          /No TV clips matched "zqxwvjkplmq".*coverage varies by station/,
        ),
      });
      const text = result.content.map((b) => (b as { text?: string }).text ?? '').join('\n');
      expect(text).toContain('No clips returned.');
      expect(text.match(/^> /gm)).toHaveLength(1);
      // The caller already pinned a window: the guidance checks it rather than asking for one.
      const notice = (result.structuredContent as { notice: string }).notice;
      expect(notice).not.toMatch(/supply explicit/);
      expect(notice).toMatch(
        /check that 20240901000000–20241001000000 falls inside the selected stations' monitoring dates/,
      );
    });

    it('names the resolved date range when a timespan was used', async () => {
      const ctx = createMockContext({ errors: gdeltGetTvClips.errors });
      const input = gdeltGetTvClips.input.parse({ query: 'noresults', timespan: '1y' });
      const result = await gdeltGetTvClips.handler(input, ctx);
      expect(result.clips).toEqual([]);
      expect(getEnrichment(ctx).notice).toMatch(
        /Timespan "1y" resolved to \d{4}-\d{2}-\d{2} – \d{4}-\d{2}-\d{2}/,
      );
      expect(getEnrichment(ctx).notice).toMatch(/supply explicit startDatetime\/endDatetime/);
    });

    it('no longer declares a no_clips contract entry', () => {
      expect(gdeltGetTvClips.errors?.map((e) => e.reason)).not.toContain('no_clips');
    });

    it('describes the empty case on the notice field', () => {
      expect(gdeltGetTvClips.enrichment?.notice?.description).toMatch(/no clips matched/i);
    });
  });

  it('sets cap-hit notice when returned clips equal maxRecords', async () => {
    // Build an array of maxRecords clips
    const maxRecords = 3;
    const clips = Array.from({ length: maxRecords }, (_, i) => ({
      ...CLIP,
      date: `2024-01-${String(i + 1).padStart(2, '0')}T00:00:00Z`,
    }));
    vi.spyOn(tvServiceModule, 'getGdeltTvService').mockReturnValue({
      getTvClips: vi.fn().mockResolvedValue({ clips }),
    } as unknown as tvServiceModule.GdeltTvService);

    const ctx = createMockContext({ errors: gdeltGetTvClips.errors });
    const input = gdeltGetTvClips.input.parse({ query: 'test', maxRecords });
    await gdeltGetTvClips.handler(input, ctx);
    const enrichment = getEnrichment(ctx);
    expect(enrichment.notice).toMatch(/cap reached/);
  });

  it('does not set notice when returned clips are below maxRecords', async () => {
    const ctx = createMockContext({ errors: gdeltGetTvClips.errors });
    const input = gdeltGetTvClips.input.parse({ query: 'vaccine', maxRecords: 10 });
    // mock returns 1 clip, maxRecords is 10
    await gdeltGetTvClips.handler(input, ctx);
    const enrichment = getEnrichment(ctx);
    expect(enrichment.notice).toBeUndefined();
  });

  it('formats output with all required clip fields', () => {
    const output = { clips: [CLIP] };
    const blocks = gdeltGetTvClips.format!(output);
    const text = (blocks[0] as { text: string }).text;
    expect(text).toContain('Anderson Cooper 360');
    expect(text).toContain('CNN');
    expect(text).toContain(CLIP.date);
    expect(text).toContain(CLIP.snippet);
    expect(text).toContain(CLIP.archiveUrl);
    expect(text).toContain(CLIP.thumbnail);
  });

  it('handles sparse clip (no thumbnail) in format without error', () => {
    const sparseClip = { ...CLIP };
    delete (sparseClip as { thumbnail?: string }).thumbnail;
    const output = { clips: [sparseClip] };
    const blocks = gdeltGetTvClips.format!(output);
    expect(blocks).toHaveLength(1);
  });

  /**
   * Cap-hit overflow at the schema ceiling. The notice used to say "Increase maxRecords up to
   * 3000" unconditionally — including at maxRecords: 3000, where it instructed the caller to
   * raise the value already in use. GDELT has no cursor, so the only real route past 3000 is a
   * narrower date window; these cases pin that the ceiling branch says so and hands back the
   * exact windows to use.
   */
  describe('overflow at the 3000 ceiling', () => {
    const CEILING = 3000;

    /** 3,000 clips aired inside every window these cases request, so none is dropped. */
    async function runAtCeiling(extra: Record<string, unknown>, date = '2020-01-01T12:00:00Z') {
      const clips = Array.from({ length: CEILING }, (_, i) => ({
        ...CLIP,
        date,
        archiveUrl: `https://archive.org/details/CNN_${i}`,
      }));
      vi.spyOn(tvServiceModule, 'getGdeltTvService').mockReturnValue({
        getTvClips: vi.fn().mockResolvedValue({ clips }),
        stationRanges: vi.fn().mockResolvedValue(CNN_RANGE),
      } as unknown as tvServiceModule.GdeltTvService);

      const ctx = createMockContext({ errors: gdeltGetTvClips.errors });
      const input = gdeltGetTvClips.input.parse({
        query: 'vaccine',
        stations: ['CNN'],
        maxRecords: CEILING,
        ...extra,
      });
      await gdeltGetTvClips.handler(input, ctx);
      return getEnrichment(ctx);
    }

    it('never tells the caller to raise maxRecords once it is already at 3000', async () => {
      const enrichment = await runAtCeiling({
        startDatetime: '20200101000000',
        endDatetime: '20200201000000',
      });
      expect(enrichment.notice).not.toMatch(/[Ii]ncrease maxRecords|[Rr]aise maxRecords/);
      expect(enrichment.notice).toMatch(/ceiling/);
    });

    it('hands back halves on an uncut page when the cap was filled with out-of-window clips', async () => {
      const enrichment = await runAtCeiling(
        { startDatetime: '20200101000000', endDatetime: '20200103000000' },
        '2020-01-05T00:00:00Z',
      );
      expect(enrichment.totalCount).toBe(0);
      expect(enrichment.withheldCount).toBeUndefined();
      expect(enrichment.continuationWindows).toHaveLength(2);
      expect(enrichment.notice).toMatch(
        /GDELT returned 3000 clips — maxRecords is already at its 3000 ceiling/,
      );
      expect(enrichment.notice).toMatch(
        /returned 3000 clips aired outside 20200101000000–20200103000000/,
      );
    });

    /**
     * GDELT TV answers whole clock hours, so halves that met at a second inside an hour would
     * both fetch that hour and hit the same cap. The split falls on the hour nearest the middle,
     * and the halves share no second: the drop keeps each to its own seconds exactly.
     */
    it('splits the window on the hour nearest its middle, the halves sharing no second', async () => {
      const enrichment = await runAtCeiling({
        startDatetime: '20200101000000',
        endDatetime: '20200103000000',
      });
      expect(enrichment.continuationWindows).toEqual([
        { startDatetime: '20200101000000', endDatetime: '20200101235959' },
        { startDatetime: '20200102000000', endDatetime: '20200103000000' },
      ]);
      expect(enrichment.notice).toMatch(/whole UTC periods/);
    });

    it('uses a signed, spaced relative TV window for ceiling continuations', async () => {
      freezeClock();
      const enrichment = await runAtCeiling({ timespan: '+2 days' }, '2026-11-09T00:00:00Z');
      expect(enrichment.continuationWindows).toEqual([
        { startDatetime: '20261108120000', endDatetime: '20261109115959' },
        { startDatetime: '20261109120000', endDatetime: '20261110120000' },
      ]);
    });

    it('returns all same-hour clips at the ceiling and explains why narrower windows cannot reach more', async () => {
      const enrichment = await runAtCeiling(
        { startDatetime: '20200101010500', endDatetime: '20200101015000' },
        '2020-01-01T01:30:00Z',
      );
      expect(enrichment.totalCount).toBe(3000);
      expect(enrichment.continuationWindows).toBeUndefined();
      expect(enrichment.notice).toMatch(/not retrievable/);
    });

    it('offers no halves when an uncut page at the ceiling has no clock hour inside its window', async () => {
      const enrichment = await runAtCeiling(
        { startDatetime: '20200101010500', endDatetime: '20200101015000' },
        '2020-01-01T01:55:00Z',
      );
      expect(enrichment.withheldCount).toBeUndefined();
      expect(enrichment.continuationWindows).toBeUndefined();
      expect(enrichment.notice).toMatch(/not retrievable/);
    });

    it('says how to pin a window when the call never set one, and emits no windows', async () => {
      const enrichment = await runAtCeiling({});
      expect(enrichment.continuationWindows).toBeUndefined();
      expect(enrichment.notice).toMatch(/startDatetime\/endDatetime/);
    });

    it('still recommends raising maxRecords below the ceiling', async () => {
      const clips = Array.from({ length: 50 }, (_, i) => ({
        ...CLIP,
        archiveUrl: `https://archive.org/details/CNN_${i}`,
      }));
      vi.spyOn(tvServiceModule, 'getGdeltTvService').mockReturnValue({
        getTvClips: vi.fn().mockResolvedValue({ clips }),
      } as unknown as tvServiceModule.GdeltTvService);

      const ctx = createMockContext({ errors: gdeltGetTvClips.errors });
      const input = gdeltGetTvClips.input.parse({ query: 'vaccine', maxRecords: 50 });
      await gdeltGetTvClips.handler(input, ctx);
      const enrichment = getEnrichment(ctx);
      expect(enrichment.notice).toMatch(/Raise maxRecords \(up to 3000\)/);
      expect(enrichment.notice).not.toMatch(/byte|withheld/);
      expect(enrichment.continuationWindows).toBeUndefined();
    });
  });

  /**
   * Upstream text reaches content[] as literal text: every upstream value in format() goes
   * through the shared escaper, while structuredContent keeps the raw value.
   */
  describe('Markdown escaping at the content[] boundary', () => {
    const HOSTILE = {
      show: '*Breaking* [Live]',
      station: 'CNN',
      stationName: 'CNN <b>#</b>',
      date: '2024-01-15T20:00:00Z',
      snippet: 'line one\n- line two [x](y) <i>tag</i> &copy;',
      archiveUrl: 'https://archive.org/details/CNN_X#start/1/end/36',
      thumbnail: 'https://archive.org/thumb/CNN_(X).jpg',
    };

    it('renders plain upstream values byte-identically to the expected format()', () => {
      const blocks = gdeltGetTvClips.format!({ clips: [CLIP] });
      expect((blocks[0] as { text: string }).text).toBe(
        '## GDELT TV Clips\n\n### Anderson Cooper 360 — CNN (CNN)\n**Date:** 2024-01-15T20:00:00Z\n' +
          '**Snippet:** The vaccine rollout continues as health officials…\n' +
          '**View clip:** https://archive.org/details/CNN_20240115\n' +
          '**Thumbnail:** https://archive.org/thumb/CNN_20240115.jpg',
      );
    });

    it('escapes markup in every upstream field of content[] and leaves structuredContent raw', async () => {
      mockClips([HOSTILE]);
      const result = await runToolContract(gdeltGetTvClips, { query: 'x', stations: ['CNN'] });
      expect((result.structuredContent as { clips: unknown[] }).clips).toEqual([HOSTILE]);
      expect((result.content[0] as { text: string }).text).toBe(
        [
          '## GDELT TV Clips',
          '',
          String.raw`### \*Breaking\* \[Live\] — CNN \<b>#\</b> (CNN)`,
          '**Date:** 2024-01-15T20:00:00Z',
          String.raw`**Snippet:** line one - line two \[x\](y) \<i>tag\</i> \&copy;`,
          '**View clip:** https://archive.org/details/CNN_X#start/1/end/36',
          '**Thumbnail:** <https://archive.org/thumb/CNN_(X).jpg>',
        ].join('\n'),
      );
    });

    it.each([true, false])(
      'keeps a snippet line break from opening a list, under a CommonMark parser (GFM autolinks: %s)',
      async (gfmAutolinks) => {
        mockClips([HOSTILE]);
        const result = await runToolContract(gdeltGetTvClips, { query: 'x', stations: ['CNN'] });
        const html = renderMarkdown(contentText(result), { gfmAutolinks });
        expect(html).toContain(`<h3>${literalHtml('*Breaking* [Live] — CNN <b>#</b> (CNN)')}</h3>`);
        expect(html).toContain(
          `<strong>Snippet:</strong> ${literalHtml('line one - line two [x](y) <i>tag</i> &copy;')}`,
        );
        expect(html).toContain(
          `<a href="${hrefFor(HOSTILE.thumbnail)}">${literalHtml(HOSTILE.thumbnail)}</a>`,
        );
        expect(html).not.toMatch(/<(ul|li|i|em)>|<a href="y"/);
      },
    );

    it('displays a caption URL in a snippet as written, with no backslash in a GFM link', async () => {
      const snippet = 'FOR MORE GO TO WWW.CNN.COM/_LIVE TONIGHT';
      mockClips([{ ...CLIP, snippet }]);
      const result = await runToolContract(gdeltGetTvClips, { query: 'x', stations: ['CNN'] });
      const clips = (result.structuredContent as { clips: Array<{ snippet: string }> }).clips;
      expect(clips[0]?.snippet).toBe(snippet);
      const line = contentText(result)
        .split('\n')
        .find((l) => l.startsWith('**Snippet:**'));
      expect(line).toBe(String.raw`**Snippet:** FOR MORE GO TO WWW\.CNN.COM/\_LIVE TONIGHT`);
      expect(
        renderingFailures(
          line ?? '',
          `<p><strong>Snippet:</strong> ${literalHtml(snippet)}</p>`,
          `Snippet: ${snippet}`,
        ),
      ).toEqual([]);
    });
  });

  describe('complete fetched records', () => {
    it('returns an oversized record beside all following records', async () => {
      const fetched = [
        { ...longClip(0, NOON), snippet: 'a'.repeat(60_000) },
        longClip(1, NOON),
        longClip(2, NOON),
      ];
      mockClips(fetched);
      const result = await runToolContract(gdeltGetTvClips, { query: 'climate', maxRecords: 3000 });
      expect(result.isError).toBeFalsy();
      const sc = result.structuredContent as ClipPage;
      expect(sc.clips).toEqual(fetched);
      expect(sc.totalCount).toBe(3);
      expect(sc).not.toHaveProperty('withheldCount');
      expect(sc).not.toHaveProperty('continuationWindows');
      expect(sc).not.toHaveProperty('notice');
      expect(contentText(result)).toContain('a'.repeat(60_000));
      expect(contentText(result).match(/^### /gm)).toHaveLength(3);
    });

    it.each(['dateDesc', 'dateAsc', 'relevance'] as const)(
      'returns all fetched records below the cap without a continuation under %s',
      async (sort) => {
        const fetched = Array.from({ length: 200 }, (_, i) => longClip(i, NOON));
        mockClips(fetched);
        const result = await runToolContract(gdeltGetTvClips, {
          query: 'climate',
          maxRecords: 3000,
          sort,
        });
        const sc = result.structuredContent as ClipPage;
        expect(sc.clips).toEqual(fetched);
        expect(sc.totalCount).toBe(200);
        expect(sc).not.toHaveProperty('withheldCount');
        expect(sc).not.toHaveProperty('notice');
        expect(sc).not.toHaveProperty('continuationWindows');
        expect(contentText(result).match(/^### /gm)).toHaveLength(200);
      },
    );

    it.each(['dateDesc', 'dateAsc', 'relevance'] as const)(
      'walks cap continuations under %s across multiple clock hours',
      async (sort) => {
        const all = Array.from({ length: 7200 }, (_, i) =>
          CLIP_AT(secondsAfter(DAY, 1 + i * 2), i),
        );
        const upstream = measuredTvUpstream(all);
        vi.spyOn(tvServiceModule, 'getGdeltTvService').mockReturnValue({
          getTvClips: upstream,
        } as unknown as tvServiceModule.GdeltTvService);
        const queue = [{ startDatetime: '20240701000000', endDatetime: '20240701040000' }];
        const seen = new Set<string>();
        let calls = 0;
        while (queue.length) {
          const window = queue.shift()!;
          const result = await runToolContract(gdeltGetTvClips, {
            query: 'climate',
            stations: ['CNN'],
            maxRecords: 3000,
            sort,
            ...window,
          });
          calls++;
          expect(result.isError).toBeFalsy();
          const sc = result.structuredContent as ClipPage;
          expect(contentText(result).match(/^### /gm)?.length ?? 0).toBe(sc.clips.length);
          for (const clip of sc.clips) seen.add(clip.archiveUrl);
          if (sc.continuationWindows) queue.push(...sc.continuationWindows);
          expect(calls).toBeLessThan(20);
        }
        expect(calls).toBe(7);
        expect(upstream).toHaveBeenCalledTimes(calls);
        expect([...seen].sort()).toEqual(all.map((c) => c.archiveUrl).sort());
      },
    );
  });

  /**
   * GDELT TV answers a window in whole clock hours — the start floored to the hour, the end's
   * hour included in full — and rejects a window under 30 minutes. A window under two hours goes
   * out widened to whole hours; a longer one goes out as given, so a 7-day window is not pushed
   * into GDELT's daily answer. The caller's exact window is what the drop keeps.
   */
  describe('the window sent to GDELT', () => {
    it.each([
      ['20240116010500', '20240116012000', '20240116010000', '20240116015959'],
      ['20240116010500', '20240116031000', '20240116010500', '20240116031000'],
      ['20240116010000', '20240116020000', '20240116010000', '20240116015959'],
      ['20191215003000', '20191222003000', '20191215003000', '20191222003000'],
      // Exactly 3 × 365 days ending on the hour: the end goes a second earlier at the threshold too.
      ['20161201000000', '20191201000000', '20161201000000', '20191130235959'],
    ])('requests %s–%s as %s–%s', async (start, end, sentStart, sentEnd) => {
      const upstream = vi.fn().mockResolvedValue({ clips: [] });
      vi.spyOn(tvServiceModule, 'getGdeltTvService').mockReturnValue({
        getTvClips: upstream,
      } as unknown as tvServiceModule.GdeltTvService);
      await runToolContract(gdeltGetTvClips, {
        query: 'x',
        stations: ['CNN'],
        startDatetime: start,
        endDatetime: end,
      });
      expect(upstream).toHaveBeenCalledWith(
        expect.objectContaining({ startDatetime: sentStart, endDatetime: sentEnd }),
        expect.anything(),
      );
    });

    it('answers a 15-minute window with only the clips inside it', async () => {
      const all = Array.from({ length: 12 }, (_, i) =>
        CLIP_AT(secondsAfter('2024-01-16T01:00:00Z', i * 300), i),
      );
      vi.spyOn(tvServiceModule, 'getGdeltTvService').mockReturnValue({
        getTvClips: measuredTvUpstream(all),
      } as unknown as tvServiceModule.GdeltTvService);
      const result = await runToolContract(gdeltGetTvClips, {
        query: 'x',
        stations: ['CNN'],
        sort: 'dateAsc',
        startDatetime: '20240116011000',
        endDatetime: '20240116012500',
      });
      expect(result.isError).toBeFalsy();
      expect((result.structuredContent as ClipPage).clips.map((c) => c.date)).toEqual([
        '2024-01-16T01:10:00Z',
        '2024-01-16T01:15:00Z',
        '2024-01-16T01:20:00Z',
        '2024-01-16T01:25:00Z',
      ]);
    });

    /**
     * A window ending exactly on the hour is sent a second short, so GDELT does not answer the
     * whole next hour for one second of the window. The clip at that exact end second is not
     * fetched — consistent with GDELT's documented exclusive ENDDATETIME.
     */
    it('leaves out the end second of a window ending exactly on the hour, and fetches only the hour before', async () => {
      const all = [
        CLIP_AT('2024-01-16T00:59:59Z', 1),
        CLIP_AT('2024-01-16T01:00:00Z', 2),
        CLIP_AT('2024-01-16T01:30:00Z', 3),
      ];
      const upstream = measuredTvUpstream(all);
      vi.spyOn(tvServiceModule, 'getGdeltTvService').mockReturnValue({
        getTvClips: upstream,
      } as unknown as tvServiceModule.GdeltTvService);
      const result = await runToolContract(gdeltGetTvClips, {
        query: 'x',
        stations: ['CNN'],
        sort: 'dateDesc',
        startDatetime: '20240116000000',
        endDatetime: '20240116010000',
      });
      expect((result.structuredContent as ClipPage).clips.map((c) => c.date)).toEqual([
        '2024-01-16T00:59:59Z',
      ]);
      expect(result.structuredContent).not.toHaveProperty('notice');
    });
  });

  /**
   * GDELT TV answers whole clock hours, so it returns clips aired outside a window whose edges
   * are not on the hour. Clips dated outside the resolved window are dropped,
   * and the notice says how many — as an expected edge effect, not missing results.
   */
  describe('clips dated outside the resolved window', () => {
    const WINDOW = { startDatetime: '20240701000000', endDatetime: '20240701120000' };

    it('drops them from both surfaces and counts them in the notice', async () => {
      const inside = [CLIP_AT('2024-07-01T11:59:00Z', 1), CLIP_AT('2024-07-01T06:00:00Z', 2)];
      const outside = [CLIP_AT('2024-07-01T12:49:08Z', 3), CLIP_AT('2024-07-01T12:10:00Z', 4)];
      mockClips([...outside, ...inside]);
      const result = await runToolContract(gdeltGetTvClips, {
        query: 'x',
        stations: ['CNN'],
        sort: 'dateDesc',
        ...WINDOW,
      });
      const sc = result.structuredContent as ClipPage;
      expect(sc.clips).toEqual(inside);
      expect(sc.totalCount).toBe(2);
      expect(sc).not.toHaveProperty('withheldCount');
      expect(sc.notice).toMatch(
        /GDELT answers this window in whole clock hours, so it also returned 2 clips aired outside 20240701000000–20240701120000; they were dropped/,
      );
      // A caller following a continuation window must not read its own seam as a fault.
      expect(sc.notice).toMatch(/not a sign of missing results/);
      const text = contentText(result);
      expect(text).not.toContain('12:49:08');
    });

    /**
     * Measured live: GDELT answers a window over 7 days in whole UTC days — a 31-day window
     * starting 18:00 returned clips from 00:00:32 of its first day and 23:51:17 of its last.
     */
    it('names whole UTC days for a window over 7 days', async () => {
      const inside = [CLIP_AT('2020-01-15T05:59:00Z', 1), CLIP_AT('2019-12-15T18:00:00Z', 2)];
      const outside = [CLIP_AT('2020-01-15T23:51:17Z', 3), CLIP_AT('2019-12-15T00:00:32Z', 4)];
      mockClips([outside[0], ...inside, outside[1]]);
      const result = await runToolContract(gdeltGetTvClips, {
        query: 'impeachment',
        stations: ['CNN'],
        sort: 'dateDesc',
        startDatetime: '20191215180000',
        endDatetime: '20200115060000',
      });
      const sc = result.structuredContent as ClipPage;
      expect(sc.clips).toEqual(inside);
      expect(sc.notice).toBe(
        'GDELT answers this window in whole UTC days, so it also returned 2 clips aired outside 20191215180000–20200115060000; they were dropped. That is expected at any window edge not at midnight UTC — including the edges continuationWindows hands back — and not a sign of missing results.',
      );
    });

    it('states the resolution rule in the tool description', () => {
      expect(gdeltGetTvClips.description).toMatch(
        /whole clock hours when it spans up to 7 days, whole UTC days when shorter than 3 years, and whole UTC months beyond/,
      );
      expect(gdeltGetTvClips.description).toMatch(/still spend maxRecords/);
    });

    it('still detects the maxRecords cap from the upstream count before the drop', async () => {
      const inside = Array.from({ length: 6 }, (_, i) => CLIP_AT(`2024-07-01T0${i}:00:00Z`, i));
      const outside = Array.from({ length: 4 }, (_, i) =>
        CLIP_AT(`2024-07-01T12:1${i}:00Z`, 10 + i),
      );
      mockClips([...outside, ...inside]);
      const result = await runToolContract(gdeltGetTvClips, {
        query: 'x',
        stations: ['CNN'],
        maxRecords: 10,
        sort: 'dateDesc',
        ...WINDOW,
      });
      const sc = result.structuredContent as ClipPage;
      expect(sc.clips).toHaveLength(6);
      expect(sc.notice).toMatch(/maxRecords cap reached/);
      expect(sc.notice).toMatch(/returned 4 clips aired outside 20240701000000–20240701120000/);
    });

    it('returns an empty page with the empty-result guidance when every returned clip is outside', async () => {
      mockClips(Array.from({ length: 5 }, (_, i) => CLIP_AT(`2024-07-01T12:3${i}:00Z`, i)));
      const result = await runToolContract(gdeltGetTvClips, {
        query: 'x',
        stations: ['CNN'],
        sort: 'dateDesc',
        ...WINDOW,
      });
      const sc = result.structuredContent as ClipPage;
      expect(sc.clips).toEqual([]);
      expect(sc.totalCount).toBe(0);
      expect(sc.notice).toMatch(/returned 5 clips aired outside 20240701000000–20240701120000/);
      expect(sc.notice).toMatch(/No clip aired inside the window/);
      expect(sc.notice).toMatch(/gdelt_list_tv_stations, or broaden the query/);
      expect(sc.notice).not.toMatch(/No TV clips matched/);
      expect(contentText(result)).toContain('No clips returned.');
    });

    /**
     * A timespan is resolved by GDELT on its own clock, which the server cannot observe, so
     * dropping by the server's resolution of it could remove clips GDELT returned for the
     * caller's own timespan. Only explicit windows drop.
     */
    it('drops nothing on a timespan call', async () => {
      const justNow = new Date(Date.now() - 60_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
      const clips = [CLIP_AT('2015-01-01T00:00:00Z', 1), CLIP_AT(justNow, 2)];
      mockClips(clips);
      const result = await runToolContract(gdeltGetTvClips, {
        query: 'x',
        stations: ['CNN'],
        timespan: '1y',
      });
      const sc = result.structuredContent as ClipPage;
      expect(sc.clips).toEqual(clips);
      expect(sc).not.toHaveProperty('notice');
    });
  });
});

/**
 * A maxRecords above the 3000 ceiling, runs exactly as a call at 3000 — the same
 * upstream request, cap-hit detection, out-of-window slot count, notice, and
 * continuation — and adds a `limitClamp` disclosure on both surfaces.
 */
describe('gdelt_get_tv_clips maxRecords clamp', () => {
  it('rejects above the served cap before service access when clamping is disabled', async () => {
    vi.stubEnv('GDELT_CLAMP_LIMITS', 'false');
    vi.resetModules();
    try {
      const { gdeltGetTvClips: strictTool } = await import(
        '@/mcp-server/tools/definitions/get-tv-clips.tool.js'
      );
      const service = await import('@/services/gdelt/gdelt-tv-service.js');
      const accessor = vi.spyOn(service, 'getGdeltTvService');
      for (const maxRecords of [3001, '3001']) {
        const result = await runToolContract(strictTool, { query: 'climate', maxRecords } as never);
        expect(result.isError).toBe(true);
        expect(contentText(result)).toContain('maxRecords');
      }
      expect(accessor).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it.each([0, -1, 1.5, true, false])(
    'rejects invalid count %s before service access',
    async (maxRecords) => {
      const accessor = vi.spyOn(tvServiceModule, 'getGdeltTvService');
      const result = await runToolContract(gdeltGetTvClips, {
        query: 'climate',
        maxRecords,
      } as never);
      expect(result.isError).toBe(true);
      expect(accessor).not.toHaveBeenCalled();
      expect(contentText(result)).toContain('maxRecords');
    },
  );

  // Not on the hour, so GDELT's whole-hour answer returns clips from before the window too.
  const WINDOW = { startDatetime: '20240116010500', endDatetime: '20240116045959' };

  type Run = { result: Awaited<ReturnType<typeof runToolContract>>; sent: unknown };

  async function run(all: Clip[], extra: Record<string, unknown>): Promise<Run> {
    const getTvClips = measuredTvUpstream(all);
    vi.spyOn(tvServiceModule, 'getGdeltTvService').mockReturnValue({
      getTvClips,
      stationRanges: vi.fn().mockResolvedValue(CNN_RANGE),
    } as unknown as tvServiceModule.GdeltTvService);
    const result = await runToolContract(gdeltGetTvClips, {
      query: 'x',
      stations: ['CNN'],
      sort: 'dateAsc',
      ...WINDOW,
      ...extra,
    } as never);
    return { result, sent: getTvClips.mock.calls[0]?.[0].maxRecords };
  }

  /** A run's structuredContent minus `limitClamp`, and its content[] lines minus the clamp line. */
  function withoutClamp({ result }: Run) {
    const { limitClamp: _, ...rest } = result.structuredContent as Record<string, unknown>;
    const lines = contentText(result)
      .split('\n')
      .filter((line) => !line.startsWith('**Limit clamped:**'));
    return { rest, lines };
  }

  // A clip every two seconds from 01:00:05 through the fourth hour: GDELT's whole-hour answer
  // fills 3000 slots, 148 of them with clips from before the window.
  const ALL = Array.from({ length: 7000 }, (_, i) =>
    longClip(i, secondsAfter('2024-01-16T01:00:05Z', i * 2)),
  );

  it('runs a capped page at 3001 and 30000 exactly as at 3000', async () => {
    const atCap = await run(ALL, { maxRecords: 3000 });
    const atCapPage = atCap.result.structuredContent as ClipPage;
    expect(atCap.sent).toBe(3000);
    expect(atCapPage.clips).toHaveLength(2852);
    expect(atCapPage).not.toHaveProperty('withheldCount');
    expect(atCapPage.notice).toMatch(/took 148 of the 3000 maxRecords slots/);
    expect(atCap.result.structuredContent).not.toHaveProperty('limitClamp');
    expect(contentText(atCap.result)).not.toContain('Limit clamped');

    for (const requested of [3001, 30000, 3_000_000]) {
      const clamped = await run(ALL, { maxRecords: requested });
      expect(clamped.sent).toBe(3000);
      expect(clamped.result.structuredContent).toMatchObject({
        limitClamp: { parameter: 'maxRecords', requested, applied: 3000 },
      });
      expect(contentText(clamped.result)).toContain(
        `**Limit clamped:** maxRecords ${requested} → 3000 (per-call cap)`,
      );
      expect(withoutClamp(clamped)).toEqual(withoutClamp(atCap));
    }
  });

  it('clamps a numeric string past the ceiling like the number', async () => {
    const clamped = await run(ALL.slice(0, 50), { maxRecords: '3001' });
    expect(clamped.sent).toBe(3000);
    expect(clamped.result.isError).toBeFalsy();
    expect(clamped.result.structuredContent).toMatchObject({
      limitClamp: { parameter: 'maxRecords', requested: 3001, applied: 3000 },
    });
  });

  /**
   * The applied value reaches the TV request itself: the real service and fetch path, with
   * only the global `fetch` stubbed.
   */
  it('sends maxrecords=3000 to GDELT for a clamped call', async () => {
    vi.restoreAllMocks();
    initGdeltPacer(0);
    initGdeltResponseCache();
    initGdeltTvService(
      {} as never,
      {} as never,
      {
        baseUrl: 'https://api.gdeltproject.org/api/v2',
        requestDelayMs: 0,
      } as never,
    );
    const upstream = vi.fn(async (_url: string) => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', upstream);
    try {
      const result = await runToolContract(gdeltGetTvClips, {
        query: 'climate',
        stations: ['CNN'],
        maxRecords: 30000,
      });
      expect(result.isError).toBeFalsy();
      expect(result.structuredContent).toMatchObject({
        clips: [],
        notice: expect.stringMatching(/No TV clips matched/),
        limitClamp: { parameter: 'maxRecords', requested: 30000, applied: 3000 },
      });
      expect(upstream).toHaveBeenCalledTimes(1);
      const url = new URL(String(upstream.mock.calls[0]?.[0]));
      expect(url.searchParams.get('maxrecords')).toBe('3000');
    } finally {
      vi.unstubAllGlobals();
      disposeGdeltPacer();
      disposeGdeltResponseCache();
    }
  });
});

/**
 * GDELT labels each clip with the station's catalog description; the service resolves it to the
 * station ID. `station` carries that ID — the value a follow-up call's `stations` takes — and
 * `stationName` the label, on both surfaces.
 */
describe('gdelt_get_tv_clips station IDs', () => {
  const FOX = { ...CLIP, show: 'Hannity', station: 'FOXNEWS', stationName: 'FOX News' };
  const UNMAPPED = {
    show: 'Evening News',
    stationName: 'KZZZ Local News',
    date: CLIP.date,
    snippet: 's',
    archiveUrl: 'https://archive.org/details/KZZZ_1',
  };

  it('returns the station ID and the label on both surfaces', async () => {
    mockClips([FOX, CLIP]);
    const result = await runToolContract(gdeltGetTvClips, {
      query: 'climate',
      stations: ['FOXNEWS', 'CNN'],
    });
    expect((result.structuredContent as ClipPage).clips).toEqual([FOX, CLIP]);
    expect(result.structuredContent).not.toHaveProperty('notice');
    expect(contentText(result)).toContain('### Hannity — FOX News (FOXNEWS)');
    expect(contentText(result)).toContain('### Anderson Cooper 360 — CNN (CNN)');
  });

  it('names a label with no catalog entry, joining the cap-hit notice instead of replacing it', async () => {
    mockClips([FOX, UNMAPPED, CLIP]);
    const result = await runToolContract(gdeltGetTvClips, {
      query: 'x',
      stations: ['CNN'],
      maxRecords: 3,
    });
    const sc = result.structuredContent as ClipPage;
    expect(sc.clips).toEqual([FOX, UNMAPPED, CLIP]);
    expect(sc.notice).toMatch(/maxRecords cap reached/);
    expect(sc.notice).toMatch(/labeled "KZZZ Local News".*gdelt_list_tv_stations/);
    expect(contentText(result)).toContain(sc.notice!);
    expect(contentText(result)).toContain('### Evening News — KZZZ Local News (no station ID)');
  });

  /** Clips GDELT sent without a label are counted as such, beside the catalog outage. */
  it('counts clips GDELT returned without a station label, beside an unavailable catalog', async () => {
    const unlabeled = [
      { ...UNMAPPED, stationName: '' },
      { ...UNMAPPED, stationName: '', archiveUrl: 'https://archive.org/details/KZZZ_2' },
    ];
    mockClips([...unlabeled, { ...UNMAPPED, stationName: 'FOX News' }], true);
    const result = await runToolContract(gdeltGetTvClips, { query: 'x', stations: ['CNN'] });
    const sc = result.structuredContent as ClipPage;
    expect(sc.clips.slice(0, 2)).toEqual(unlabeled);
    expect(sc.notice).toMatch(
      /^GDELT returned 2 clips without a station label, so their stationName is empty and station is absent\. Station IDs could not be resolved/,
    );
    expect(contentText(result)).toContain(sc.notice!);
    expect(contentText(result)).toContain('### Evening News — (no station label)\n');
  });

  it('says station IDs could not be resolved when the catalog was unavailable', async () => {
    const labelOnly = [
      { ...UNMAPPED, stationName: 'FOX News' },
      { ...UNMAPPED, stationName: 'CNN', archiveUrl: 'https://archive.org/details/CNN_2' },
    ];
    mockClips(labelOnly, true);
    const result = await runToolContract(gdeltGetTvClips, { query: 'x', stations: ['CNN'] });
    const sc = result.structuredContent as ClipPage;
    expect(sc.clips).toEqual(labelOnly);
    expect(sc.notice).toMatch(/Station IDs could not be resolved.*gdelt_list_tv_stations/);
    expect(sc.notice).not.toMatch(/labeled/);
    expect(contentText(result)).toContain(sc.notice!);
  });

  it('includes unresolved labels even after a large group of resolved clips', async () => {
    const heavy = Array.from({ length: 100 }, (_, i) => longClip(i, NOON));
    mockClips([...heavy, { ...UNMAPPED, date: NOON }]);
    const result = await runToolContract(gdeltGetTvClips, { query: 'climate', maxRecords: 3000 });
    const sc = result.structuredContent as ClipPage;
    expect(sc.clips).toHaveLength(101);
    expect(sc).not.toHaveProperty('withheldCount');
    expect(sc.notice).toMatch(/KZZZ/);
    expect(contentText(result)).toContain('KZZZ Local News');
  });

  it('describes the station fields and the unresolved-ID notice', () => {
    const item = gdeltGetTvClips.output.shape.clips.element.shape;
    expect(item.station.description).toMatch(
      /^Station ID — the value the stations input and the station: operator take .*Absent when GDELT's label for the station could not be resolved to an ID/,
    );
    expect(item.stationName.description).toMatch(
      /^GDELT's display label for the station .*Empty when GDELT returned the clip without one/,
    );
    expect(gdeltGetTvClips.enrichment?.notice?.description).toMatch(
      /When a returned clip has no station ID, why: GDELT returned it without a station label, or its station catalog did not load or has no entry for the named label — with how to look the ID up\./,
    );
    // The drop notice fires on an uncut page too, so the absence condition names the drop.
    expect(gdeltGetTvClips.enrichment?.notice?.description).toMatch(
      /Absent when the query ran as given, a non-empty result set is below the cap, no clip was dropped as out of window, and every clip carries its station ID\.$/,
    );
  });

  /**
   * The #58 repro end to end through the real service and fetch path, with only the global
   * `fetch` stubbed: the clip request goes first, the catalog request after it, and the clip
   * labeled "FOX News" comes back as station FOXNEWS.
   */
  it('resolves a clip label through the real service, requesting the catalog after the clips', async () => {
    vi.restoreAllMocks();
    initGdeltPacer(0);
    initGdeltResponseCache();
    initGdeltTvService(
      {} as never,
      {} as never,
      {
        baseUrl: 'https://api.gdeltproject.org/api/v2',
        requestDelayMs: 0,
        requestTimeoutMs: 60_000,
      } as never,
    );
    const catalog = {
      station_details: [
        {
          StationID: 'FOXNEWS',
          Description: 'FOX News',
          Market: 'National',
          Network: 'FOXNEWS',
          StartDate: '20090702',
          EndDate: '20241010',
        },
      ],
    };
    const clipgallery = {
      clips: [
        {
          show: 'Hannity',
          station: 'FOX News',
          date: '2024-01-03T02:00:00Z',
          snippet: 'climate',
          preview_url: 'https://archive.org/details/FOXNEWSW_1',
        },
      ],
    };
    const upstream = vi.fn(async (url: string) => {
      const mode = new URL(url).searchParams.get('mode');
      return new Response(JSON.stringify(mode === 'stationdetails' ? catalog : clipgallery), {
        status: 200,
      });
    });
    vi.stubGlobal('fetch', upstream);
    try {
      const result = await runToolContract(gdeltGetTvClips, {
        query: 'climate',
        stations: ['FOXNEWS'],
        startDatetime: '20240101000000',
        endDatetime: '20240107235959',
      });
      expect(result.isError).toBeFalsy();
      expect((result.structuredContent as ClipPage).clips).toEqual([
        {
          show: 'Hannity',
          station: 'FOXNEWS',
          stationName: 'FOX News',
          date: '2024-01-03T02:00:00Z',
          snippet: 'climate',
          archiveUrl: 'https://archive.org/details/FOXNEWSW_1',
        },
      ]);
      expect(upstream.mock.calls.map(([url]) => new URL(url).searchParams.get('mode'))).toEqual([
        'clipgallery',
        'stationdetails',
      ]);
    } finally {
      vi.unstubAllGlobals();
      disposeGdeltPacer();
      disposeGdeltResponseCache();
    }
  });
});

/** The fetch layer writes `staleResponse` on the call's ctx; the tool carries it to both surfaces. */
describe('gdelt_get_tv_clips stale response', () => {
  it('discloses a stored answer in structuredContent and as a trailer line', async () => {
    const staleResponse = {
      fetchedAt: '2026-10-15T12:00:00.000Z',
      ageSeconds: 900,
      reason: 'gdelt_empty',
    };
    vi.spyOn(tvServiceModule, 'getGdeltTvService').mockReturnValue({
      getTvClips: vi.fn(async (_params, ctx: { enrich: (fields: object) => void }) => {
        ctx.enrich({ staleResponse });
        return { clips: [CLIP] };
      }),
    } as unknown as tvServiceModule.GdeltTvService);

    const result = await runToolContract(gdeltGetTvClips, { query: 'climate', stations: ['CNN'] });

    expect(result.structuredContent).toMatchObject({ clips: [CLIP], staleResponse });
    expect(contentText(result)).toContain(
      "**Stale response:** the refetch came back empty (`gdelt_empty`), which GDELT also does under load, so this is GDELT's stored answer from 2026-10-15T12:00:00.000Z (900s old) — nothing published after that time is included.",
    );
  });
});

/**
 * Both empty answers — nothing returned, and every returned clip dropped as out of window — name
 * each selected station whose monitoring range the window misses; the sentence itself is tabled
 * in station-ids.test.ts. The catalog is consulted only when that sentence can be built.
 */
describe('gdelt_get_tv_clips selected stations outside the window', () => {
  const NAMED =
    'CNN was monitored 2009-07-02 – 2024-10-10; the window starts after that range ends. Set startDatetime and endDatetime inside that range to search that station.';
  /** Not on the hour: GDELT's whole-hour answer can carry clips from outside it. */
  const LATE_WINDOW = { startDatetime: '20250101000500', endDatetime: '20250101005000' };

  it('names a range when nothing was returned, looked up once from the call start', async () => {
    freezeClock();
    const svc = mockClips([]);
    // The main request takes time; the catalog wait still counts from the call's start.
    svc.getTvClips.mockImplementation(async () => {
      vi.setSystemTime(new Date('2026-11-10T12:00:30Z'));
      return { clips: [] };
    });
    const result = await runToolContract(gdeltGetTvClips, {
      query: 'inflation',
      stations: [' cnn '],
      timespan: '6m',
    });
    expectNotice(
      result,
      `No TV clips matched "inflation". Timespan "6m" resolved to 2026-05-10 – 2026-11-10. ${NAMED} TV coverage varies by station — use gdelt_list_tv_stations to verify station IDs and monitoring dates, then supply explicit startDatetime/endDatetime inside that coverage.`,
    );
    expect(svc.stationRanges).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      Date.parse('2026-11-10T12:00:00Z'),
    );
  });

  it('names a range when every returned clip aired outside the window', async () => {
    const svc = mockClips([CLIP_AT('2025-01-01T00:55:00Z', 1), CLIP_AT('2025-01-01T00:01:00Z', 2)]);
    const result = await runToolContract(gdeltGetTvClips, {
      query: 'x',
      stations: ['CNN'],
      ...LATE_WINDOW,
    });
    expect((result.structuredContent as ClipPage).clips).toEqual([]);
    expectNotice(
      result,
      `GDELT answers this window in whole clock hours, so it also returned 2 clips aired outside 20250101000500–20250101005000; they were dropped. That is expected at any window edge not on the hour — including the edges continuationWindows hands back — and not a sign of missing results. No clip aired inside the window. ${NAMED} TV coverage varies by station — check that 20250101000500–20250101005000 falls inside the selected stations' monitoring dates with gdelt_list_tv_stations, or broaden the query.`,
    );
    expect(svc.stationRanges).toHaveBeenCalledTimes(1);
  });

  it('keeps the notice as it was when the catalog is unavailable to the call', async () => {
    freezeClock();
    const svc = mockClips([]);
    svc.stationRanges.mockResolvedValue(undefined);
    const result = await runToolContract(gdeltGetTvClips, {
      query: 'x',
      stations: ['CNN'],
      timespan: '6m',
    });
    expectNotice(
      result,
      'No TV clips matched "x". Timespan "6m" resolved to 2026-05-10 – 2026-11-10. TV coverage varies by station — use gdelt_list_tv_stations to verify station IDs and monitoring dates, then supply explicit startDatetime/endDatetime inside that coverage.',
    );
  });

  it.each<[string, Record<string, unknown>, unknown[], boolean]>([
    ['no window is known', { stations: ['CNN'] }, [], false],
    ['stations are selected only in query', { query: 'x station:CNN', timespan: '6m' }, [], false],
    [
      'a clip aired inside the window',
      { stations: ['CNN'], ...LATE_WINDOW },
      [CLIP_AT('2025-01-01T00:30:00Z', 1)],
      false,
    ],
    [
      'the catalog already failed to load in this call',
      { stations: ['CNN'], ...LATE_WINDOW },
      [CLIP_AT('2025-01-01T00:55:00Z', 1)],
      true,
    ],
  ])('never consults the catalog when %s', async (_case, input, clips, catalogFailed) => {
    const svc = mockClips(clips, catalogFailed);
    const result = await runToolContract(gdeltGetTvClips, { query: 'x', ...input } as never);
    expect(result.isError).toBeFalsy();
    expect(svc.stationRanges).not.toHaveBeenCalled();
    expect(String((result.structuredContent as ClipPage).notice)).not.toContain('was monitored');
  });
});

// ─── Fixtures and fakes ───────────────────────────────────────────────────────

const DAY = '2024-07-01T00:00:00Z';
const NOON = '2024-07-01T12:00:00Z';

type Clip = typeof CLIP;
type ClipPage = {
  clips: Clip[];
  totalCount: number;
  notice?: string;
  continuationWindows?: Array<{ startDatetime: string; endDatetime: string }>;
};

function mockClips(clips: unknown[], stationCatalogUnavailable = false) {
  const svc = {
    getTvClips: vi.fn().mockResolvedValue({
      clips,
      ...(stationCatalogUnavailable && { stationCatalogUnavailable }),
    }),
    stationRanges: vi.fn().mockResolvedValue(CNN_RANGE),
  };
  vi.spyOn(tvServiceModule, 'getGdeltTvService').mockReturnValue(
    svc as unknown as tvServiceModule.GdeltTvService,
  );
  return svc;
}

/** ISO 8601 (second precision) `seconds` after `iso`. */
function secondsAfter(iso: string, seconds: number): string {
  return new Date(Date.parse(iso) + seconds * 1000).toISOString().replace('.000Z', 'Z');
}

function CLIP_AT(date: string, i: number): Clip {
  return { ...CLIP, date, archiveUrl: `https://archive.org/details/CLIP_${i}` };
}

/** A clip with a long multi-byte snippet and long URLs — heavier than any live sample. */
function longClip(i: number, date: string): Clip {
  return {
    show: `Morning Report — édition spéciale ${i}`,
    station: 'CNN',
    stationName: 'CNN',
    date,
    snippet: `気候変動についての報道 ${'ü'.repeat(120)} ${'世界の天気'.repeat(30)} clip ${i}`,
    archiveUrl: `https://archive.org/details/CNNW_20240701_${String(i).padStart(4, '0')}_${'Morning_Report_'.repeat(4)}#start/${i}/end/${i + 35}`,
    thumbnail: `https://archive.org/download/CNNW_${i}/${'thumbs/'.repeat(8)}${i}.jpg`,
  };
}

function parseGdelt(v: string): number {
  return Date.parse(
    `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}T${v.slice(8, 10)}:${v.slice(10, 12)}:${v.slice(12, 14)}Z`,
  );
}

/**
 * A TV clip-gallery stand-in built from the live-measured window rules: a request spanning
 * under 30 minutes is rejected with GDELT's own "Timespan is too short." body (classified by
 * the real parser); otherwise the start is floored to the clock hour and the end's hour is
 * included in full, on clip time. Orders by the requested sort (relevance is a fixed shuffle)
 * and applies maxRecords.
 */
function measuredTvUpstream(all: Clip[]) {
  const HOUR = 3_600_000;
  return vi.fn(async (params: tvServiceModule.TvClipParams) => {
    const start = parseGdelt(params.startDatetime!);
    const end = parseGdelt(params.endDatetime!);
    if (end - start < 30 * 60_000) parseGdeltJson('Timespan is too short.', 'GDELT TV');
    const from = Math.floor(start / HOUR) * HOUR;
    const until = Math.floor(end / HOUR) * HOUR + HOUR;
    const matched = all
      .map((clip, index) => ({ clip, index, at: Date.parse(clip.date) }))
      .filter(({ at }) => at >= from && at < until);
    if (params.sort === 'dateDesc') matched.sort((a, b) => b.at - a.at || a.index - b.index);
    else if (params.sort === 'dateAsc') matched.sort((a, b) => a.at - b.at || a.index - b.index);
    else matched.sort((a, b) => ((a.index * 7919) % 613) - ((b.index * 7919) % 613));
    return { clips: matched.slice(0, params.maxRecords).map(({ clip }) => clip) };
  });
}
