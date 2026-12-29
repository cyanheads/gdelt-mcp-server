/**
 * @fileoverview GKG theme lookup: downloads GDELT's theme lookup file on first use, holds the
 * parsed index for the life of the process, and matches query words against theme identifiers.
 * The file lives on data.gdeltproject.org rather than the DOC/TV API host, so its one request
 * does not queue behind the API pacer.
 * @module services/gdelt/gdelt-theme-service
 */

import type { Context } from '@cyanheads/mcp-ts-core';
import { McpError, serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import { fetchWithTimeout } from '@cyanheads/mcp-ts-core/utils';
import { quoteText } from '@/mcp-server/tools/markdown-escape.js';
import { GDELT_UNAVAILABLE_DATA } from './gdelt-fetch.js';

/** GDELT's GKG theme lookup — the list the DOC 2.0 documentation links for the `theme:` operator. */
export const GKG_THEMES_URL = 'https://data.gdeltproject.org/api/v2/guides/LOOKUP-GKGTHEMES.TXT';

/** One lookup line: an identifier of `A–Z`, `0–9`, `_`, `-`, a tab, and the count GDELT lists. */
const LOOKUP_LINE = /^([A-Z0-9_-]+)\t(\d{1,15})$/;

/** Shortest word the plural fallback trims, so `gas`, `bus`, and `is` stay whole. */
const PLURAL_TRIM_MIN_LENGTH = 4;

/** A theme identifier and the count the lookup lists for it. */
export type ThemeMatch = { readonly theme: string; readonly count: number };

/**
 * A parsed lookup row. `compact` is the lowercased identifier with its `_`/`-` separators
 * removed, and `starts` holds the offset in `compact` where each separator-delimited token
 * begins — so a word matches a token, or a run of consecutive tokens, exactly when `compact`
 * starts with it at one of those offsets.
 */
type ThemeRow = ThemeMatch & { readonly compact: string; readonly starts: readonly number[] };

/** Matches for a query, and the singular words retried when the query as given matched nothing. */
export type ThemeSearchResult = {
  /** Ranked matches: the exact identifier first, then count descending, then identifier. */
  matches: readonly ThemeMatch[];
  /** Set when the plural fallback ran — the words it retried, whether or not they matched. */
  singularWords?: string[];
};

/**
 * A run of digits and the letters that can share a word with ASCII ones, by spelling (`øbola`) or
 * by a look-alike typo (Cyrillic `е` in `еbola`). Such a word stays whole, so its fragments cannot
 * match unrelated themes; any other character, `洪` in `covid洪水` included, ends the word.
 */
const QUERY_WORD = /[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}0-9]+/gu;

/**
 * Search words after prefix removal and accent folding. A word without an ASCII letter or digit
 * is dropped, since no identifier could match it. Empty when no word is left.
 */
export function themeQueryWords(query: string): string[] {
  const words = foldQuery(query).toLowerCase().match(QUERY_WORD) ?? [];
  return [...new Set(words.filter((word) => /[a-z0-9]/.test(word)))];
}

type ThemeIndex = { rows: readonly ThemeRow[]; identifiers: Set<string> };

/** Search and spelling suggestions share the lookup, including a concurrent first download. */
export class GdeltThemeService {
  private index: ThemeIndex | undefined;
  private loading:
    | { controller: AbortController; promise: Promise<ThemeIndex>; waiters: number }
    | undefined;
  private readonly timeoutMs: number;

  constructor(timeoutMs: number) {
    this.timeoutMs = timeoutMs;
  }

  /**
   * Match `query` against every theme identifier. A theme matches when each query word is a
   * prefix of one of its tokens or of consecutive tokens joined, or when all the words joined
   * are. When nothing matches, the search retries once with a trailing `s` dropped from each
   * word of four or more characters. The query must have at least one word — callers reject an
   * empty {@link themeQueryWords} first, since no words would match every theme.
   */
  async search(query: string, ctx: Context): Promise<ThemeSearchResult> {
    const { rows } = await this.load(ctx, ctx.signal);
    return this.match(rows, query);
  }

