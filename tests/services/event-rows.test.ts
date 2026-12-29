/**
 * @fileoverview What an event scan keeps between files: ranking keys and distinct places, never
 * the decoded text of the exports they came from.
 * @module tests/services/event-rows.test
 */

import { readFileSync } from 'node:fs';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { expect, it } from 'vitest';
import { EventRows } from '@/services/events/event-rows.js';
import { buildGkgZip } from '../helpers/gkg-feed-fixtures.js';

const MB = 1024 * 1024;
const FILES = 12;
const FILE_BYTES = 4 * MB;

/** Bytes still reachable after a full collection, on either runtime and without a launch flag. */
function reachable() {
  const { Bun } = globalThis as { Bun?: { gc: (synchronous: boolean) => void } };
  if (Bun) Bun.gc(true);
  else {
    setFlagsFromString('--expose-gc');
    (runInNewContext('gc') as () => void)();
  }
  // Node keeps long decoded text outside its heap.
  const { heapUsed, external } = process.memoryUsage();
  return heapUsed + external;
}

it('releases the text of each export once its matches are ranked', async () => {
  const fixture = readFileSync(new URL('../fixtures/event-rows.tsv', import.meta.url), 'utf8');
  const template = fixture.split('\n', 1)[0]?.split('\t') ?? [];
  const slot = '20261227000000';
  const record = (changes: Record<number, string>) =>
    Object.assign([...template], { 59: slot }, changes).join('\t');
  // One Sudanese record per file, each at a place of its own, beside text from elsewhere.
  const elsewhere = `${record({ 0: '1', 53: 'IZ' })}\n`;
  const filler = elsewhere.repeat(Math.ceil(FILE_BYTES / elsewhere.length));
  const archives = Array.from(
    { length: FILES },
    (_, i) =>
      new Uint8Array(
        buildGkgZip(
          `${filler}${record({ 0: `${1339808560 + i}`, 52: `Settlement number ${i}, Kassala, Sudan`, 53: 'SU', 58: `-${2177 + i}` })}\n`,
        ),
      ),
  );

  const rows = new EventRows();
  const before = reachable();
  for (const zip of archives)
    expect(await rows.add({ feed: 'english', slot, zip }, { countries: new Set(['SU']) })).toBe(1);
  // The engine may hold the last file read. Holding every file costs at least FILES of them.
  expect(reachable() - before).toBeLessThan((FILES * FILE_BYTES) / 2);

  const page = await rows.page(0, FILES, new AbortController().signal);
  expect(page).toMatchObject({ totalEvents: FILES, totalPlaces: FILES });
  expect(page.events[0]).toMatchObject({ id: '1339808560', country: 'SU' });
  expect(page.places.map(({ place }) => place)).toContain('Settlement number 7, Kassala, Sudan');
});
