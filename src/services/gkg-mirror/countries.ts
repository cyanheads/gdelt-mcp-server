/**
 * @fileoverview FIPS 10-4 country codes and names for the GKG mirror's `sourcecountry:` operator
 * and its artlist and `timelinesourcecountry` output, and for the `sourcecountry:` operator a
 * coverage breakdown's country series carries. Merged from DOC's country lookup
 * (`LOOKUP-COUNTRIES.TXT`, the codes and names `sourcecountry:` accepts) and GDELT's
 * domain-to-country file (`DOMAINSBYCOUNTRY-ALLLANGUAGES.TXT`, the source of every stored
 * `source_country`). Display names are the domain file's (`United Kingdom`, which the mirror's
 * breakdown labels carry); DOC lookup names that differ are kept as aliases, so a series named
 * from either file resolves.
 *
 * The table is a constant, not a read of `gkg_domain_country`, because the query compiler runs on
 * the main thread with no store access and must reject a country DOC would reject.
 * @module services/gkg-mirror/countries
 */

/**
 * Ordered by name. Where two codes share a name (`RI` and `RB`, both Serbia), the first listed is
 * the one the name resolves to; `RI` is DOC's code. `GV` is Guinea: DOC's lookup labels it
 * Equatorial Guinea, the domain file's name for `EK`, which is listed first and so keeps the name.
 */
