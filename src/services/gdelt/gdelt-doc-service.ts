/**
 * @fileoverview Service wrapping the GDELT DOC API v2. Handles article search,
 * coverage timelines, tone distribution, and language/country breakdowns.
 * @module services/gdelt/gdelt-doc-service
 */

import type { Context } from '@cyanheads/mcp-ts-core';
import type { AppConfig } from '@cyanheads/mcp-ts-core/config';
import type { StorageService } from '@cyanheads/mcp-ts-core/storage';
import type { ServerConfig } from '@/config/server-config.js';
import {
  type DocDateResolution,
  normalizeGdeltDate,
  parseDocDateResolution,
} from './date-resolution.js';
import { applyTimeRange, type GdeltFetchOptions, gdeltFetch } from './gdelt-fetch.js';
import type {
  Article,
  RawArticle,
  RawDocQueryDetails,
  RawTimelineSeries,
  RawTimelineVolInfoPoint,
} from './types.js';

const DOC_ENDPOINT = '/doc/doc';

/** Per-call fetch options a DOC method passes through to {@link gdeltFetch}. */
export type DocFetchOptions = Pick<GdeltFetchOptions, 'hasFallback' | 'deadline'>;

export type DocTimelineMode = 'timelinevol' | 'timelinevolraw' | 'timelinevolinfo' | 'timelinetone';
export type DocBreakdownMode = 'timelinelang' | 'timelinesourcecountry';

export type DocSearchParams = {
  query: string;
  timespan?: string;
  startDatetime?: string;
  endDatetime?: string;
  maxRecords?: number;
  sort?: 'relevance' | 'dateDesc' | 'dateAsc' | 'toneDesc' | 'toneAsc' | 'hybridRel';
};

export type DocTimelineParams = {
  query: string;
  mode: DocTimelineMode;
  timespan?: string;
  startDatetime?: string;
  endDatetime?: string;
  smoothing?: number;
};

export type DocToneParams = {
  query: string;
  timespan?: string;
  startDatetime?: string;
  endDatetime?: string;
};

export type DocBreakdownParams = {
  query: string;
  mode: DocBreakdownMode;
  timespan?: string;
  startDatetime?: string;
  endDatetime?: string;
  smoothing?: number;
};

export type ArticleSearchResult = {
  articles: Article[];
  totalReturned: number;
};

export type TimelineDataPoint = {
  date: string;
  value: number;
  norm?: number;
  articles?: Array<{ url: string; title: string }>;
};

export type TimelineSeries = {
  label: string;
  data: TimelineDataPoint[];
};

export type ToneHistogramBin = {
  bin: number;
  count: number;
  articles: Array<{ url: string; title: string }>;
};

export type BreakdownSeries = {
  label: string;
  data: Array<{ date: string; value: number }>;
};

/** A timeline or breakdown answer: its series, and the timestep DOC reported for them. */
export type DocSeriesAnswer<S> = {
  series: S[];
  /** `query_details.date_resolution`, when it names a resolution DOC uses. */
  reportedResolution?: DocDateResolution;
};

export class GdeltDocService {
  private readonly baseUrl: string;

  constructor(_config: AppConfig, _storage: StorageService, serverConfig: ServerConfig) {
    this.baseUrl = serverConfig.baseUrl + DOC_ENDPOINT;
  }

  /** Search articles (artlist mode). */
  async searchArticles(
    params: DocSearchParams,
    ctx: Context,
    options?: DocFetchOptions,
  ): Promise<ArticleSearchResult> {
    const urlParams = this.buildBaseParams(params.query);
    urlParams.set('mode', 'artlist');
    if (params.maxRecords) urlParams.set('maxrecords', String(params.maxRecords));
    if (params.sort && params.sort !== 'relevance') {
      const sortMap = {
        dateDesc: 'DateDesc',
        dateAsc: 'DateAsc',
        toneDesc: 'ToneDesc',
        toneAsc: 'ToneAsc',
        hybridRel: 'HybridRel',
      } as const;
      urlParams.set('sort', sortMap[params.sort]);
    }
    applyTimeRange(urlParams, params.timespan, params.startDatetime, params.endDatetime);

    const raw = await this.fetch<{ articles?: RawArticle[] }>(urlParams, ctx, options);
    const articles = (raw.articles ?? []).map(normalizeArticle);
    return { articles, totalReturned: articles.length };
  }

  /** Fetch a coverage or tone timeline. */
  async getTimeline(
    params: DocTimelineParams,
    ctx: Context,
    options?: DocFetchOptions,
  ): Promise<DocSeriesAnswer<TimelineSeries>> {
    const urlParams = this.buildBaseParams(params.query);
    urlParams.set('mode', params.mode);
    if (params.smoothing != null) urlParams.set('timelinesmooth', String(params.smoothing));
    applyTimeRange(urlParams, params.timespan, params.startDatetime, params.endDatetime);

    if (params.mode === 'timelinevolinfo') {
      const raw = await this.fetch<{
        timeline?: Array<{ series?: string; data?: RawTimelineVolInfoPoint[] }>;
        query_details?: RawDocQueryDetails;
      }>(urlParams, ctx, options);
      return withReportedResolution(parseVolInfoTimeline(raw), raw.query_details);
    }

    const raw = await this.fetch<{
      timeline?: RawTimelineSeries[];
      query_details?: RawDocQueryDetails;
    }>(urlParams, ctx, options);
    return withReportedResolution(
      parseTimeline(raw, params.mode === 'timelinevolraw'),
      raw.query_details,
    );
  }

