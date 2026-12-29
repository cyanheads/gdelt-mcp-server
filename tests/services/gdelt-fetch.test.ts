/**
 * @fileoverview Tests for the gdelt-fetch helpers: applyTimeRange, resolveTimespan,
 * formatDateShort, and parseGdeltJson.
 * @module tests/services/gdelt-fetch.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyTimeRange,
  formatDateShort,
  parseGdeltJson,
  resolveTimespan,
} from '@/services/gdelt/gdelt-fetch.js';

describe('applyTimeRange', () => {
  it('sets timespan when only timespan is provided', () => {
    const params = new URLSearchParams();
    applyTimeRange(params, '7d');
    expect(params.get('timespan')).toBe('7d');
    expect(params.has('startdatetime')).toBe(false);
    expect(params.has('enddatetime')).toBe(false);
  });

  it('sets startdatetime and enddatetime when both are provided', () => {
    const params = new URLSearchParams();
    applyTimeRange(params, undefined, '20240101000000', '20240131235959');
    expect(params.get('startdatetime')).toBe('20240101000000');
    expect(params.get('enddatetime')).toBe('20240131235959');
    expect(params.has('timespan')).toBe(false);
  });

  it('prefers explicit date range over timespan when both are supplied', () => {
    const params = new URLSearchParams();
    applyTimeRange(params, '7d', '20240101000000', '20240131235959');
    expect(params.get('startdatetime')).toBe('20240101000000');
    expect(params.get('enddatetime')).toBe('20240131235959');
    expect(params.has('timespan')).toBe(false);
  });

  it('sets nothing when all arguments are omitted', () => {
    const params = new URLSearchParams();
    applyTimeRange(params);
    expect(params.toString()).toBe('');
  });

  /**
   * An unpaired boundary is rejected by every tool handler before the service layer
   * runs (`isUnpairedDateRange` → `ctx.fail('invalid_date_range')`), so these two cases
   * are a backstop, not the caller-facing contract: they pin that a lone boundary is
   * never silently widened into a half-open range against GDELT's default window.
   * The rejection callers actually see lives in tests/tools/input-validation.test.ts.
   */
  it('refuses to build a range from a lone startDatetime', () => {
    const params = new URLSearchParams();
    applyTimeRange(params, undefined, '20240101000000', undefined);
    expect(params.has('startdatetime')).toBe(false);
    expect(params.has('enddatetime')).toBe(false);
  });

  it('refuses to build a range from a lone endDatetime', () => {
    const params = new URLSearchParams();
    applyTimeRange(params, undefined, undefined, '20240131235959');
    expect(params.has('startdatetime')).toBe(false);
    expect(params.has('enddatetime')).toBe(false);
  });

  it('falls back to timespan when a lone boundary accompanies it', () => {
    const params = new URLSearchParams();
    applyTimeRange(params, '7d', '20240101000000', undefined);
    expect(params.get('timespan')).toBe('7d');
    expect(params.has('startdatetime')).toBe(false);
    expect(params.has('enddatetime')).toBe(false);
  });
});

