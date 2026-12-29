/**
 * @fileoverview Search action locations in GDELT 2.0 event exports.
 * @module mcp-server/tools/definitions/search-events.tool
 */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import {
  actionCountryName,
  filingNotes,
  resolveActionCountry,
} from '@/services/events/action-countries.js';
import { categoryChoices, categoryCode } from '@/services/events/cameo.js';
import { eventWindow, getEventService } from '@/services/events/event-service.js';
import { GKG_FEEDS } from '@/services/gkg-mirror/gkg-feed.js';
import {
  clampToCap,
  countInputSchema,
  limitClampSchema,
  renderLimitClamp,
} from '../limit-clamp.js';
import { escapeMarkdown, markdownLinkDestination, renderNotice } from '../markdown-escape.js';

const country = z.string().trim().min(1).describe('Action country name or FIPS code.');
const MAX_PAGE = 100;
const geography = z.object({
  country: z.string().describe('ActionGeo FIPS code.'),
  place: z.string().optional().describe('ActionGeo full name as reported.'),
  precision: z.string().optional().describe('ActionGeo resolution or raw type if unrecognized.'),
  adm1: z.string().optional().describe('First-level administrative code.'),
  adm2: z.string().optional().describe('Second-level administrative code.'),
  latitude: z.number().optional().describe('Centroid latitude in degrees.'),
  longitude: z.number().optional().describe('Centroid longitude in degrees.'),
  featureId: z
    .string()
    .optional()
    .describe('GDELT geographic feature identifier within the country.'),
});
const feed = z.enum(GKG_FEEDS).describe('Event export feed.');
const range = z.object({
  startDate: z.iso.date().describe('First UTC added day, inclusive.'),
  endDate: z.iso.date().describe('Last UTC added day, inclusive.'),
});

function renderLocation(location: z.infer<typeof geography>) {
  return [
    location.country,
    location.place,
    location.precision,
    location.featureId && `feature ${location.featureId}`,
    location.adm1 && `ADM1 ${location.adm1}`,
    location.adm2 && `ADM2 ${location.adm2}`,
    location.latitude != null && `lat ${location.latitude}`,
    location.longitude != null && `lon ${location.longitude}`,
  ]
    .filter(Boolean)
    .map((v) => escapeMarkdown(String(v)))
    .join(' · ');
}

