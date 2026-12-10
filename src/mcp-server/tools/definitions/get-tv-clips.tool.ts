/**
 * @fileoverview GDELT TV clips tool. Retrieves matching TV news clips with transcript
 * excerpts and Internet Archive viewing links.
 * @module mcp-server/tools/definitions/get-tv-clips.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { getGdeltTvService } from '@/services/gdelt/gdelt-tv-service.js';
import {
  describeDateRangeFault,
  describeResolvedTimespan,
  describeTvTimespanFault,
  GDELT_DATETIME_PATTERN,
  isWithinWindow,
  parseRecordTimestamp,
  planTvWindowContinuation,
  renderContinuationWindows,
  resolveEffectiveWindow,
  tvRequestWindow,
} from '../date-range.js';
import {
  clampToCap,
  countInputSchema,
  limitClampSchema,
  renderLimitClamp,
} from '../limit-clamp.js';
import {
  escapeMarkdown,
  markdownUrl,
  quoteText,
  renderNotice,
  renderQueryEcho,
} from '../markdown-escape.js';
import {
  effectiveQuerySchema,
  GROUPED_QUERY_NOTE,
  queryInputSchema,
  resolveTvEffectiveQuery,
} from '../query-input.js';
import { renderStaleResponse, staleResponseSchema } from '../stale-response.js';
import {
  describeStationRangeMisses,
  describeUnresolvedStations,
  parseStationIds,
  stationLabel,
} from '../station-ids.js';
import { defaultTvResolution, TV_PERIOD_NAMES } from '../tv-covered-window.js';

/** Where a window edge has to fall for GDELT's whole-period answer to reach nothing past it. */
const PERIOD_EDGES = {
  hour: 'on the hour',
  day: 'at midnight UTC',
  month: 'at the start of a UTC month',
} as const satisfies Record<ReturnType<typeof defaultTvResolution>, string>;

/**
 * Hard ceiling GDELT's TV API serves in one clip request. Past it there is no offset or
 * cursor — the cap-hit disclosure switches from "raise maxRecords" to partitioning the date
 * window. A larger `maxRecords` runs at this ceiling when clamping is enabled.
 */
const MAX_RECORDS_CEILING = 3000;

/** One clip record — the output item schema, and the type `renderClip` renders. */
const clipSchema = z
  .object({
    show: z.string().describe('Show name (e.g. "Anderson Cooper 360").'),
    station: z
      .string()
      .optional()
      .describe(
        'Station ID — the value the stations input and the station: operator take (e.g. ' +
          '"FOXNEWS"). Absent when GDELT\'s label for the station could not be resolved to an ID; ' +
          'notice says why.',
      ),
    stationName: z
      .string()
      .describe(
        'GDELT\'s display label for the station (e.g. "FOX News"). Empty when GDELT returned the ' +
          'clip without one; notice says so.',
      ),
    date: z.string().describe('Air datetime in ISO 8601 format.'),
    snippet: z.string().describe('15-second transcript excerpt surrounding the match.'),
    archiveUrl: z.string().describe('Internet Archive URL to view the full 1-minute clip.'),
    thumbnail: z.string().optional().describe('Clip thumbnail URL when provided by the archive.'),
  })
  .describe('A single TV news clip with transcript excerpt and archive link.');

/**
 * Where to look when no clip aired inside the window, worded for what the caller sent: a
 * pinned window is checked against the archive span, a timespan or no window at all is told
 * to pin one.
 */
function noClipGuidance(input: {
  startDatetime?: string | undefined;
  endDatetime?: string | undefined;
}): string {
  return input.startDatetime && input.endDatetime
    ? `TV coverage varies by station — check that ${input.startDatetime}–${input.endDatetime} falls inside the selected stations' monitoring dates with gdelt_list_tv_stations, or broaden the query.`
    : 'TV coverage varies by station — use gdelt_list_tv_stations to verify station IDs and monitoring dates, then supply explicit startDatetime/endDatetime inside that coverage.';
}

const CLIP_NOUN = { singular: 'clip', plural: 'clips' };

/** One clip's content[] block. */
function renderClip(c: z.infer<typeof clipSchema>): string {
  const lines = [
    `\n### ${escapeMarkdown(c.show)} — ${escapeMarkdown(stationLabel(c), 'heading-end')}`,
    `**Date:** ${escapeMarkdown(c.date)}`,
    `**Snippet:** ${escapeMarkdown(c.snippet)}`,
    `**View clip:** ${markdownUrl(c.archiveUrl)}`,
  ];
  if (c.thumbnail) lines.push(`**Thumbnail:** ${markdownUrl(c.thumbnail)}`);
  return lines.join('\n');
}