  /**
   * Best-effort suggestions for absent identifiers. Spend at most three seconds of the
   * caller's remaining budget, including the download and all alternatives in the query.
   */
  async suggest(identifiers: ReadonlySet<string>, ctx: Context): Promise<Map<string, string[]>> {
    const suggestions = new Map<string, string[]>();
    ctx.signal.throwIfAborted();
    const deadline = Math.min(Date.parse(ctx.timestamp) + 55_000, Date.now() + 3000);
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) return suggestions;
    const timeout = AbortSignal.timeout(remainingMs);
    let index: ThemeIndex;
    try {
      index = await this.load(ctx, AbortSignal.any([ctx.signal, timeout]));
    } catch (error) {
      ctx.signal.throwIfAborted();
      if (
        !timeout.aborted &&
        !(error instanceof McpError && error.data?.reason === 'gdelt_unavailable')
      )
        throw error;
      return suggestions;
    }
    for (const identifier of identifiers) {
      ctx.signal.throwIfAborted();
      if (Date.now() >= deadline) break;
      if (index.identifiers.has(identifier)) continue;
      const compact = identifier.replaceAll('_', '');
      const { matches } = this.match(index.rows, identifier);
      const preferred: string[] = [];
      const others: string[] = [];
      for (const { theme } of matches) {
        if (theme.replaceAll('_', '') === compact) preferred.push(theme);
        else if (others.length < 3) others.push(theme);
        if (preferred.length === 3) break;
      }
      suggestions.set(identifier, [...preferred, ...others].slice(0, 3));
    }
    return suggestions;
  }

  private match(rows: readonly ThemeRow[], query: string): ThemeSearchResult {
    const words = themeQueryWords(query);
    const exact = foldQuery(query).trim().toUpperCase();
    const matches = rankExactFirst(matchRows(rows, words), exact);
    if (matches.length > 0) return { matches };

    const singularWords = [
      ...new Set(
        words.map((w) =>
          w.length >= PLURAL_TRIM_MIN_LENGTH && w.endsWith('s') ? w.slice(0, -1) : w,
        ),
      ),
    ];
    if (singularWords.join(' ') === words.join(' ')) return { matches };
    return { matches: matchRows(rows, singularWords), singularWords };
  }

  /** An abort only cancels the download when the last waiter leaves. */
  private async load(ctx: Context, signal: AbortSignal): Promise<ThemeIndex> {
    signal.throwIfAborted();
    if (this.index) return this.index;
    if (!this.loading) {
      const controller = new AbortController();
      this.loading = { controller, waiters: 0, promise: this.fetchIndex(ctx, controller.signal) };
    }
    const load = this.loading;
    load.waiters++;
    const cancelled = Promise.withResolvers<never>();
    const abort = () => cancelled.reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    try {
      const index = await Promise.race([load.promise, cancelled.promise]);
      signal.throwIfAborted();
      this.index = index;
      return index;
    } finally {
      signal.removeEventListener('abort', abort);
      if (--load.waiters === 0) {
        this.loading = undefined;
        if (signal.aborted) load.controller.abort(signal.reason);
      }
    }
  }

  /**
   * Download and parse the lookup. Every failure — an HTTP error status (a 404 included, which
   * would otherwise read as "no such theme"), a network error, a timeout, or a body that is not
   * `THEME<TAB>count` lines — surfaces as the retryable `gdelt_unavailable`. The failure's own
   * text is quoted in the message, which reaches content[] as its `Error:` line.
   */
  private async fetchIndex(ctx: Context, signal: AbortSignal): Promise<ThemeIndex> {
    const startedAt = Date.now();
    let text: string;
    try {
      const response = await fetchWithTimeout(GKG_THEMES_URL, this.timeoutMs, ctx, { signal });
      text = await response.text();
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw serviceUnavailable(
        `GDELT's GKG theme lookup could not be downloaded: ${quoteText(detail)}`,
        { ...GDELT_UNAVAILABLE_DATA },
        { cause: error },
      );
    }
    const rows = parseThemeLookup(text);
    ctx.log.info('GKG theme lookup loaded', {
      themes: rows.length,
      durationInMs: Date.now() - startedAt,
    });
    return { rows, identifiers: new Set(rows.map((row) => row.theme)) };
  }
}

/** Drop the operator and remove accents in linear time before tokenization or exact ranking. */
function foldQuery(query: string): string {
  return query
    .replace(/^\s*theme:/i, '')
    .replace(/\p{M}/gu, '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '');
}

/**
 * Parse the lookup into rows ranked by count descending, then identifier. The file arrives
 * sorted by count already; ranking here keeps the order independent of that, and lets every
 * search return matches in rank order by filtering alone.
 */
function parseThemeLookup(text: string): readonly ThemeRow[] {
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === '') lines.pop();
  if (lines.length === 0) {
    throw serviceUnavailable("GDELT's GKG theme lookup came back empty.", {
      ...GDELT_UNAVAILABLE_DATA,
    });
  }
  const rows = lines.map((line, i): ThemeRow => {
    const match = LOOKUP_LINE.exec(line);
    if (!match) {
      throw serviceUnavailable(
        `GDELT's GKG theme lookup is malformed: line ${i + 1} is not a THEME<TAB>count pair.`,
        { ...GDELT_UNAVAILABLE_DATA },
      );
    }
    const theme = match[1] as string;
    const tokens = theme.toLowerCase().split(/[_-]+/).filter(Boolean);
    const starts: number[] = [];
    let offset = 0;
    for (const token of tokens) {
      starts.push(offset);
      offset += token.length;
    }
    return { theme, count: Number(match[2]), compact: tokens.join(''), starts };
  });
  return rows.sort((a, b) => b.count - a.count || compareIdentifiers(a.theme, b.theme));
}

/** Code-unit order, so ties rank the same on every runtime and locale. */
function compareIdentifiers(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Rows (in rank order) that every word matches, or that all the words joined match. */
function matchRows(rows: readonly ThemeRow[], words: readonly string[]): ThemeRow[] {
  const joined = words.length > 1 ? words.join('') : undefined;
  return rows.filter(
    (row) =>
      words.every((word) => startsAtToken(row, word)) ||
      (joined !== undefined && startsAtToken(row, joined)),
  );
}

function startsAtToken(row: ThemeRow, word: string): boolean {
  return row.starts.some((start) => row.compact.startsWith(word, start));
}

/** Move the match whose identifier equals the query as typed to the front. */
function rankExactFirst(matches: ThemeRow[], exact: string): ThemeRow[] {
  const at = matches.findIndex((row) => row.theme === exact);
  if (at <= 0) return matches;
  return [matches[at] as ThemeRow, ...matches.slice(0, at), ...matches.slice(at + 1)];
}

// ─── Init/accessor pattern ────────────────────────────────────────────────────

let _service: GdeltThemeService | undefined;

export function initGdeltThemeService(timeoutMs: number): void {
  _service = new GdeltThemeService(timeoutMs);
}

export function getGdeltThemeService(): GdeltThemeService {
  if (!_service)
    throw new Error('GdeltThemeService not initialized — call initGdeltThemeService() in setup()');
  return _service;
}