/** Search both feeds by action geography, never by publisher or actor nationality. */
export const gdeltSearchEvents = tool('gdelt_search_events', {
  title: 'Search GDELT Events',
  description:
    'Find reported actions by location in GDELT 2.0 English and translated event files. Filter by CAMEO type, place and actors. Dates select when GDELT added the record (UTC), even for earlier events. Reads the first seven days and returns remainingRange for longer windows. Page events and places together with nextOffset. New files or recovered gaps can change ranks between calls. Counts are automated reports and may repeat an incident. Mentions cover the first update only.',
  annotations: { readOnlyHint: true, openWorldHint: true },
  errors: [
    {
      reason: 'unknown_country',
      code: JsonRpcErrorCode.ValidationError,
      when: 'A country name or FIPS code is unknown.',
      recovery:
        'Use the English name, e.g. South Korea, or the two-letter FIPS code, which can differ from ISO (China is CH).',
    },
    {
      reason: 'unknown_event_type',
      code: JsonRpcErrorCode.ValidationError,
      when: 'eventType is neither a root nor a class.',
      recovery: 'Use a root such as fight or 19, or a class such as material conflict or 4.',
    },
    {
      reason: 'invalid_date_range',
      code: JsonRpcErrorCode.ValidationError,
      when: 'Dates are reversed, before 2015-02-18 or in the future.',
      recovery: 'Use ordered UTC days from 2015-02-18 through today.',
    },
    {
      reason: 'events_busy',
      code: JsonRpcErrorCode.RateLimited,
      when: 'All event scans are occupied.',
      retryable: true,
      recovery: 'Wait for a scan to finish and retry.',
    },
    {
      reason: 'events_timeout',
      code: JsonRpcErrorCode.Timeout,
      when: 'The search did not finish within 55 seconds.',
      retryable: true,
      recovery: 'Request fewer days or a smaller limit. A retry reuses files already read.',
    },
    {
      reason: 'events_unavailable',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'Neither event feed supplied a usable file.',
      retryable: true,
      recovery: 'Retry later or select another UTC day with published exports.',
    },
  ],
  input: z.object({
    country: z
      .union([country, z.array(country).min(1).describe('Alternative action countries.')])
      .describe(
        'One or more action countries (OR), English names or FIPS codes, e.g. ["Sudan","ET"]. Two letters always read as FIPS, not ISO: CH is China, CN Comoros, AU Austria. The answer names each country it searched.',
      ),
    eventType: z
      .union([
        z.string().trim().min(1).describe('Root or class name or code.'),
        z.number().int().describe('Class 1–4 or root 10–20.'),
      ])
      .optional()
      .describe(
        `CAMEO name or code. Use strings "01"–"09" for early roots. Numbers 1–4 select classes, 10–20 roots. Choices: ${categoryChoices}.`,
      ),
    actor: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe('Case-insensitive substring in either actor name.'),
    place: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe('Case-insensitive substring in the action location name.'),
    startDate: z.iso
      .date()
      .optional()
      .describe('First UTC day added, YYYY-MM-DD, from 2015-02-18. Defaults to endDate or today.'),
    endDate: z.iso
      .date()
      .optional()
      .describe('Last UTC day added, inclusive YYYY-MM-DD. Defaults to today.'),
    offset: z
      .number()
      .int()
      .min(0)
      .default(0)
      .describe(
        'Zero-based offset for both lists. Continue with nextOffset and unchanged filters.',
      ),
    limit: countInputSchema(
      MAX_PAGE,
      10,
      'Records per list. Default 10, maximum 100. Larger requests clamp to 100 when clamping is enabled.',
    ),
  }),
  output: range.extend({
    remainingRange: range
      .optional()
      .describe('Next date range to request at offset zero after paging.'),
    countries: z
      .array(
        z
          .object({
            code: z.string().describe('ActionGeo FIPS code.'),
            name: z.string().describe('Country the code stands for.'),
          })
          .describe('One searched country.'),
      )
      .describe('Countries searched. A name can stand for several codes.'),
    partial: z
      .boolean()
      .describe('At least one slot was not read. Counts cover only usable files.'),
    coverage: z
      .array(
        z
          .object({
            feed,
            filesRead: z.number().describe('Usable slots in this feed.'),
            newestSlot: z.string().optional().describe('Newest slot read, YYYYMMDDHHMMSS UTC.'),
            publishedThrough: z
              .string()
              .optional()
              .describe('Newest published slot when a current manifest was available.'),
            gaps: z
              .array(
                z
                  .object({
                    startSlot: z.string().describe('First unread UTC slot, inclusive.'),
                    endSlot: z.string().describe('Last unread UTC slot, inclusive.'),
                    reason: z
                      .enum([
                        'missing',
                        'unavailable',
                        'invalid',
                        'deadline',
                        'unpublished',
                        'unknown',
                      ])
                      .describe(
                        '404, request failure, invalid export, scan deadline, beyond publication or uncertain publication.',
                      ),
                  })
                  .describe('An unread interval.'),
              )
              .describe('Contiguous ranges of unread slots.'),
          })
          .describe('Coverage of one event feed.'),
      )
      .describe('Separate English and translated coverage.'),
    days: z
      .array(
        z
          .object({
            date: z.string().describe('UTC day added.'),
            count: z
              .number()
              .nullable()
              .describe('Matching records, null when no file was usable.'),
            partial: z.boolean().describe('At least one file was not read for this day.'),
          })
          .describe('Matching records for one UTC day.'),
      )
      .describe('Counts across all pages.'),
    totalEvents: z.number().describe('Matching event records across all pages.'),
    totalPlaces: z.number().describe('Distinct places across all pages.'),
    events: z
      .array(
        geography
          .extend({
            id: z.string().describe('Global event ID.'),
            feed,
            eventDate: z
              .string()
              .optional()
              .describe('Event day, possibly earlier than the reporting day.'),
            dateAdded: z.string().describe('UTC time added, YYYYMMDDHHMMSS.'),
            actor1: z.string().optional().describe('First actor name.'),
            actor2: z.string().optional().describe('Second actor name.'),
            eventCode: z.string().optional().describe('Full CAMEO event code.'),
            eventName: z.string().optional().describe('CAMEO label when known.'),
            rootCode: z.string().optional().describe('Two-digit CAMEO root.'),
            quadClass: z.string().optional().describe('Cooperation or conflict class code.'),
            goldstein: z.number().optional().describe('Goldstein score for the event type.'),
            mentions: z.number().optional().describe('Mentions during the first update.'),
            tone: z.number().optional().describe('Average article tone.'),
            sourceUrl: z.string().optional().describe('Source article URL.'),
          })
          .describe('One reported action.'),
      )
      .describe('Descending initial mentions, then ascending event ID.'),
    places: z
      .array(
        geography
          .extend({ count: z.number().describe('Matching records at this place.') })
          .describe('One action location.'),
      )
      .describe(
        'Grouped by country and feature ID or available geography, representative label. Descending count then location key.',
      ),
    offset: z.number().describe('Applied offset.'),
    limit: z.number().describe('Applied size per list.'),
    nextOffset: z.number().optional().describe('Next offset while either list has more records.'),
  }),
  enrichment: {
    limitClamp: limitClampSchema,
    notice: z.string().describe('Interpretation and coverage caveats.'),
  },
  enrichmentTrailer: { limitClamp: { render: renderLimitClamp }, notice: { render: renderNotice } },
  async handler(input, ctx) {
    const countries = new Set<string>();
    for (const value of Array.isArray(input.country) ? input.country : [input.country]) {
      const codes = resolveActionCountry(value);
      if (!codes) throw ctx.fail('unknown_country', `Unknown action country "${value}".`);
      for (const code of codes) countries.add(code);
    }
    const category = input.eventType === undefined ? undefined : categoryCode(input.eventType);
    if (input.eventType !== undefined && !category)
      throw ctx.fail('unknown_event_type', `Unknown event type "${input.eventType}".`);
    const window = eventWindow(input.startDate, input.endDate);
    if (!window) throw ctx.fail('invalid_date_range');
    const limit = clampToCap(ctx, 'limit', input.limit, MAX_PAGE);
    const result = await getEventService().search(
      {
        ...window,
        countries,
        ...(category && { category }),
        ...(input.actor && { actor: input.actor.toLowerCase() }),
        ...(input.place && { place: input.place.toLowerCase() }),
        limit,
        offset: input.offset,
      },
      ctx.signal,
    );
    if (result.kind === 'busy') throw ctx.fail('events_busy');
    if (result.kind === 'timeout') throw ctx.fail('events_timeout');
    if (result.kind === 'unavailable') {
      const gaps = result.feeds.flatMap((f) =>
        f.gaps.map((g) => `${f.feed} ${g.startSlot}–${g.endSlot} ${g.reason}`),
      );
      throw ctx.fail('events_unavailable', `No usable event exports. ${gaps.join(', ')}.`);
    }
    const { kind, ...page } = result;
    const notices = [
      'Automated reports may repeat an incident. Mentions cover the first update only. Coordinates are centroids at the stated precision.',
      ...filingNotes(countries),
    ];
    if (page.partial)
      notices.push(
        'Partial counts cover only the files read. Check gaps and retry incomplete days before comparing totals.',
      );
    if (!page.totalEvents)
      notices.push(
        'No matching records in the files read. Try a broader date range or fewer filters.',
      );
    else if (!page.events.length && !page.places.length)
      notices.push('Offset is past both lists. Restart at offset 0.');
    ctx.enrich.notice(notices.join(' '));
    return {
      ...window,
      countries: [...countries].map((code) => ({ code, name: actionCountryName(code) })),
      ...page,
    };
  },
  format: (r) => {
    const lines = [
      `## GDELT events · ${r.countries.map((c) => `${escapeMarkdown(c.name)} (${escapeMarkdown(c.code)})`).join(', ')} · ${r.startDate}–${r.endDate} UTC`,
      `**${r.totalEvents} events · ${r.totalPlaces} places** · partial: ${r.partial} · offset ${r.offset} · limit ${r.limit}`,
    ];
    if (r.nextOffset !== undefined) lines.push(`Next offset: ${r.nextOffset}`);
    if (r.remainingRange)
      lines.push(`Remaining range: ${r.remainingRange.startDate}–${r.remainingRange.endDate}`);
    for (const f of r.coverage) {
      lines.push(
        `- ${f.feed}: ${f.filesRead} files · newest read ${f.newestSlot ?? 'none'}${f.publishedThrough ? ` · published through ${f.publishedThrough}` : ''}`,
      );
      for (const g of f.gaps) lines.push(`  - ${g.startSlot}–${g.endSlot}: ${g.reason}`);
    }
    for (const day of r.days)
      lines.push(`- ${day.date}: ${day.count ?? 'unread'} · partial: ${day.partial}`);
    if (r.places.length) lines.push('', '### Places');
    for (const p of r.places) lines.push(`- ${p.count} · ${renderLocation(p)}`);
    if (r.events.length) lines.push('', '### Events');
    for (const e of r.events) {
      const source =
        e.sourceUrl &&
        (/^https?:\/\//i.test(e.sourceUrl)
          ? `[Source](${markdownLinkDestination(e.sourceUrl)})`
          : escapeMarkdown(e.sourceUrl));
      lines.push(
        `- ${escapeMarkdown(e.id)} · ${e.feed} · added ${e.dateAdded} · event ${e.eventDate ?? 'unknown'} · ${renderLocation(e)}`,
        `  - Actor 1: ${escapeMarkdown(e.actor1 ?? 'unknown')} · Actor 2: ${escapeMarkdown(e.actor2 ?? 'unknown')}`,
        `  - CAMEO ${escapeMarkdown(e.eventCode ?? 'unknown')} · ${escapeMarkdown(e.eventName ?? 'unknown')} · root ${escapeMarkdown(e.rootCode ?? 'unknown')} · class ${escapeMarkdown(e.quadClass ?? 'unknown')}`,
        `  - Mentions ${e.mentions ?? 'unknown'} · Goldstein ${e.goldstein ?? 'unknown'} · tone ${e.tone ?? 'unknown'}${source ? ` · ${source}` : ''}`,
      );
    }
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
