/**
 * @fileoverview Resolve the country of an action to the FIPS codes GDELT files its reports under.
 * @module services/events/action-countries
 */
import { docCountryName, resolveDocCountry } from '../gkg-mirror/countries.js';

/** ActionGeo codes the DOC country table does not list. */
const EVENT_CODES = new Map([
  ['OC', 'Oceans'],
  ['YI', 'Serbia and Montenegro'],
]);

/**
 * Written forms the DOC table lacks, or resolves to one of several codes. Keys carry the name's
 * lowercase letters only. `Congo` and `Palestine` stand for two codes each, and Serbia's reports
 * appear under both of its codes.
 */
const WRITTEN_FORMS = new Map<string, readonly string[]>([
  ['america', ['US']],
  ['bosnia', ['BK']],
  ['bosniaandherzegovina', ['BK']],
  ['britain', ['UK']],
  ['bruneidarussalam', ['BX']],
  ['burma', ['BM']],
  ['caboverde', ['CV']],
  ['congo', ['CF', 'CG']],
  ['congobrazzaville', ['CF']],
  ['congokinshasa', ['CG']],
  ['czechia', ['EZ']],
  ['democraticrepublicofcongo', ['CG']],
  ['dprk', ['KN']],
  ['drc', ['CG']],
  ['drcongo', ['CG']],
  ['emirates', ['AE']],
  ['eswatini', ['WZ']],
  ['falklandislands', ['FK']],
  ['falklands', ['FK']],
  ['gaza', ['GZ']],
  ['greatbritain', ['UK']],
  ['holland', ['NL']],
  ['holysee', ['VT']],
  ['islamicrepublicofiran', ['IR']],
  ['macao', ['MC']],
  ['northmacedonia', ['MK']],
  ['oceans', ['OC', 'OS']],
  ['palestine', ['GZ', 'WE']],
  ['palestinianterritories', ['GZ', 'WE']],
  ['republicofcongo', ['CF']],
  ['republicofireland', ['EI']],
  ['republicofkorea', ['KS']],
  ['republicofthecongo', ['CF']],
  ['russianfederation', ['RS']],
  ['serbia', ['RI', 'RB']],
  ['serbiaandmontenegro', ['YI']],
  ['slovakia', ['LO']],
  ['stateofpalestine', ['GZ', 'WE']],
  ['syrianarabrepublic', ['SY']],
  ['timorleste', ['TT']],
  ['turkiye', ['TU']],
  ['uae', ['AE']],
  ['unitedstatesofamerica', ['US']],
  ['usa', ['US']],
  ['vatican', ['VT']],
]);

/** Where GDELT files reports that a caller choosing `code` would expect, unless `under` is chosen too. */
const FILED_ELSEWHERE = [
  {
    code: 'GZ',
    under: 'IS',
    note: 'GDELT files most Gaza reports under Israel. Use country ["Israel","Gaza Strip"] with place "gaza" to read them all.',
  },
  {
    code: 'CG',
    under: 'CF',
    note: 'Reports that name only "Congo" are filed under CF. Add "CF" to country to include them.',
  },
];

/** Letters with the punctuation and spacing a country name can carry. */
const NAME = /^[\p{Script=Latin}\s.,'’‘ʼ&()-]+$/u;

/** Accept a two-letter FIPS code or a written name, in any case. Undefined when nothing lists it. */
export function resolveActionCountry(value: string): readonly string[] | undefined {
  const plain = value.normalize('NFKD').replace(/\p{M}/gu, '').trim();
  const code = plain.toUpperCase();
  if (EVENT_CODES.has(code)) return [code];
  if (!NAME.test(plain)) return;
  const key = plain
    .toLowerCase()
    .replace(/^the\s+/, '')
    .replace(/^st\b(?!$)/, 'saint')
    .replaceAll('&', 'and')
    .replace(/[^a-z]/g, '');
  const written = WRITTEN_FORMS.get(key);
  if (written) return written;
  const fips = resolveDocCountry(key);
  return fips ? [fips] : undefined;
}

/** The display name of a code {@link resolveActionCountry} returned. */
export function actionCountryName(code: string): string {
  return EVENT_CODES.get(code) ?? docCountryName(code) ?? code;
}

/** Notes on reports the chosen codes leave out because GDELT files them under another country. */
export function filingNotes(codes: ReadonlySet<string>): string[] {
  return FILED_ELSEWHERE.filter(({ code, under }) => codes.has(code) && !codes.has(under)).map(
    ({ note }) => note,
  );
}
