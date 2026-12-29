/**
 * @fileoverview Guidance shared by article search, timeline, breakdown and tone distribution.
 * @module mcp-server/tools/doc-notice
 */
import type { Context } from '@cyanheads/mcp-ts-core';
import { getGdeltThemeService } from '@/services/gdelt/gdelt-theme-service.js';
import { scanQuery } from '@/services/gdelt/query-grammar.js';
import type { MirrorStandIn } from '@/services/gdelt/types.js';
import { conflictingDocCountryName, docCountryName } from '@/services/gkg-mirror/countries.js';
import { queryInputSchema } from './query-input.js';
import { mirrorAnswerNotice, partialCoverageNotice } from './source-provenance.js';

/** Every DOC query accepts FIPS codes and compact names. */
export function docQueryInputSchema(description: string) {
  return queryInputSchema(
    `${description} sourcecountry: uses FIPS codes (CH for China, GM for Germany) or names without spaces such as sourcecountry:southkorea.`,
  );
}

/** Common notice fields independent of the shape of each result. */
export const DOC_NOTICE_NOTE =
  'Explains recognized sourcecountry: codes, suggests listed alternatives for unlisted theme: filters on empty answers when available, and identifies partial mirror coverage.';

/** Quoted operator values belong to their operator. A quoted phrase is never itself a filter. */
export function docFilters(query: string) {
  const countries = new Set<string>();
  const themes = new Set<string>();
  let excludedDepth = 0;
  const tokens = scanQuery(query);
  for (const [i, token] of tokens.entries()) {
    if (token.type === '(') {
      const previous = tokens[i - 1];
      if (
        excludedDepth ||
        (previous?.type === 'element' && previous.word === '-' && !previous.phrase)
      )
        excludedDepth++;
      continue;
    }
    if (token.type === ')') {
      if (excludedDepth) excludedDepth--;
      continue;
    }
    if (token.phrase?.closed === false) continue;
    const colon = token.word.indexOf(':');
    if (colon < 0) continue;
    const name = token.word.slice(0, colon).toLowerCase();
    const value = token.phrase?.text ?? token.word.slice(colon + 1);
    if (name === 'sourcecountry' || name === '-sourcecountry') {
      if (/^[a-z]{2}$/i.test(value)) countries.add(value.toUpperCase());
    } else if (
      !excludedDepth &&
      name === 'theme' &&
      /^[a-z0-9_-]+$/i.test(value) &&
      /[a-z0-9]/i.test(value)
    ) {
      themes.add(value.toUpperCase());
    }
  }
  return { countries, themes };
}

/** Distinguish the labels GDELT publishes from the mapping used to filter mirrored outlets. */
function countryNotice(code: string, mirror: boolean) {
  const name = docCountryName(code);
  if (!name) return;
  const lookup = conflictingDocCountryName(code);
  if (lookup === null && !mirror)
    return `sourcecountry:${code} names ${name} in GDELT's domain table. DOC's lookup omits this code, so its effect on DOC is uncertain.`;
  if (lookup && !mirror)
    return `GDELT's DOC lookup names ${lookup} for sourcecountry:${code}, but its domain table names ${name}. Which outlets DOC selected is uncertain.`;
  return `sourcecountry:${code} is the FIPS code for ${name}${mirror ? ' on the GKG mirror' : ''}.`;
}

/** Flush once. Mirror matches can survive a lost label or smoothing, or leave a zero grid. */
export async function publishDocNotice(
  ctx: Context,
  query: string,
  notices: string[],
  standIn: MirrorStandIn | undefined,
  docEmpty: boolean,
) {
  if (standIn?.partial) notices.unshift(partialCoverageNotice(standIn.partial));
  const { countries, themes } = docFilters(query);
  for (const code of countries) {
    const notice = countryNotice(code, Boolean(standIn));
    if (notice) notices.push(notice);
  }
  if (themes.size && (standIn ? standIn.matched === 0 : docEmpty)) {
    const suggestions = await getGdeltThemeService().suggest(themes, ctx);
    for (const [id, matches] of suggestions) {
      const alternatives = matches.length
        ? ` Try ${matches.map((theme) => `theme:${theme}`).join(', ')}.`
        : '';
      notices.push(
        `theme:${id} is absent from GDELT's lookup but may still be valid.${alternatives}`,
      );
    }
    if (suggestions.size) notices.push('Find other identifiers with gdelt_search_themes.');
  }
  if (standIn) notices.push(mirrorAnswerNotice(standIn));
  if (notices.length) ctx.enrich.notice(notices.join(' '));
}