const DOC_COUNTRIES: ReadonlyArray<{
  fips: string;
  name: string;
  aliases?: readonly string[];
  /** DOC names a different country, or omits this domain-file code entirely (null). */
  conflictingLookupName?: string | null;
}> = [
  { fips: 'AF', name: 'Afghanistan' },
  { fips: 'AX', name: 'Akrotiri Sovereign Base Area' },
  { fips: 'AL', name: 'Albania' },
  { fips: 'AG', name: 'Algeria' },
  { fips: 'AQ', name: 'American Samoa' },
  { fips: 'AN', name: 'Andorra' },
  { fips: 'AO', name: 'Angola' },
  { fips: 'AV', name: 'Anguilla' },
  { fips: 'AY', name: 'Antarctica' },
  { fips: 'AC', name: 'Antigua and Barbuda' },
  { fips: 'AR', name: 'Argentina' },
  { fips: 'AM', name: 'Armenia' },
  { fips: 'AA', name: 'Aruba' },
  { fips: 'AT', name: 'Ashmore and Cartier Islands' },
  { fips: 'AS', name: 'Australia' },
  { fips: 'AU', name: 'Austria' },
  { fips: 'AJ', name: 'Azerbaijan' },
  { fips: 'BF', name: 'Bahamas', aliases: ['Bahamas, The'] },
  { fips: 'BA', name: 'Bahrain' },
  { fips: 'FQ', name: 'Baker Island' },
  { fips: 'BG', name: 'Bangladesh' },
  { fips: 'BB', name: 'Barbados' },
  { fips: 'BS', name: 'Bassas da India' },
  { fips: 'BO', name: 'Belarus' },
  { fips: 'BE', name: 'Belgium' },
  { fips: 'BH', name: 'Belize' },
  { fips: 'BN', name: 'Benin' },
  { fips: 'BD', name: 'Bermuda' },
  { fips: 'BT', name: 'Bhutan' },
  { fips: 'BL', name: 'Bolivia' },
  { fips: 'BK', name: 'Bosnia-Herzegovina' },
  { fips: 'BC', name: 'Botswana' },
  { fips: 'BV', name: 'Bouvet Island' },
  { fips: 'BR', name: 'Brazil' },
  { fips: 'IO', name: 'British Indian Ocean Territory' },
  { fips: 'VI', name: 'British Virgin Islands' },
  { fips: 'BX', name: 'Brunei' },
  { fips: 'BU', name: 'Bulgaria' },
  { fips: 'UV', name: 'Burkina Faso' },
  { fips: 'BY', name: 'Burundi' },
  { fips: 'CB', name: 'Cambodia' },
  { fips: 'CM', name: 'Cameroon' },
  { fips: 'CA', name: 'Canada' },
  { fips: 'CV', name: 'Cape Verde' },
  { fips: 'CJ', name: 'Cayman Islands' },
  { fips: 'CT', name: 'Central African Republic' },
  { fips: 'CD', name: 'Chad' },
  { fips: 'CI', name: 'Chile' },
  { fips: 'CH', name: 'China' },
  { fips: 'KT', name: 'Christmas Island' },
  { fips: 'IP', name: 'Clipperton Island' },
  { fips: 'CO', name: 'Colombia' },
  { fips: 'CN', name: 'Comoros' },
  { fips: 'CF', name: 'Congo' },
  { fips: 'CW', name: 'Cook Islands' },
  { fips: 'CR', name: 'Coral Sea Islands' },
  { fips: 'CS', name: 'Costa Rica' },
  { fips: 'HR', name: 'Croatia' },
  { fips: 'CU', name: 'Cuba' },
  { fips: 'CY', name: 'Cyprus' },
  { fips: 'EZ', name: 'Czech Republic' },
  { fips: 'CG', name: 'Democratic Republic of the Congo' },
  { fips: 'DA', name: 'Denmark' },
  { fips: 'DX', name: 'Dhekelia Sovereign Base Area' },
  { fips: 'DJ', name: 'Djibouti' },
  { fips: 'DO', name: 'Dominica' },
  { fips: 'DR', name: 'Dominican Republic' },
  { fips: 'TT', name: 'East Timor' },
  { fips: 'EC', name: 'Ecuador' },
  { fips: 'EG', name: 'Egypt' },
  { fips: 'ES', name: 'El Salvador' },
  { fips: 'EK', name: 'Equatorial Guinea' },
  { fips: 'ER', name: 'Eritrea' },
  { fips: 'EN', name: 'Estonia' },
  { fips: 'ET', name: 'Ethiopia' },
  { fips: 'PJ', name: 'Etorofu, Habomai, Kunashiri and Shikotan Islands' },
  { fips: 'EU', name: 'Europa Island' },
  { fips: 'FK', name: 'Falkland Islands Islas Malvinas' },
  { fips: 'FO', name: 'Faroe Islands' },
  { fips: 'FJ', name: 'Fiji' },
  { fips: 'FI', name: 'Finland' },
  { fips: 'FR', name: 'France' },
  { fips: 'FG', name: 'French Guiana' },
  { fips: 'FP', name: 'French Polynesia' },
  { fips: 'FS', name: 'French Southern and Antarctic Lands' },
  { fips: 'GB', name: 'Gabon' },
  { fips: 'GA', name: 'Gambia' },
  { fips: 'GZ', name: 'Gaza Strip' },
  { fips: 'GG', name: 'Georgia' },
  { fips: 'GM', name: 'Germany' },
  { fips: 'GH', name: 'Ghana' },
  { fips: 'GI', name: 'Gibraltar' },
  { fips: 'GO', name: 'Glorioso Islands' },
  { fips: 'GR', name: 'Greece' },
  { fips: 'GL', name: 'Greenland' },
  { fips: 'GJ', name: 'Grenada' },
  { fips: 'GP', name: 'Guadeloupe' },
  { fips: 'GQ', name: 'Guam' },
  { fips: 'GT', name: 'Guatemala' },
  { fips: 'GK', name: 'Guernsey' },
  { fips: 'GV', name: 'Guinea', conflictingLookupName: 'Equatorial Guinea' },
  { fips: 'PU', name: 'Guinea-Bissau' },
  { fips: 'GY', name: 'Guyana' },
  { fips: 'HA', name: 'Haiti' },
  { fips: 'HM', name: 'Heard Island and McDonald Islands' },
  { fips: 'HO', name: 'Honduras' },
  { fips: 'HK', name: 'Hong Kong' },
  { fips: 'HQ', name: 'Howland Island' },
  { fips: 'HU', name: 'Hungary' },
  { fips: 'IC', name: 'Iceland' },
  { fips: 'IN', name: 'India' },
  { fips: 'ID', name: 'Indonesia' },
  { fips: 'IR', name: 'Iran' },
  { fips: 'IZ', name: 'Iraq' },
  { fips: 'EI', name: 'Ireland' },
  { fips: 'IM', name: 'Isle of Man' },
  { fips: 'IS', name: 'Israel' },
  { fips: 'IT', name: 'Italy' },
  { fips: 'IV', name: 'Ivory Coast', aliases: ['Cote dIvoire'] },
  { fips: 'JM', name: 'Jamaica' },
  { fips: 'JN', name: 'Jan Mayen' },
  { fips: 'JA', name: 'Japan' },
  { fips: 'DQ', name: 'Jarvis Island' },
  { fips: 'JE', name: 'Jersey' },
  { fips: 'JQ', name: 'Johnston Atoll' },
  { fips: 'JO', name: 'Jordan' },
  { fips: 'JU', name: 'Juan de Nova Island' },
  { fips: 'KZ', name: 'Kazakhstan' },
  { fips: 'CK', name: 'Keeling Islands', aliases: ['Cocos Keeling Islands'] },
  { fips: 'KE', name: 'Kenya' },
  { fips: 'KQ', name: 'Kingman Reef' },
  { fips: 'KR', name: 'Kiribati' },
  { fips: 'KV', name: 'Kosovo' },
  { fips: 'KU', name: 'Kuwait' },
  { fips: 'KG', name: 'Kyrgyzstan' },
  { fips: 'LA', name: 'Laos' },
  { fips: 'LG', name: 'Latvia' },
  { fips: 'LE', name: 'Lebanon' },
  { fips: 'LT', name: 'Lesotho' },
  { fips: 'LI', name: 'Liberia' },
  { fips: 'LY', name: 'Libya' },
  { fips: 'LS', name: 'Liechtenstein' },
  { fips: 'LH', name: 'Lithuania' },
  { fips: 'LU', name: 'Luxembourg' },
  { fips: 'MC', name: 'Macau' },
  { fips: 'MK', name: 'Macedonia' },
  { fips: 'MA', name: 'Madagascar' },
  { fips: 'MI', name: 'Malawi' },
  { fips: 'MY', name: 'Malaysia' },
  { fips: 'MV', name: 'Maldives' },
  { fips: 'ML', name: 'Mali' },
  { fips: 'MT', name: 'Malta' },
  { fips: 'RM', name: 'Marshall Islands' },
  { fips: 'MB', name: 'Martinique' },
  { fips: 'MR', name: 'Mauritania' },
  { fips: 'MP', name: 'Mauritius' },
  { fips: 'MF', name: 'Mayotte' },
  { fips: 'MX', name: 'Mexico' },
  { fips: 'FM', name: 'Micronesia' },
  { fips: 'MQ', name: 'Midway Islands' },
  { fips: 'MD', name: 'Moldova' },
  { fips: 'MN', name: 'Monaco' },
  { fips: 'MG', name: 'Mongolia' },
  { fips: 'MJ', name: 'Montenegro' },
  { fips: 'MH', name: 'Montserrat' },
  { fips: 'MO', name: 'Morocco' },
  { fips: 'MZ', name: 'Mozambique' },
  { fips: 'BM', name: 'Myanmar' },
  { fips: 'WA', name: 'Namibia' },
  { fips: 'NR', name: 'Nauru' },
  { fips: 'BQ', name: 'Navassa Island' },
  { fips: 'NP', name: 'Nepal' },
  { fips: 'NL', name: 'Netherlands' },
  { fips: 'NT', name: 'Netherlands Antilles' },
  { fips: 'NC', name: 'New Caledonia' },
  { fips: 'NZ', name: 'New Zealand' },
  { fips: 'NU', name: 'Nicaragua' },
  { fips: 'NG', name: 'Niger' },
  { fips: 'NI', name: 'Nigeria' },
  { fips: 'NE', name: 'Niue' },
  { fips: 'NM', name: 'No Mans Land' },
  { fips: 'NF', name: 'Norfolk Island' },
  { fips: 'KN', name: 'North Korea' },
  { fips: 'CQ', name: 'Northern Mariana Islands' },
  { fips: 'NO', name: 'Norway' },
  { fips: 'OS', name: 'Oceans' },
  { fips: 'MU', name: 'Oman' },
  { fips: 'PK', name: 'Pakistan' },
  { fips: 'PS', name: 'Palau' },
  { fips: 'LQ', name: 'Palmyra Atoll' },
  { fips: 'PM', name: 'Panama' },
  { fips: 'PP', name: 'Papua New Guinea' },
  { fips: 'PF', name: 'Paracel Islands' },
  { fips: 'PA', name: 'Paraguay' },
  { fips: 'PE', name: 'Peru' },
  { fips: 'RP', name: 'Philippines' },
  { fips: 'PC', name: 'Pitcairn Islands' },
  { fips: 'PL', name: 'Poland' },
  { fips: 'PO', name: 'Portugal' },
  { fips: 'RQ', name: 'Puerto Rico' },
  { fips: 'QA', name: 'Qatar' },
  { fips: 'RE', name: 'Reunion' },
  { fips: 'RO', name: 'Romania' },
  { fips: 'RS', name: 'Russia' },
  { fips: 'RW', name: 'Rwanda' },
  { fips: 'SH', name: 'Saint Helena' },
  { fips: 'SC', name: 'Saint Kitts and Nevis' },
  { fips: 'ST', name: 'Saint Lucia' },
  { fips: 'RN', name: 'Saint Martin' },
  { fips: 'SB', name: 'Saint Pierre and Miquelon' },
  { fips: 'VC', name: 'Saint Vincent and the Grenadines' },
  { fips: 'TB', name: 'Saint-Barthelemy Island' },
  { fips: 'WS', name: 'Samoa' },
  { fips: 'SM', name: 'San Marino' },
  { fips: 'TP', name: 'Sao Tome and Principe' },
  { fips: 'SA', name: 'Saudi Arabia' },
  { fips: 'SG', name: 'Senegal' },
  { fips: 'RI', name: 'Serbia' },
  { fips: 'RB', name: 'Serbia', conflictingLookupName: null },
  { fips: 'SE', name: 'Seychelles' },
  { fips: 'SL', name: 'Sierra Leone' },
  { fips: 'SN', name: 'Singapore' },
  { fips: 'LO', name: 'Slovak Republic', conflictingLookupName: 'Czechoslovakia' },
  { fips: 'SI', name: 'Slovenia' },
  { fips: 'BP', name: 'Solomon Islands' },
  { fips: 'SO', name: 'Somalia' },
  { fips: 'SF', name: 'South Africa' },
  { fips: 'SX', name: 'South Georgia and the South Sandwich Islands' },
  { fips: 'KS', name: 'South Korea' },
  { fips: 'OD', name: 'South Sudan' },
  { fips: 'SP', name: 'Spain' },
  { fips: 'PG', name: 'Spratly Islands' },
  { fips: 'CE', name: 'Sri Lanka' },
  { fips: 'SU', name: 'Sudan' },
  { fips: 'NS', name: 'Suriname' },
  { fips: 'SV', name: 'Svalbard' },
  { fips: 'WZ', name: 'Swaziland' },
  { fips: 'SW', name: 'Sweden' },
  { fips: 'SZ', name: 'Switzerland' },
  { fips: 'SY', name: 'Syria' },
  { fips: 'TW', name: 'Taiwan' },
  { fips: 'TI', name: 'Tajikistan' },
  { fips: 'TZ', name: 'Tanzania' },
  { fips: 'TH', name: 'Thailand' },
  { fips: 'TO', name: 'Togo' },
  { fips: 'TL', name: 'Tokelau' },
  { fips: 'TN', name: 'Tonga' },
  { fips: 'TD', name: 'Trinidad and Tobago' },
  { fips: 'TE', name: 'Tromelin Island' },
  { fips: 'TS', name: 'Tunisia' },
  { fips: 'TU', name: 'Turkey' },
  { fips: 'TX', name: 'Turkmenistan' },
  { fips: 'TK', name: 'Turks and Caicos Islands' },
  { fips: 'TV', name: 'Tuvalu' },
  { fips: 'UG', name: 'Uganda' },
  { fips: 'UP', name: 'Ukraine' },
  { fips: 'UF', name: 'Undersea Features' },
  { fips: 'UU', name: 'Undesignated Sovereignty' },
  { fips: 'AE', name: 'United Arab Emirates' },
  { fips: 'UK', name: 'United Kingdom' },
  { fips: 'US', name: 'United States' },
  { fips: 'UY', name: 'Uruguay' },
  { fips: 'UZ', name: 'Uzbekistan' },
  { fips: 'NH', name: 'Vanuatu' },
  { fips: 'VT', name: 'Vatican City' },
  { fips: 'VE', name: 'Venezuela' },
  { fips: 'VM', name: 'Vietnam', aliases: ['Vietnam, Democratic Republic of'] },
  { fips: 'VQ', name: 'Virgin Islands' },
  { fips: 'WQ', name: 'Wake Island' },
  { fips: 'WF', name: 'Wallis and Futuna' },
  { fips: 'WE', name: 'West Bank' },
  { fips: 'WI', name: 'Western Sahara' },
  { fips: 'YM', name: 'Yemen' },
  { fips: 'ZA', name: 'Zambia' },
  { fips: 'ZI', name: 'Zimbabwe' },
];