  /** Fetch tone distribution histogram (tonechart mode). */
  async getToneDistribution(
    params: DocToneParams,
    ctx: Context,
    options?: DocFetchOptions,
  ): Promise<ToneHistogramBin[]> {
    const urlParams = this.buildBaseParams(params.query);
    urlParams.set('mode', 'tonechart');
    applyTimeRange(urlParams, params.timespan, params.startDatetime, params.endDatetime);

    const raw = await this.fetch<{
      tonechart?: Array<{
        bin: number;
        count: number;
        toparts?: Array<{ url: string; title: string }>;
      }>;
    }>(urlParams, ctx, options);
    return (raw.tonechart ?? []).map((b) => ({
      bin: b.bin,
      count: b.count,
      articles: b.toparts ?? [],
    }));
  }

  /** Fetch language or source-country breakdown time series. */
  async getBreakdown(
    params: DocBreakdownParams,
    ctx: Context,
    options?: DocFetchOptions,
  ): Promise<DocSeriesAnswer<BreakdownSeries>> {
    const urlParams = this.buildBaseParams(params.query);
    urlParams.set('mode', params.mode);
    if (params.smoothing != null) urlParams.set('timelinesmooth', String(params.smoothing));
    applyTimeRange(urlParams, params.timespan, params.startDatetime, params.endDatetime);

    const raw = await this.fetch<{
      timeline?: RawTimelineSeries[];
      query_details?: RawDocQueryDetails;
    }>(urlParams, ctx, options);
    const series = parseTimeline(raw).map((s) => ({
      label: s.label,
      data: s.data.map((d) => ({ date: d.date, value: d.value })),
    }));
    return withReportedResolution(series, raw.query_details);
  }

  // ─── Private helpers ────────────────────────────────────────────────────────

  private buildBaseParams(query: string): URLSearchParams {
    const p = new URLSearchParams();
    p.set('query', query);
    p.set('format', 'json');
    return p;
  }

  private fetch<T>(params: URLSearchParams, ctx: Context, options?: DocFetchOptions): Promise<T> {
    return gdeltFetch<T>(this.baseUrl, params, ctx, 'GdeltDocService.fetch', 'GDELT DOC', options);
  }
}

// ─── Normalizers ─────────────────────────────────────────────────────────────

function normalizeArticle(raw: RawArticle): Article {
  return {
    url: raw.url,
    title: raw.title,
    seendate: raw.seendate,
    domain: raw.domain,
    language: raw.language,
    sourcecountry: raw.sourcecountry,
    ...(raw.socialimage ? { socialimage: raw.socialimage } : {}),
  };
}

/** `series` beside the resolution `queryDetails` names, when it names one DOC uses. */
function withReportedResolution<S>(
  series: S[],
  queryDetails: RawDocQueryDetails | undefined,
): DocSeriesAnswer<S> {
  const reportedResolution = parseDocDateResolution(queryDetails?.date_resolution);
  return { series, ...(reportedResolution && { reportedResolution }) };
}

function parseTimeline(
  raw: { timeline?: RawTimelineSeries[] },
  rawVolume = false,
): TimelineSeries[] {
  return (raw.timeline ?? []).map((s) => ({
    label: s.series ?? 'Series',
    data: (s.data ?? []).map((d) => ({
      date: normalizeGdeltDate(d.date),
      value: d.value,
      ...(rawVolume && d.norm != null && { norm: d.norm }),
    })),
  }));
}

function parseVolInfoTimeline(raw: {
  timeline?: Array<{ series?: string; data?: RawTimelineVolInfoPoint[] }>;
}): TimelineSeries[] {
  return (raw.timeline ?? []).map((s) => ({
    label: s.series ?? 'Volume Intensity',
    data: (s.data ?? []).map((d) => ({
      date: normalizeGdeltDate(d.date),
      value: d.value,
      ...(d.toparts?.length
        ? {
            articles: d.toparts.map((a) => ({ url: a.url, title: a.title })),
          }
        : {}),
    })),
  }));
}

// ─── Init/accessor pattern ────────────────────────────────────────────────────

let _service: GdeltDocService | undefined;

export function initGdeltDocService(
  config: AppConfig,
  storage: StorageService,
  serverConfig: ServerConfig,
): void {
  _service = new GdeltDocService(config, storage, serverConfig);
}

export function getGdeltDocService(): GdeltDocService {
  if (!_service)
    throw new Error('GdeltDocService not initialized — call initGdeltDocService() in setup()');
  return _service;
}
