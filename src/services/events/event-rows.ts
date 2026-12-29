/**
 * @fileoverview Read GDELT 2.0 export rows. Rank by initial mentions while retaining
 * only row references into the compressed archives until the page is known. A field split from
 * a decoded export can keep that whole export's text alive, so nothing retained holds one.
 * @module services/events/event-rows
 */

import { type GKG_FEEDS, GkgFeedError, inflateSingleEntryZip } from '../gkg-mirror/gkg-feed.js';
import { eventNames } from './cameo.js';

export type Feed = (typeof GKG_FEEDS)[number];
type Archive = { feed: Feed; slot: string; zip: Uint8Array };

export type EventFilters = {
  countries: ReadonlySet<string>;
  category?: string;
  actor?: string;
  place?: string;
};

const precisionNames = new Map([
  ['1', 'country'],
  ['2', 'US state'],
  ['3', 'US city or landmark'],
  ['4', 'world city or landmark'],
  ['5', 'world administrative division'],
]);

function numeric(raw: string | undefined) {
  return raw?.trim() && Number.isFinite(Number(raw)) ? Number(raw) : undefined;
}

// GDELT Event Codebook v2.0, ActionGeo columns 52–59 (one-based).
type Row = string[] & Record<0 | 6 | 16 | 52 | 53 | 59, string>;

/** Check all 61 columns, extracting ActionGeo_CountryCode and DATEADDED before
 * allocating fields. Each repetition consumes exactly one tab-delimited field. */
const RECORD = /^\d+\t(?:[^\t]*\t){52}([^\t]*)\t(?:[^\t]*\t){5}([^\t]*)\t[^\t]*$/;

function columns(line: string): Row {
  // RECORD already verified the arity, including empty fields.
  return line.split('\t') as Row;
}
function location(row: Row) {
  const type = row[51];
  return {
    country: row[53],
    place: row[52] || undefined,
    precision: type ? (precisionNames.get(type) ?? type) : undefined,
    adm1: row[54] || undefined,
    adm2: row[55] || undefined,
    latitude: numeric(row[56]),
    longitude: numeric(row[57]),
    featureId: row[58] || undefined,
  };
}

function event(row: Row, feed: Feed) {
  const day = row[1];
  const code = row[26];
  return {
    id: row[0],
    feed,
    eventDate:
      day && /^\d{8}$/.test(day)
        ? `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}`
        : undefined,
    dateAdded: row[59],
    actor1: row[6] || undefined,
    actor2: row[16] || undefined,
    eventCode: code || undefined,
    eventName: code ? eventNames.get(code) : undefined,
    rootCode: row[28] || undefined,
    quadClass: row[29] || undefined,
    goldstein: numeric(row[30]),
    mentions: numeric(row[31]),
    tone: numeric(row[34]),
    ...location(row),
    sourceUrl: row[60] || undefined,
  };
}

function matches(row: Row, filters: EventFilters) {
  const { category, actor, place } = filters;
  if (category && category !== row[category.length === 1 ? 29 : 28]) return false;
  if (place && !row[52].toLowerCase().includes(place)) return false;
  return !actor || row[6].toLowerCase().includes(actor) || row[16].toLowerCase().includes(actor);
}

/** `id` only breaks ranking ties. The page reads the reported ID from the archive again. */
type Match = { id: number; mentions: number | undefined; file: Archive; index: number };
type Place = { geo: ReturnType<typeof location>; count: number };

function compare(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function rank(a: Match, b: Match) {
  return (
    (b.mentions ?? -1) - (a.mentions ?? -1) ||
    a.id - b.id ||
    compare(a.file.slot, b.file.slot) ||
    compare(a.file.feed, b.file.feed) ||
    a.index - b.index
  );
}

const decode = new TextDecoder();
async function lines(file: Archive) {
  const bytes = await inflateSingleEntryZip(file.zip, file.slot);
  const records = decode.decode(bytes).split(/\r?\n/);
  if (records.at(-1) === '') records.pop();
  return records;
}

/** A file contributes atomically. A malformed record makes its slot unusable. */
export class EventRows {
  readonly #matches: Match[] = [];
  readonly #places = new Map<string, Place>();

  async add(file: Archive, filters: EventFilters): Promise<number | undefined> {
    let records: string[];
    try {
      records = await lines(file);
    } catch (error) {
      if (error instanceof GkgFeedError) return undefined;
      throw error;
    }
    const accepted: [Match, Row][] = [];
    if (!records.length) return undefined;
    for (const [index, line] of records.entries()) {
      const fields = RECORD.exec(line);
      if (!fields || fields[2] !== file.slot) return undefined;
      if (!fields[1] || !filters.countries.has(fields[1])) continue;
      const row = columns(line);
      if (!matches(row, filters)) continue;
      accepted.push([{ id: Number(row[0]), mentions: numeric(row[31]), file, index }, row]);
    }
    for (const [match, row] of accepted) {
      this.#matches.push(match);
      const geo = location(row);
      const key = JSON.stringify(geo.featureId ? [geo.country, geo.featureId] : geo);
      const current = this.#places.get(key);
      // Prefer a named feature. Break even equal-label ties on the remaining geography
      // so the representative never depends on which download finished first.
      if (!current) this.#places.set(key, { geo: structuredClone(geo), count: 1 });
      else {
        current.count++;
        if (
          Boolean(geo.place) !== Boolean(current.geo.place)
            ? geo.place
            : JSON.stringify(geo) < JSON.stringify(current.geo)
        )
          current.geo = structuredClone(geo);
      }
    }
    return accepted.length;
  }

  async page(offset: number, limit: number, signal: AbortSignal) {
    const totalEvents = this.#matches.length;
    const totalPlaces = this.#places.size;
    const end = offset + limit;
    const places = [...this.#places]
      .sort(([a, x], [b, y]) => y.count - x.count || compare(a, b))
      .slice(offset, end)
      .map(([, { geo, count }]) => ({ ...geo, count }));
    const page = this.#matches.sort(rank).slice(offset, end);
    const events: ReturnType<typeof event>[] = [];
    const groups = Map.groupBy(page.entries(), ([, match]) => match.file).entries();
    const hydrate = async () => {
      for (const [file, group] of groups) {
        signal.throwIfAborted();
        const records = await lines(file);
        for (const [i, { index }] of group) {
          const record = records[index];
          if (record === undefined)
            throw new Error('Validated event archive changed during paging.');
          events[i] = event(columns(record), file.feed);
        }
      }
    };
    await Promise.all(Array.from({ length: 4 }, hydrate));
    signal.throwIfAborted();
    return {
      totalEvents,
      totalPlaces,
      events,
      places,
      offset,
      limit,
      ...(end < Math.max(totalEvents, totalPlaces) && { nextOffset: end }),
    };
  }
}