/** Lowercase letters only: `unitedarabemirates`, `United Arab Emirates`, and `guinea-bissau` resolve alike. */
function nameKey(value: string): string {
  return value.toLowerCase().replace(/[^a-z]/g, '');
}

const countryByFips = new Map(DOC_COUNTRIES.map((c) => [c.fips, c]));

/** Every code each name or alias stands for, in table order. */
const fipsByName = new Map<string, string[]>();
for (const c of DOC_COUNTRIES) {
  const names = [c.name, ...(c.aliases ?? [])];
  if (c.conflictingLookupName) names.push(c.conflictingLookupName);
  for (const name of names) {
    const key = nameKey(name);
    fipsByName.set(key, [...(fipsByName.get(key) ?? []), c.fips]);
  }
}

/** Letters plus the punctuation a written-out name can carry (`bahamas,the`, `guinea-bissau`, `coted'ivoire`). */
const COUNTRY_VALUE = /^[A-Za-z,.'-]+$/;

/**
 * Resolve a `sourcecountry:` value to its FIPS code: a two-letter FIPS code, or a country name
 * written without spaces, in any case. Undefined when neither table lists it.
 */
export function resolveDocCountry(value: string): string | undefined {
  if (!COUNTRY_VALUE.test(value)) return;
  if (value.length === 2) {
    const fips = value.toUpperCase();
    return countryByFips.has(fips) ? fips : undefined;
  }
  return fipsByName.get(nameKey(value))?.[0];
}

/** The display name of a FIPS code, or undefined for a code neither table names. */
export function docCountryName(fips: string): string | undefined {
  return countryByFips.get(fips)?.name;
}

/** The conflicting DOC label, null for a mirror-only code, undefined for no known conflict. */
export function conflictingDocCountryName(fips: string): string | null | undefined {
  return countryByFips.get(fips)?.conflictingLookupName;
}

/**
 * The `sourcecountry:<FIPS>` operator for a country name as a breakdown series carries it (a
 * display name or alias, matched as {@link resolveDocCountry} matches names). Undefined when the
 * name stands for no code or for several: `Serbia` (`RI` and `RB`), `Equatorial Guinea` (`EK`,
 * and `GV` in DOC's lookup).
 */
export function sourceCountryOperator(name: string): string | undefined {
  const codes = fipsByName.get(nameKey(name));
  return codes?.length === 1 ? `sourcecountry:${codes[0]}` : undefined;
}