describe('resolveTimespan', () => {
  /**
   * Pinned to noon UTC on the day `America/Los_Angeles` falls back from PDT to PST (09:00 UTC),
   * so every window below crosses the transition when stepped in local time.
   */
  const NOW = '2026-11-01T12:00:00.000Z';
  let originalTz: string | undefined;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse(NOW));
    originalTz = process.env.TZ;
    process.env.TZ = 'America/Los_Angeles';
  });

  afterEach(() => {
    if (originalTz === undefined) delete process.env.TZ;
    else process.env.TZ = originalTz;
    vi.useRealTimers();
  });

  it('runs in a zone that has just left daylight saving time', () => {
    // PST is UTC−8 at the pinned instant; a runtime ignoring TZ would leave the host's zone.
    expect(new Date(NOW).getTimezoneOffset()).toBe(480);
    expect(new Date('2026-10-31T12:00:00.000Z').getTimezoneOffset()).toBe(420);
  });

  it.each([
    ['15min', '2026-11-01T11:45:00.000Z'],
    ['24h', '2026-10-31T12:00:00.000Z'],
    ['7d', '2026-10-25T12:00:00.000Z'],
    ['2w', '2026-10-18T12:00:00.000Z'],
    ['1m', '2026-10-01T12:00:00.000Z'],
    ['1y', '2025-11-01T12:00:00.000Z'],
  ])('resolves %s back from now in UTC steps, starting at %s', (timespan, start) => {
    expect(resolveTimespan(timespan)).toEqual({ start: new Date(start), end: new Date(NOW) });
  });

  it.each([
    ['+24 H', '+24 HOURS', '2026-10-31T12:00:00.000Z'],
    ['+7 D', '+7 DAYS', '2026-10-25T12:00:00.000Z'],
    ['+2 W', '+2 WEEKS', '2026-10-18T12:00:00.000Z'],
    ['+1 M', '+1 MONTHS', '2026-10-01T12:00:00.000Z'],
    ['+1 Y', '+1 YEARS', '2025-11-01T12:00:00.000Z'],
  ])('resolves TV spellings %s and %s with their published units', (short, long, start) => {
    for (const timespan of [short, long]) {
      expect(resolveTimespan(timespan, 'tv')).toEqual({
        start: new Date(start),
        end: new Date(NOW),
      });
      expect(resolveTimespan(timespan)).toBeUndefined();
    }
  });

  it('returns undefined for unrecognised format', () => {
    expect(resolveTimespan('invalid')).toBeUndefined();
    expect(resolveTimespan('1futureunit')).toBeUndefined();
    expect(resolveTimespan('')).toBeUndefined();
  });

  /**
   * A Date holds 8.64e15 ms either side of the epoch: a window reaching back past that, or an
   * amount too long for a number, has no start to resolve. A day count that still fits resolves
   * as before.
   */
  it.each([
    ['99999999999d', '99999999999d'],
    ['1000000y', '1000000y'],
    ['999999999999min', '999999999999min'],
    ['a 401-digit hour count', `1${'0'.repeat(400)}h`],
  ])('returns undefined for %s, whose start no Date holds', (_label, timespan) => {
    expect(resolveTimespan(timespan)).toBeUndefined();
  });

  it('still resolves a day count a Date holds', () => {
    expect(resolveTimespan('100000000d')).toEqual({
      start: new Date(Date.parse(NOW) - 100_000_000 * 86_400_000),
      end: new Date(NOW),
    });
  });
});

describe('formatDateShort', () => {
  it('formats a Date as YYYY-MM-DD', () => {
    const d = new Date('2024-10-15T12:30:00Z');
    expect(formatDateShort(d)).toBe('2024-10-15');
  });
});