export const gdeltGetTvClips = tool('gdelt_get_tv_clips', {
  title: 'Get GDELT TV Clips',
  description:
    "Retrieve the top matching TV news clips for a query from the Internet Archive's Television News Archive: returns every fetched in-window clip, up to 3,000. Each clip includes show name, the station's display name — with its station ID when that name resolves to one — air timestamp, a 15-second transcript excerpt, and a direct link to view the full one-minute clip. Use after gdelt_search_tv to read the actual transcript content driving a coverage spike — pass a series' station value as stations here. GDELT answers a TV window in whole clock hours when it spans up to 7 days, whole UTC days when shorter than 3 years, and whole UTC months beyond, so clips it returns from outside an explicit startDatetime/endDatetime window are dropped — though they still spend maxRecords. 3,000 is a hard per-call ceiling and GDELT offers no cursor: when a query fills it, re-query narrower startDatetime/endDatetime windows — the response hands back the exact windows to use. Archive coverage varies by station; use gdelt_list_tv_stations for station IDs and monitoring date ranges.",
  annotations: { readOnlyHint: true, openWorldHint: true },

  errors: [
    {
      reason: 'invalid_date_range',
      code: JsonRpcErrorCode.ValidationError,
      when: 'Only one of startDatetime / endDatetime was supplied, one of them is not a real UTC calendar timestamp, or startDatetime is not earlier than endDatetime.',
      recovery:
        'Supply both startDatetime and endDatetime as real UTC calendar timestamps, with startDatetime earlier than endDatetime, or omit both and use timespan instead.',
    },
    {
      reason: 'invalid_query',
      code: JsonRpcErrorCode.ValidationError,
      when: 'A stations entry is not a station ID, the query has OR outside parentheses with no single reading, the query ends in unquoted OR while stations are supplied, GDELT rejected the query — no station was selected, or the query string is malformed — or the TV timespan is malformed.',
      recovery:
        'Read the recovery hint for the specific rule the query broke; when no station was selected, list valid IDs with gdelt_list_tv_stations.',
      thrownBy: 'service',
    },
    {
      reason: 'gdelt_rate_limited',
      code: JsonRpcErrorCode.RateLimited,
      when: 'GDELT rejected the request for its one-request-per-five-seconds limit, or too many requests were already queued for this one to start in time.',
      retryable: true,
      recovery:
        'Back off before retrying; five seconds is minimum request spacing, not a recovery guarantee, and rate limiting may persist longer. Honor Retry-After when supplied.',
      thrownBy: 'service',
    },
    {
      reason: 'gdelt_unavailable',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'GDELT TV API is unreachable or temporarily returned no usable data.',
      retryable: true,
      recovery: 'Retry after a short delay; GDELT may be temporarily unavailable.',
      thrownBy: 'service',
    },
  ],

  input: z.object({
    query: queryInputSchema(
      'Search query for TV transcript content. Same TV operators as gdelt_search_tv: ' +
        'station:CNN, network:CBS, market:"National", show:"Anderson Cooper", context:"vaccine".',
    ),
    stations: z
      .array(z.string())
      .optional()
      .describe(
        'Station IDs to filter to (e.g. ["CNN", "FOXNEWS"]) — the stationId values gdelt_list_tv_stations returns, not display labels such as "FOX News". Alternatively use station:, network:, or quoted market: selectors in query. A selector is required; use gdelt_list_tv_stations for networks, markets, and monitoring dates.',
      ),
    timespan: z
      .string()
      .optional()
      .describe(
        "Relative window counting back from now. Positive whole numbers with known units (such as d, m, or y) resolve locally. A leading plus sign and a space before the unit are optional. Fractional amounts and unknown units are sent to GDELT as supplied. Now is past the end of most stations' monitoring, so for archived periods set startDatetime/endDatetime inside a station's range from gdelt_list_tv_stations. Ignored when startDatetime/endDatetime are set.",
      ),
    startDatetime: z
      .string()
      .regex(GDELT_DATETIME_PATTERN, 'startDatetime must be exactly 14 digits (YYYYMMDDHHMMSS).')
      .optional()
      .describe(
        'Start datetime in GDELT format YYYYMMDDHHMMSS — exactly 14 digits, no separators ' +
          '(e.g. 20200101000000). Must pair with endDatetime; supplying only one of the two is rejected.',
      ),
    endDatetime: z
      .string()
      .regex(GDELT_DATETIME_PATTERN, 'endDatetime must be exactly 14 digits (YYYYMMDDHHMMSS).')
      .optional()
      .describe(
        'End datetime in GDELT format YYYYMMDDHHMMSS — exactly 14 digits, no separators ' +
          '(e.g. 20200131235959). Must pair with startDatetime; supplying only one of the two is rejected.',
      ),
    maxRecords: countInputSchema(
      MAX_RECORDS_CEILING,
      50,
      "Maximum number of clips to fetch. Defaults to 50; values above 3000 run at 3000 with a limitClamp disclosure unless clamping is disabled. Every fetched in-window record is returned. 3000 is GDELT's hard per-call ceiling, with no cursor; split a query that fills it into narrower startDatetime/endDatetime windows.",
    ),
    sort: z
      .enum(['relevance', 'dateDesc', 'dateAsc'])
      .default('relevance')
      .describe(
        'Sort order: relevance (default), dateDesc (newest first), dateAsc (oldest first).',
      ),
  }),

  output: z.object({
    clips: z.array(clipSchema).describe('Matching TV clips sorted per the sort parameter.'),
  }),

  // Query echo, returned count, cap continuations, and explicit-window drop notices.
  enrichment: {
    effectiveQuery: effectiveQuerySchema,
    totalCount: z.number().describe('Number of clips returned.'),
    limitClamp: limitClampSchema,
    notice: z
      .string()
      .optional()
      .describe(
        `Guidance on an incomplete or empty result. ${GROUPED_QUERY_NOTE} When no clips matched, or every returned clip aired outside the requested window: the resolved timespan window; for each selected station whose monitoring range the window misses, that range and how to search inside it; and how to check station monitoring dates and choose an explicit window. When GDELT returned clips aired outside the requested window, how many were dropped. When the maxRecords cap was reached, raise maxRecords below the 3000 ceiling or narrow the date window at it. When a returned clip has no station ID, why: GDELT returned it without a station label, or its station catalog did not load or has no entry for the named label — with how to look the ID up. Absent when the query ran as given, a non-empty result set is below the cap, no clip was dropped as out of window, and every clip carries its station ID.`,
      ),
    continuationWindows: z
      .array(
        z
          .object({
            startDatetime: z
              .string()
              .describe('Start of this window in GDELT format YYYYMMDDHHMMSS.'),
            endDatetime: z.string().describe('End of this window in GDELT format YYYYMMDDHHMMSS.'),
          })
          .describe('One window to re-query with the same query string.'),
      )
      .optional()
      .describe(
        'Windows to re-run this query against when maxRecords reaches its 3000 ceiling: the queried window split in two on a clock hour, with no shared second. Absent when no window is known or narrowing cannot reach further clips.',
      ),
    staleResponse: staleResponseSchema,
  },

  enrichmentTrailer: {
    effectiveQuery: { render: renderQueryEcho },
    limitClamp: { render: renderLimitClamp },
    notice: { render: renderNotice },
    continuationWindows: { render: renderContinuationWindows },
    staleResponse: { render: renderStaleResponse },
  },

  async handler(input, ctx) {
    const startedAt = Date.now();
    const stationIds = parseStationIds(input.stations);
    const dateRangeFault = describeDateRangeFault(input.startDatetime, input.endDatetime);
    if (dateRangeFault) {
      throw ctx.fail('invalid_date_range', dateRangeFault);
    }
    const timespanFault = describeTvTimespanFault(input);
    if (timespanFault) {
      throw ctx.fail('invalid_query', 'Invalid TV timespan.', {
        recovery: { hint: timespanFault },
      });
    }

    const { query, notice: groupedNotice } = resolveTvEffectiveQuery(input.query, stationIds);
    const maxRecords = clampToCap(ctx, 'maxRecords', input.maxRecords, MAX_RECORDS_CEILING);
    ctx.log.info('gdelt_get_tv_clips', { query: input.query, maxRecords });
    const svc = getGdeltTvService();

    /**
     * GDELT TV answers whole UTC periods — clock hours up to 7 days, days under 3 years, months
     * beyond, the start floored to its period and the end's period included in full — picked from
     * the span it is sent, and rejects a window under 30 minutes. An explicit window under two
     * hours goes out with its start floored to the clock hour and at least an hour long; a longer
     * one goes out as given (an on-the-hour end a second early), so its span, and the period GDELT
     * answers it in, stay the caller's. Any width is accepted and the same clips come back.
     */
    const requested =
      input.startDatetime && input.endDatetime
        ? tvRequestWindow({ startDatetime: input.startDatetime, endDatetime: input.endDatetime })
        : undefined;
    const { clips: upstream, stationCatalogUnavailable } = await svc.getTvClips(
      {
        query,
        ...(stationIds.length > 0 && { stations: stationIds }),
        ...(input.timespan && { timespan: input.timespan }),
        ...requested,
        maxRecords,
        sort: input.sort,
      },
      ctx,
    );

    // That whole-period answer carries clips from outside an explicit window at any edge not on a
    // period boundary, so they are dropped — the echoed window stays exact and
    // continuation windows stay disjoint. A timespan is resolved by GDELT on its own clock,
    // which this server cannot observe, so a timespan call drops nothing. The cap is still
    // judged on the upstream count: GDELT filled maxRecords whatever it filled it with.
    const window = resolveEffectiveWindow(input, 'tv');
    const pinned = requested ? window : undefined;
    const fetched = pinned
      ? upstream.filter((c) => {
          const aired = parseRecordTimestamp(c.date);
          return aired === undefined || isWithinWindow(pinned, aired);
        })
      : upstream;
    const dropped = upstream.length - fetched.length;
    const clips = fetched;
    const capHit = upstream.length >= maxRecords;
    const belowCeiling = maxRecords < MAX_RECORDS_CEILING;
    ctx.enrich.echo(query);
    ctx.enrich.total(clips.length);

    // Either empty answer — nothing returned, or every clip aired outside the window — names the
    // selected stations the window misses. A catalog this call already failed to load is not
    // requested again.
    const ranges =
      clips.length === 0 && window && stationIds.length > 0 && !stationCatalogUnavailable
        ? await svc.stationRanges(ctx, startedAt)
        : undefined;
    const rangeMisses =
      window && ranges ? describeStationRangeMisses(stationIds, ranges, window) : '';

    // Every notice segment for this response accumulates here and is flushed once —
    // ctx.enrich.notice is last-wins, so a second call would silently drop the first.
    const notices: string[] = groupedNotice ? [groupedNotice] : [];
    if (upstream.length === 0) {
      notices.push(
        `No TV clips matched ${quoteText(query)}.${describeResolvedTimespan(input, 'tv')}${rangeMisses} ${noClipGuidance(input)}`,
      );
    } else if (capHit) {
      if (belowCeiling) {
        notices.push(
          `GDELT returned ${upstream.length} clips (maxRecords cap reached — there may be more). ` +
            `Raise maxRecords (up to ${MAX_RECORDS_CEILING}) to fetch more.`,
        );
      } else {
        const continuation = planTvWindowContinuation(window);
        if (continuation.windows) ctx.enrich({ continuationWindows: continuation.windows });
        notices.push(
          `GDELT returned ${upstream.length} clips — maxRecords is already at its ${MAX_RECORDS_CEILING} ceiling, ` +
            `so more clips almost certainly matched. ${continuation.guidance}`,
        );
      }
    }
    if (pinned && requested && dropped > 0) {
      // GDELT picks the periods from the length of the window it was sent.
      const periods = defaultTvResolution(requested);
      const droppedClips = `GDELT answers this window in whole ${TV_PERIOD_NAMES[periods]}, so it also returned ${dropped} ${dropped === 1 ? 'clip' : 'clips'} aired outside ${pinned.startDatetime}–${pinned.endDatetime}; ${dropped === 1 ? 'it was' : 'they were'} dropped.`;
      notices.push(
        capHit
          ? `${droppedClips} ${dropped === 1 ? 'It' : 'They'} took ${dropped} of the ${maxRecords} maxRecords slots, so in-window clips past them were not fetched.`
          : `${droppedClips} That is expected at any window edge not ${PERIOD_EDGES[periods]} — including the edges continuationWindows hands back — and not a sign of missing results.`,
      );
      if (fetched.length === 0) {
        notices.push(
          `No clip aired inside the window.${describeResolvedTimespan(input, 'tv')}${rangeMisses} ${noClipGuidance(input)}`,
        );
      }
    }
    const unresolved = describeUnresolvedStations(
      clips,
      stationCatalogUnavailable === true,
      CLIP_NOUN,
    );
    if (unresolved) notices.push(unresolved);
    if (notices.length > 0) ctx.enrich.notice(notices.join(' '));

    ctx.log.info('gdelt_get_tv_clips completed', {
      upstream: upstream.length,
      dropped,
      count: clips.length,
    });
    return { clips };
  },

  format: (result) => {
    const lines: string[] = [`## GDELT TV Clips`];
    if (result.clips.length === 0) lines.push('No clips returned.');
    for (const c of result.clips) lines.push(renderClip(c));
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