describe('parseGdeltJson', () => {
  it('parses a well-formed JSON body', () => {
    const parsed = parseGdeltJson<{ articles: Array<{ title: string }> }>(
      '{"articles":[{"title":"Example"}]}',
      'GDELT DOC',
    );
    expect(parsed.articles[0]?.title).toBe('Example');
  });

  describe('upstream trouble — retryable, not the caller’s fault', () => {
    it('maps an HTML body to ServiceUnavailable', () => {
      expect(() =>
        parseGdeltJson('<!DOCTYPE html><html><body>nope</body></html>', 'GDELT DOC'),
      ).toThrow(/returned HTML/);
    });

    it('keeps a generic HTML unavailable body retryable', () => {
      try {
        parseGdeltJson('<!DOCTYPE html><html><body>nope</body></html>', 'GDELT DOC');
        expect.unreachable('parseGdeltJson should have thrown');
      } catch (err) {
        expect((err as { data?: { retryable?: boolean } }).data?.retryable).toBeUndefined();
      }
    });

    it('maps an empty body to ServiceUnavailable and keeps it retryable', () => {
      expect(() => parseGdeltJson('   ', 'GDELT DOC')).toThrow(/empty response/);
      try {
        parseGdeltJson('   ', 'GDELT DOC');
        expect.unreachable('parseGdeltJson should have thrown');
      } catch (err) {
        // A blank body is a genuine transient blip — it must NOT be opted out of retry.
        expect((err as { data?: { retryable?: boolean } }).data?.retryable).toBeUndefined();
      }
    });
  });

  /**
   * GDELT sometimes serves a rate-limit notice as an HTTP-200 plain-text sentence. It is
   * transient infrastructure, not caller error, so it must fail fast as a non-retryable
   * RateLimited — never be misread as an invalid_query by the positive-ID fallback.
   */
  describe('rate-limit notices — transient infra, fail fast', () => {
    it('routes an HTTP-200 rate-limit body to the stable fail-fast contract', () => {
      const body = 'Please limit requests to one every 5 seconds.';
      expect(() => parseGdeltJson(body, 'GDELT DOC')).toThrow(/rate-limited/);
      try {
        parseGdeltJson(body, 'GDELT DOC');
        expect.unreachable('parseGdeltJson should have thrown');
      } catch (err) {
        expect(err).toMatchObject({
          code: JsonRpcErrorCode.RateLimited,
          data: {
            reason: 'gdelt_rate_limited',
            retryable: false,
            recovery: { hint: expect.stringMatching(/back off/i) },
          },
        });
      }
    });
  });

  /**
   * GDELT serves query rejections as HTTP 200 with a bare plain-text sentence, so they
   * reach parseGdeltJson and must be reclassified from SerializationError (server fault)
   * to ValidationError (caller fault). Bodies below are the verbatim strings the live
   * API returns for each trigger.
   */
  describe('query rejections — HTTP 200 plain text', () => {
    const CASES = [
      {
        trigger: 'no station selected (TV clipgallery / wordcloud / timelinevolnorm)',
        body: 'Your query must contain at least one station.',
        apiLabel: 'GDELT TV',
        hint: /gdelt_list_tv_stations/,
      },
      {
        trigger: 'single-character keyword (DOC artlist)',
        body: 'Your query was too short or too long.',
        apiLabel: 'GDELT DOC',
        hint: /too short/i,
      },
      {
        trigger: 'unbalanced parenthesis (DOC artlist)',
        body: 'One or more of your parenthetical clauses had an error in it.',
        apiLabel: 'GDELT DOC',
        hint: /parenthesis/i,
      },
      {
        trigger: "OR'd terms not wrapped in () (DOC artlist)",
        body: "Queries containing OR'd terms must be surrounded by ().",
        apiLabel: 'GDELT DOC',
        hint: /climate OR energy/,
      },
      {
        trigger: 'boolean OR outside a () clause (TV)',
        body: "Boolean OR's may only appear inside of a () clause.",
        apiLabel: 'GDELT TV',
        hint: /climate OR energy/,
      },
      {
        trigger: 'a station selector in an OR group with a term (TV, measured live)',
        body: 'You cannot combine station/show/network/market selectors with other selectors in an OR block.',
        apiLabel: 'GDELT TV',
        hint: /^GDELT TV accepts an OR group of terms or one of station:, network:, show:, or market: selectors, never both\. Leave the selector outside the group, e\.g\. \(climate OR energy\) station:CNN, or group selectors alone, e\.g\. \(station:CNN OR station:MSNBC\)\.$/,
      },
      {
        trigger: 'unquoted special character (DOC artlist)',
        body:
          'One or more of your keywords contained an illegal character. ' +
          'To use a dash in a word, place it in quotes like "f-16".',
        apiLabel: 'GDELT DOC',
        hint: /quotation marks.*symbols.*double quotes.*f-16/i,
      },
      {
        /**
         * DOC answers a sub-15-minute timespan and an explicit window under 30 minutes (29 minutes
         * 59 seconds, measured on every DOC mode) with the same body, so the one hint names both
         * minimums and keeps "15 minutes" off the explicit-window branch.
         */
        trigger: 'a timespan or explicit window below the DOC minimum',
        body: 'Timespan is too short.',
        apiLabel: 'GDELT DOC',
        hint: /^The GDELT DOC API rejects a relative timespan under 15 minutes and a startDatetime\/endDatetime window under 30 minutes\. Lengthen the window the call set: a timespan of at least 15 minutes, or a startDatetime\/endDatetime window of at least 30 minutes\.$/,
      },
      {
        trigger: 'window below the TV minimum (a 20-minute explicit window, measured live)',
        body: 'Timespan is too short.',
        apiLabel: 'GDELT TV',
        hint: /^The GDELT TV API.*at least 30 minutes/,
      },
      {
        trigger: 'short, long, or common keyword with a parenthesized token',
        body: 'One or more of your keywords were too short, too long or too common: (2.0)',
        apiLabel: 'GDELT DOC',
        hint: /remove or replace.*keyword/i,
      },
      {
        trigger: 'unknown station ID (TV) — a labelled value with no terminal punctuation',
        body: 'Invalid Station: telemundo\n',
        apiLabel: 'GDELT TV',
        hint: /gdelt_list_tv_stations/,
      },
      {
        trigger: 'a DOC-only operator on Context (sourcecountry:, measured live)',
        body: 'One or more of your keywords were too short, too long or too common: (sourcecountry:france)\n',
        apiLabel: 'GDELT Context',
        hint: /^The Context API refuses the DOC-only operators sourcecountry:, theme:, and tone filters with this message: run those on gdelt_search_articles\. Otherwise remove or replace/,
      },
      {
        trigger: 'the same keywords rejection on DOC',
        body: 'One or more of your keywords were too short, too long or too common: (sourcecountry:france)\n',
        apiLabel: 'GDELT DOC',
        hint: /^Remove or replace the overly short, overly long, or overly common keyword, then retry the original query structure\.$/,
      },
      {
        trigger: 'a start older than the 72-hour reach on Context (measured live)',
        body: 'Invalid query start date.\n',
        apiLabel: 'GDELT Context',
        hint: /^The Context API reaches back only 72 hours\. .*gdelt_search_articles for older coverage\.$/,
      },
      {
        trigger: 'a start before the archive on DOC',
        body: 'Invalid query start date.\n',
        apiLabel: 'GDELT DOC',
        hint: /^Check the requested date window and timespan syntax\./,
      },
      {
        trigger: 'sourcelang: on Context (measured live)',
        body: 'Invalid/Unsupported Language.\n',
        apiLabel: 'GDELT Context',
        hint: /^The Context API returns English-language coverage and refuses sourcelang:\. .*gdelt_search_articles/,
      },
      {
        trigger: 'an unknown source language on DOC',
        body: 'Invalid/Unsupported Language.\n',
        apiLabel: 'GDELT DOC',
        hint: /^GDELT does not recognize the language in sourcelang:\. Spell the language name out in English, such as sourcelang:spanish\.$/,
      },
    ] as const;

    for (const { trigger, body, apiLabel, hint } of CASES) {
      it(`classifies "${trigger}" as invalid_query with a tailored hint`, () => {
        expect(() => parseGdeltJson(body, apiLabel)).toThrowError(
          expect.objectContaining({
            data: expect.objectContaining({
              reason: 'invalid_query',
              recovery: expect.objectContaining({ hint: expect.stringMatching(hint) }),
            }),
          }),
        );
      });

      it(`echoes the GDELT rejection text for "${trigger}"`, () => {
        expect(() => parseGdeltJson(body, apiLabel)).toThrow(/rejected the query/);
      });
    }
  });

  /**
   * Positive identification: an unenumerated rejection wording (no marker match) is still the
   * caller's fault when it reads like a GDELT rejection sentence, so it classifies as
   * invalid_query with a generic hint instead of regressing to a server-fault SerializationError.
   */
  describe('unenumerated query rejections — positive identification', () => {
    it('classifies an unknown rejection sentence as invalid_query with a generic hint', () => {
      const body = 'Your query contained an unsupported operator.';
      expect(() => parseGdeltJson(body, 'GDELT DOC')).toThrowError(
        expect.objectContaining({
          data: expect.objectContaining({
            reason: 'invalid_query',
            recovery: expect.objectContaining({ hint: expect.stringMatching(/query syntax/i) }),
          }),
        }),
      );
      expect(() => parseGdeltJson(body, 'GDELT DOC')).toThrow(/rejected the query/);
    });

    /**
     * Some GDELT rejections are a labelled value rather than a sentence — no closing `.`, `?`,
     * or `!`. A short single-line body still reads as a rejection, so it must not regress to a
     * server-fault SerializationError just because it lacks punctuation.
     */
    it('classifies a short unpunctuated rejection line as invalid_query', () => {
      const body = 'Invalid Market: nationwide';
      expect(() => parseGdeltJson(body, 'GDELT TV')).toThrowError(
        expect.objectContaining({
          data: expect.objectContaining({
            reason: 'invalid_query',
            recovery: expect.objectContaining({ hint: expect.stringMatching(/query syntax/i) }),
          }),
        }),
      );
    });
  });

  /**
   * The positive-ID rule must not become a blanket "non-JSON 200 = bad input" rule — a
   * truncated or otherwise broken upstream body is also a non-JSON 200 but is NOT sentence-like,
   * so it stays on the SerializationError path instead of being misreported as the caller's fault.
   */
  describe('non-matching non-JSON bodies stay on the SerializationError path', () => {
    const NON_MATCHING = [
      { label: 'a truncated JSON payload', body: '{"articles":[{"title":"Exam' },
      { label: 'an opaque gateway string', body: 'upstream connect error or disconnect/reset' },
    ] as const;

    for (const { label, body } of NON_MATCHING) {
      it(`does not classify ${label} as invalid_query`, () => {
        expect(() => parseGdeltJson(body, 'GDELT DOC')).toThrow(/unparseable response/);
        try {
          parseGdeltJson(body, 'GDELT DOC');
          expect.unreachable('parseGdeltJson should have thrown');
        } catch (err) {
          expect((err as { data?: { reason?: string } }).data?.reason).toBeUndefined();
        }
      });
    }
  });

  /**
   * The message is the `Error:` line of content[], which reaches the client as written. A body
   * excerpt in it is upstream text, so it is quoted: JSON-encoded onto one line, then escaped, so
   * no newline, heading, or tag in the body can open markup there.
   */
  describe('upstream body excerpts in the message are quoted as inert text', () => {
    const messageOf = (body: string, apiLabel: string) => {
      try {
        parseGdeltJson(body, apiLabel);
      } catch (err) {
        return (err as Error).message;
      }
      throw new Error('parseGdeltJson should have thrown');
    };

    it('quotes an unparseable body excerpt', () => {
      expect(messageOf('x\n# HEAD <img src=x>', 'GDELT DOC')).toBe(
        String.raw`GDELT DOC API returned unparseable response: "x\n# HEAD <img src=x>"`,
      );
    });

    it('quotes the excerpt of a rejection GDELT wrote around caller text', () => {
      expect(messageOf('Invalid Station: <img src=x>\n# HEAD\n', 'GDELT TV')).toBe(
        String.raw`GDELT TV API rejected the query: "Invalid Station: <img src=x>\n# HEAD"`,
      );
    });

    it('keeps a plain rejection sentence readable inside the quotes', () => {
      expect(messageOf('Your query was too short or too long.', 'GDELT DOC')).toBe(
        'GDELT DOC API rejected the query: "Your query was too short or too long."',
      );
    });

    it('quotes no more than the first 200 characters of the body', () => {
      const message = messageOf(`x${'y'.repeat(400)}`, 'GDELT DOC');
      expect(message).toBe(`GDELT DOC API returned unparseable response: "x${'y'.repeat(199)}"`);
    });
  });
});
