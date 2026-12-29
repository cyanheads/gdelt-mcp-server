<div align="center">
  <h1>@cyanheads/gdelt-mcp-server</h1>
  <p><b>Search global news coverage, reported events by location and US TV transcripts from the GDELT Project via MCP. STDIO or Streamable HTTP.</b>
  <div>12 Tools</div>
  </p>
</div>

<div align="center">

[![Version](https://img.shields.io/badge/Version-0.11.0-blue.svg?style=flat-square)](./CHANGELOG.md) [![License](https://img.shields.io/badge/License-Apache%202.0-orange.svg?style=flat-square)](./LICENSE) [![Docker](https://img.shields.io/badge/Docker-ghcr.io-2496ED?style=flat-square&logo=docker&logoColor=white)](https://github.com/users/cyanheads/packages/container/package/gdelt-mcp-server) [![MCP SDK](https://img.shields.io/badge/MCP%20SDK-^2.6.0-green.svg?style=flat-square)](https://modelcontextprotocol.io/) [![npm](https://img.shields.io/npm/v/@cyanheads/gdelt-mcp-server?style=flat-square&logo=npm&logoColor=white)](https://www.npmjs.com/package/@cyanheads/gdelt-mcp-server) [![TypeScript](https://img.shields.io/badge/TypeScript-^7.1.2-3178C6.svg?style=flat-square)](https://www.typescriptlang.org/) [![Bun](https://img.shields.io/badge/Bun-v1.5.0-blueviolet.svg?style=flat-square)](https://bun.sh/)

</div>

<div align="center">

[![Install in Claude Desktop](https://img.shields.io/badge/Install_in-Claude_Desktop-D97757?style=for-the-badge&logo=anthropic&logoColor=white)](https://github.com/cyanheads/gdelt-mcp-server/releases/latest/download/gdelt-mcp-server.mcpb) [![Install in Codex](https://img.shields.io/badge/Install_in-Codex-000000?style=for-the-badge&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyByb2xlPSJpbWciIHZpZXdCb3g9IjAgMCAyNCAyNCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48dGl0bGU%2BT3BlbkFJPC90aXRsZT48cGF0aCBmaWxsPSJ3aGl0ZSIgZD0iTTIyLjI4MTkgOS44MjExYTUuOTg0NyA1Ljk4NDcgMCAwIDAtLjUxNTctNC45MTA4IDYuMDQ2MiA2LjA0NjIgMCAwIDAtNi41MDk4LTIuOUE2LjA2NTEgNi4wNjUxIDAgMCAwIDQuOTgwNyA0LjE4MThhNS45ODQ3IDUuOTg0NyAwIDAgMC0zLjk5NzcgMi45IDYuMDQ2MiA2LjA0NjIgMCAwIDAgLjc0MjcgNy4wOTY2IDUuOTggNS45OCAwIDAgMCAuNTExIDQuOTEwNyA2LjA1MSA2LjA1MSAwIDAgMCA2LjUxNDYgMi45MDAxQTUuOTg0NyA1Ljk4NDcgMCAwIDAgMTMuMjU5OSAyNGE2LjA1NTcgNi4wNTU3IDAgMCAwIDUuNzcxOC00LjIwNTggNS45ODk0IDUuOTg5NCAwIDAgMCAzLjk5NzctMi45MDAxIDYuMDU1NyA2LjA1NTcgMCAwIDAtLjc0NzUtNy4wNzI5em0tOS4wMjIgMTIuNjA4MWE0LjQ3NTUgNC40NzU1IDAgMCAxLTIuODc2NC0xLjA0MDhsLjE0MTktLjA4MDQgNC43NzgzLTIuNzU4MmEuNzk0OC43OTQ4IDAgMCAwIC4zOTI3LS42ODEzdi02LjczNjlsMi4wMiAxLjE2ODZhLjA3MS4wNzEgMCAwIDEgLjAzOC4wNTJ2NS41ODI2YTQuNTA0IDQuNTA0IDAgMCAxLTQuNDk0NSA0LjQ5NDR6bS05LjY2MDctNC4xMjU0YTQuNDcwOCA0LjQ3MDggMCAwIDEtLjUzNDYtMy4wMTM3bC4xNDIuMDg1MiA0Ljc4MyAyLjc1ODJhLjc3MTIuNzcxMiAwIDAgMCAuNzgwNiAwbDUuODQyOC0zLjM2ODV2Mi4zMzI0YS4wODA0LjA4MDQgMCAwIDEtLjAzMzIuMDYxNUw5Ljc0IDE5Ljk1MDJhNC40OTkyIDQuNDk5MiAwIDAgMS02LjE0MDgtMS42NDY0ek0yLjM0MDggNy44OTU2YTQuNDg1IDQuNDg1IDAgMCAxIDIuMzY1NS0xLjk3MjhWMTEuNmEuNzY2NC43NjY0IDAgMCAwIC4zODc5LjY3NjVsNS44MTQ0IDMuMzU0My0yLjAyMDEgMS4xNjg1YS4wNzU3LjA3NTcgMCAwIDEtLjA3MSAwbC00LjgzMDMtMi43ODY1QTQuNTA0IDQuNTA0IDAgMCAxIDIuMzQwOCA3Ljg3MnptMTYuNTk2MyAzLjg1NThMMTMuMTAzOCA4LjM2NCAxNS4xMTkyIDcuMmEuMDc1Ny4wNzU3IDAgMCAxIC4wNzEgMGw0LjgzMDMgMi43OTEzYTQuNDk0NCA0LjQ5NDQgMCAwIDEtLjY3NjUgOC4xMDQydi01LjY3NzJhLjc5Ljc5IDAgMCAwLS40MDctLjY2N3ptMi4wMTA3LTMuMDIzMWwtLjE0Mi0uMDg1Mi00Ljc3MzUtMi43ODE4YS43NzU5Ljc3NTkgMCAwIDAtLjc4NTQgMEw5LjQwOSA5LjIyOTdWNi44OTc0YS4wNjYyLjA2NjIgMCAwIDEgLjAyODQtLjA2MTVsNC44MzAzLTIuNzg2NmE0LjQ5OTIgNC40OTkyIDAgMCAxIDYuNjgwMiA0LjY2ek04LjMwNjUgMTIuODYzbC0yLjAyLTEuMTYzOGEuMDgwNC4wODA0IDAgMCAxLS4wMzgtLjA1NjdWNi4wNzQyYTQuNDk5MiA0LjQ5OTIgMCAwIDEgNy4zNzU3LTMuNDUzN2wtLjE0Mi4wODA1TDguNzA0IDUuNDU5YS43OTQ4Ljc5NDggMCAwIDAtLjM5MjcuNjgxM3ptMS4wOTc2LTIuMzY1NGwyLjYwMi0xLjQ5OTggMi42MDY5IDEuNDk5OHYyLjk5OTRsLTIuNTk3NCAxLjQ5OTctMi42MDY3LTEuNDk5N1oiLz48L3N2Zz4%3D)](https://developers.openai.com/codex/mcp) [![Install in GitHub Copilot](https://img.shields.io/badge/Install_in-GitHub_Copilot-000000?style=for-the-badge&logo=githubcopilot&logoColor=white)](https://vscode.dev/redirect?url=vscode:mcp/install?%7B%22name%22%3A%22gdelt-mcp-server%22%2C%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40cyanheads%2Fgdelt-mcp-server%22%5D%7D)

[![Framework](https://img.shields.io/badge/Built%20on-@cyanheads/mcp--ts--core-67E8F9?style=flat-square)](https://www.npmjs.com/package/@cyanheads/mcp-ts-core)

</div>

<div align="center">

**Public Hosted Server:** [https://gdelt.caseyjhand.com/mcp](https://gdelt.caseyjhand.com/mcp)

</div>

---

## Overview

Search global news in 65+ languages and find reported events by location, actor and action. Article search and relative DOC `timespan` windows cover the last three months. Explicit dates reach older windows in all four timeline modes, source language and country breakdowns, and tone distributions. Sentence search covers the last 72 hours of English-language reporting.

The five TV tools cover historical transcripts across 150+ stations with different monitoring dates. GDELT's TV 2.0 endpoint now returns a relocation page, so these calls can fail until the [TV migration](https://github.com/cyanheads/gdelt-mcp-server/issues/114).

### Tools

| Tool | Description |
|:---|:---|
| `gdelt_search_articles` | Search recent global news with full-text and filter operators. Returns every fetched in-window article, up to 250 per call, with date-window continuation guidance at the provider ceiling. |
| `gdelt_search_events` | Find machine-coded reports by action location, actor and CAMEO category. Compare day and place counts and inspect the source URLs. |
| `gdelt_search_sentences` | Read the sentences of the last 72 hours of English-language news that hold every query term, one per article, with the surrounding text and a window to re-run for the next matches. |
| `gdelt_get_coverage_timeline` | Track normalized coverage, raw matching-article counts with monitored denominators, or average tone. Expand supplied article references for selected timesteps. |
| `gdelt_get_tone_distribution` | Get a tone histogram (bins ~−30 to +30) showing whether coverage is uniformly negative, bimodal, or clustered near neutral. |
| `gdelt_get_coverage_breakdown` | Compare coverage by source language or source country. Values are normalized shares of each source population's media output, not additive article counts. |
| `gdelt_search_themes` | Find GKG theme identifiers for the `theme:` operator the DOC tools accept — `drought` finds `NATURAL_DISASTER_DROUGHT`, `cyberattack` finds `CYBER_ATTACK` — ranked by the count GDELT's theme lookup lists. |
| `gdelt_search_tv` | Search television news closed captions and return separate station timelines or pooled coverage. |
| `gdelt_get_tv_breakdown` | Rank stations by airtime share or matching-clip count, and shows by share of matching clips. |
| `gdelt_get_tv_clips` | Retrieve up to 3,000 matching TV clips with transcript excerpts and Internet Archive viewing links, returning every fetched in-window clip. |
| `gdelt_get_tv_context` | Get the most frequent co-occurring words and phrases from GDELT's relevance-ranked sample of TV clips matching a query. |
| `gdelt_list_tv_stations` | List TV stations with market, network, and monitoring date ranges — all of them, or filtered by station ID, network, or market — to verify station availability before querying. |

## Capability reference

### `gdelt_search_articles` <sub>tool</sub>

- Full GDELT query syntax: phrases, boolean OR, exclusion, filter operators (`sourcecountry:`, `sourcelang:`, `domain:`, `theme:`, `tone<`/`tone>`), proximity (`near20:`) and repetition (`repeat3:`) — `gdelt_search_themes` finds the identifiers `theme:` takes
- A `sourcecountry:` filter selects the outlet by FIPS code (`CH` for China, `GM` for Germany, `AU` for Austria). Use a name without spaces such as `sourcecountry:southkorea` to avoid ISO code confusion. The four DOC tools explain recognized codes in the notice, including exclusions.
- For links older than three months, use `gdelt_get_coverage_timeline` with `volume_with_articles` and explicit dates. Expand a timestep with `points` to see the links GDELT supplied.
- Configurable sort (`relevance`, `dateDesc`, `dateAsc`, `toneDesc`, `toneAsc`, `hybridRel`) and fetch count, up to 250 per call; larger `maxRecords` values clamp to 250 by default
- Returns URL, title, `seendate` (when GDELT saw the article, not its publication time), domain, language, source country, and social image URL
- OR joins terms inside parentheses, in any case. A query that is only terms, or only source filters, joined by OR (`climate OR energy`) is sent as one group, `(climate OR energy)`, which `effectiveQuery` and the notice show; any other query with OR outside parentheses (`climate OR energy sourcelang:english`, `climate OR sourcelang:english`) fails `invalid_query` before any request, and a lowercase `or` first or last stays a word. On TV tools, a trailing bare `or` before an appended station selector fails locally
- DOC, Context and TV queries normalize paired typographic double quotes and apostrophes within or at the end of words before grouping OR. Text already inside straight double quotes stays literal. Check `effectiveQuery` for the query that ran.
- A blank `query`, or a `timespan` that is not a number with an optional unit after it (`24hours`, `7d`, `60`), is refused before any request (on all four DOC tools). A `timespan` over 3 months is sent as given and runs on 3 months, disclosed in `windowClamp`
- Empty `startDatetime` or `endDatetime` values count as omitted on all nine tools that accept them. Supply both bounds or neither.
- An explicit `startDatetime`/`endDatetime` window under 30 minutes is never sent to DOC (on all four DOC tools): a local GKG mirror answers it where one runs, and otherwise the call fails `invalid_date_range`
- Returns every fetched in-window article. At the provider ceiling, `continuationWindows` gives narrower date windows to re-query (de-duplicate by `url`), halving a window of 60 minutes or more. A shorter one has no halves DOC accepts: it gets one window per 15-minute slot a local GKG mirror holds where one can answer it, until a mirror answer is down to one slot, and none otherwise. The ceiling is not a cursor; an indivisible window can still contain more matches than one call returns
- Articles outside an explicit `startDatetime`/`endDatetime` window are dropped, and the notice counts them

---

### `gdelt_search_events` <sub>tool</sub>

Find reports about actions in a country, including translated reporting. For example, to find reports of fighting in Sudan or Ethiopia added on December 27, 2026, call `gdelt_search_events` with

```json
{"country":["Sudan","ET"],"eventType":"fight","startDate":"2026-12-27","endDate":"2026-12-27"}
```

- `country` takes one or more English names or FIPS codes for the action location, and the answer names each country it searched. Two letters read as FIPS, not ISO (`CH` is China, `CN` is Comoros). `place` matches part of the location name, and `actor` matches part of either actor's name, ignoring case.
- GDELT files most reports from Gaza under Israel. Use `"country":["Israel","Gaza Strip"]` with `"place":"gaza"` to read them all. Reports that name only "Congo" sit under `CF`, so `"Congo"` searches both Congos. The notice says so when a search leaves either group out.
- Use a [CAMEO](https://data.gdeltproject.org/documentation/CAMEO.Manual.1.1b3.pdf) root such as `fight` (`"19"`) for a specific action or a class such as `material conflict` (`4`) for a broader set. Keep leading zeros on roots `"01"` through `"09"`.
- Dates are inclusive UTC days **added to GDELT**. Both default to today. A start alone runs through today, an end alone selects that day. The tool scans up to seven days at once. `eventDate` can be earlier than `dateAdded`.
- `totalEvents`, `totalPlaces` and daily counts cover every match in the files read. `limit` (default 10, cap 100) and `offset` page the events by mentions and the places by count together. Follow `nextOffset` with the same filters, then start `remainingRange` at offset zero.
- Inspect `coverage` for the latest slot read and gaps in each feed. A day with no usable file has a null count. If the scan is partial, retry incomplete days separately. New files can change the ranking between pages.
- [GDELT](https://www.gdeltproject.org/) codes reports automatically. Several records can describe one incident. Mentions cover only the initial update. Coordinates are centroids, so check geographic precision and the source article before drawing conclusions.

---

### `gdelt_search_sentences` <sub>tool</sub>

- Searches the sentences of the last 72 hours of English-language coverage through GDELT's Context 2.0 API. Every query term must fall inside one sentence, and each match returns that sentence, the text around it, and the article's URL, title, domain, `seendate`, and language, with `isquote` flagging a quotation mark; one sentence per article
- Operators: phrases, OR groups (OR outside parentheses as in `gdelt_search_articles`), `-term` (excludes the exact word only), `near5:"trump putin"`, and `repeat2:"ukraine"`. `quotesOnly` keeps sentences holding a quotation mark. `sourcecountry:`, `theme:`, and tone filters draw a hint to use `gdelt_search_articles`, `sourcelang:` is refused, and `domain:` is not offered: GDELT answered it with no match, and an empty answer to a query naming it says so in the notice
- Orders by `sort`: `dateDesc` (default, newest first) or `dateAsc`. There is no relevance order
- `maxRecords` (default 25, cap 200, clamped with `limitClamp`) counts matching sentences before GDELT keeps one per article, so a page usually holds fewer matches. A page that is not every match hands back `continuationWindow`, the `startDatetime`/`endDatetime` to re-run for the next matches. GDELT reads window bounds only to the minute, so that window's edge sits on a whole minute and the matches seen in that minute can repeat: de-duplicate by `url`. The notice says when the page holds every match in its window (`complete`) and when no narrower window reaches further, so only a larger `maxRecords` can (`blocked`): a page whose matches all fall in one minute, common on a broad query, cannot be continued inside that minute, so at the 200 ceiling `continuationWindow` skips past it and the notice says so
- An explicit `endDatetime` goes upstream rounded up to the next whole minute, and matches GDELT returns outside the requested window are dropped and counted in the notice
- `timespan` is a whole number followed by `min`, `h`, `hours`, `d`, or `days`, from 31min to 72h (default 72h); a longer one runs as 72h and is disclosed in `windowClamp`, and `30min`, `w`, `m`, or `1.5d` are refused as `invalid_query`. An explicit window starting before the 72-hour reach runs from 5 minutes inside it (`windowClamp`), one ending before the reach or starting in the future is refused as `invalid_date_range`, and one under 60 minutes goes upstream widened, with matches outside the requested window dropped and counted in the notice
- Cannot answer from the local GKG mirror, which holds no sentences

---

### `gdelt_get_coverage_timeline` <sub>tool</sub>

- Four modes: `volume` (normalized % per timestep), `volume_raw` (matching-article counts with the monitored-article denominator `norm`), `volume_with_articles` (volume plus supplied top articles), and `tone` (average sentiment)
- Reference-bearing timesteps carry their first 3 links beside `referenceCount`, the number of references GDELT supplied, not all matching articles. `points: ["<date>"]` selects named timesteps with every supplied link; GDELT's reference list itself is capped at ten
- Pages whole timesteps with `offset` and `limit` (default 10, cap 400); `nextOffset` retrieves the next page. Each series' `pointCount` and `peak` cover the full series on every page; `pointCount` counts the points GDELT returned, not the window's timesteps
- Smoothing accepts 0–30 timesteps. Width N > 1 returns trailing moving averages: the first N−1 source steps cannot produce a value, and peaks can appear later. In `volume_raw`, smoothing changes `value` and preserves `norm`. A mirror tone average includes only observed bucket means within those N consecutive steps. A bucket without a toned match has no point
- All four modes accept explicit `startDatetime` and `endDatetime` windows older than three months. Relative `timespan` covers up to three months. `dateResolution` (`15min`, `hour`, `day`) comes from GDELT or, if absent, the intervals between points. The mirror reports its bucket width.
- `missingTimesteps` counts gaps between returned DOC points and the notice names each run. A gap is missing GDELT data, not zero coverage. The count covers the whole series on every page, omits leading steps lost to smoothing and is absent for mirror answers or no gaps.
- A DOC tone of 0 can mean no matching articles or neutral average tone. Compare unsmoothed `volume` over the same dates. Smoothed tones can include periods without coverage.
- A `points` date matching no timestep, or an `offset` past the last timestep, is rejected with the valid values

---

### `gdelt_get_tone_distribution` <sub>tool</sub>

- Histogram bins from approximately −30 to +30; each bin's `count` counts matching articles, while `referenceCount` counts supplied links. The default preview shows 3 links; `bins: [<bin>]` selects named bins with every supplied link. An unknown bin is rejected with the available bins
- Summary fields over the whole histogram: `peakNegativeBin`, `peakPositiveBin`, `neutralPct` (% of articles in the −2 to +2 range)
- The mirror rounds tones down for counts and references. For example, a score of −2.1 falls in bin −3.
- Pages whole bins with `offset` and `limit` (default 10, cap 400), returning `nextOffset` when more remain. This is a snapshot across matching articles, unlike the tone timeline
- Time range uses `timespan` (up to 3 months) or explicit `startDatetime`/`endDatetime`, and an explicit window may predate the last 3 months

---

### `gdelt_get_coverage_breakdown` <sub>tool</sub>

- Breaks down by `language` or `country` into a multi-series time series, ranking every series by summed value. `otherSeriesLabels` names the ranked series not on the page
- `series: ["<label>"]` returns only those series, complete, under `selectedSeries`; a label matching no series is rejected with the available labels, and a label several series share returns all of them
- Pages whole ranked series with `offset` and `limit` (default 10, cap 75), returning `nextOffset` when more remain. Copy exact labels from the response for `series` selections
- Each series carries `sum` (the ranking key, neither a share nor an article count), `pointCount` (points GDELT returned), and `peak` for the whole series on every page. `includePoints: false` (default `true`) leaves `data` out of every returned series for a lighter ranking; ranking and paging do not change
- Each series carries `operator`, a paste-ready `sourcecountry:<FIPS>` or `sourcelang:<name>` for `gdelt_search_articles` and `gdelt_get_coverage_timeline` queries. Country codes are FIPS, not ISO (`AU` is Austria). It is omitted when the series name maps to no GDELT code or to several (Serbia, Equatorial Guinea)
- Smoothing accepts 0–30 timesteps with the same moving-average disclosure as coverage timelines
- Time range uses `timespan` (up to 3 months) or explicit `startDatetime`/`endDatetime`, and an explicit window may predate the last 3 months. `dateResolution` is the one GDELT reports, inferred only when it reports none. Mirror answers report their actual bucket width
- `missingTimesteps` (present only above 0) counts the timesteps GDELT left out between the first and last it returned across every series, and the notice names each missing run. A left-out timestep is a gap in GDELT's data, not zero coverage. It is the same on every page and under `series` or `includePoints: false`, and never reported for a mirror answer
- Values are normalized shares of each source's media output, not article counts, so don't sum them across sources

---

### `gdelt_search_themes` <sub>tool</sub>

- Searches the identifiers in GDELT's [GKG theme lookup](https://data.gdeltproject.org/api/v2/guides/LOOKUP-GKGTHEMES.TXT) (59,315 themes); each match is the identifier, its listed count, and a paste-ready `operator` such as `theme:TAX_DISEASE_OUTBREAK`
- Search English words. The lookup folds accents before matching and ranking, so `Ébola` finds `TAX_DISEASE_EBOLA`.
- Case-insensitive, with no stemming or synonyms: words match parts of an identifier (`cyberattack` → `CYBER_ATTACK`, `plant disease` → `TAX_PLANTDISEASE`). If nothing matches, it retries once with a trailing `s` dropped (`protests` → `PROTEST`) and the notice says so
- Ranked by exact match, then listed count (a static prevalence figure, not a live article total), then identifier
- Pages with `offset` / `limit` (default 25, cap 100); larger limits clamp by default. `nextOffset` appears only when more matches remain, and an offset past a non-empty result fails `offset_out_of_range`
- Does not queue behind the DOC, Context, and TV rate limit
- If a DOC search comes back empty, the notice can suggest alternatives to unlisted `theme:` identifiers. GDELT can use an identifier before adding it to the lookup.

---

### `gdelt_search_tv` <sub>tool</sub>

- Structured `stations` (e.g. `["CNN", "FOXNEWS"]`) take station IDs, not display labels. Each entry is trimmed, blank entries are dropped, and the rest of the list is sent in full; an entry that is not letters and digits (`"FOX News"`, `"CNN,MSNBC"`, `"CNN*"`) fails with `invalid_query` before any request. TV queries can also use station, network, or market selectors; verify IDs and coverage dates through the station catalog
- `normalize` toggles relative airtime % (default) vs. raw matching 15-second clip counts; optional `dateres` aggregation (`hour`/`day`/`week`/`month`/`year`). TV operators: `station:`, `network:`, `market:`, `show:`, `context:`; OR outside parentheses as in `gdelt_search_articles`
- Each series carries `station` (the ID the `stations` input takes, `FOXNEWS`) and `stationName` (GDELT's label, `FOX News`). If an ID can't be resolved, the series keeps `stationName` without `station` and the notice says so
- Pages points in date-then-station-name order (default 500, cap 20,000); pass `nextOffset` with the same inputs for the next page. Each series carries `pointCount` and `peak` for the whole series on every page; the text surface's per-station sum and page peak cover only the returned page
- Each point counts one whole UTC period (clock hour, day, Sunday–Saturday week, month, or year) and is dated by that period's label: the hour's start, or 12:00:00Z of the first day for longer periods. An explicit `startDatetime`/`endDatetime` that falls inside a period is widened outward to it, and the notice names the UTC window the values cover. An `endDatetime` exactly on the clock hour counts as the second before it, so it adds no period starting there (`20240924000000`–`20241004000000` ends with Oct 3). Without `dateres`, a window of exactly 3×365 days or 7 days and a second ending on the hour is sent with the `dateres` its span implies (`month`, `day`), so the trimmed second does not change the points' resolution. Windows shorter than 30 minutes use the clock hours they touch. An exactly 30-minute window ending on the hour goes as supplied and includes the following hour
- `combined: true` pools stations into a `Combined` timeline. Normalized values use pooled matching clips divided by pooled monitored clips, not an average of station percentages; no station ID is assigned to the combined series
- Smoothing accepts 0–30 timesteps and discloses leading-window loss and possible lag. Recognized upstream date resolution takes precedence over requested or inferred resolution
- A relative `timespan` counts back from now, past the end of most stations' monitoring; for archived periods pass `startDatetime`/`endDatetime` inside a station's range from `gdelt_list_tv_stations`. An empty result for `stations` names each selected station whose monitoring range the window misses, with that range. Positive whole-number TV spans also resolve with a leading plus or a space before the unit (`+7d`, `7 days`)

---

### `gdelt_get_tv_clips` <sub>tool</sub>

- Up to 3,000 clips fetched per call, sorted by relevance, date descending, or date ascending; larger `maxRecords` values clamp to 3,000 by default
- Each clip: show name, `station` and `stationName` (resolved as in `gdelt_search_tv`, so a series' `station` passes straight into `stations`), air timestamp, 15-second transcript excerpt, direct Archive.org link, and optional thumbnail
- GDELT answers whole clock hours for a window up to 7 days, whole UTC days under 3×365 days, and whole UTC months beyond, so any window width works; clips outside an explicit `startDatetime`/`endDatetime` window are dropped and counted in the notice, though edge clips still spend `maxRecords` (a `timespan` call drops nothing)
- Returns every fetched in-window clip. At the provider ceiling, `continuationWindows` gives narrower windows to re-query (de-duplicate by `archiveUrl`); whole-hour retrieval can still prevent reaching every match in a dense hour
- An empty result for `stations` names each selected station whose monitoring range the window misses

---

### `gdelt_get_tv_breakdown` <sub>tool</sub>

- Station rankings report percentages of station airtime by default, or matching 15-second clip counts with `normalize: false`; resolvable rows include a station ID
- Show rankings always report percentages of matching clips, including when `normalize: false`. Labels are preserved exactly, but GDELT sometimes abbreviates them with ellipses, so they are not all reusable `show:` selectors
- Rows sort by descending value, then label, with `offset` / `limit` paging (default 25, cap 10,000), `totalRows`, and `nextOffset`
- Values count whole UTC periods at the resolution GDELT picks from the window length (hours up to 7 days, days under 3×365 days, months beyond); the notice names the UTC window the values cover when an explicit edge falls inside a period. An `endDatetime` exactly on the clock hour counts as the second before it, so it adds no period starting there, and the length GDELT reads is the window minus that second: exactly 3×365 days ranks over days, and 7 days and a second over hours. Windows shorter than 30 minutes use the clock hours they touch. An exactly 30-minute window ending on the hour goes as supplied
- An empty result for `stations` names each selected station whose monitoring range the window misses

---

### `gdelt_get_tv_context` <sub>tool</sub>

- Returns the most frequent non-stopword terms co-occurring with the query
- Terms and scores come from GDELT's sample of the 200 most relevant matching clips, not all coverage; every non-empty response says so in `notice`. Compare windows or stations with a separate, narrower call for each
- Relative frequency scores 0–100, where the query term itself scores 100
- Terms sort by score, then label, and page with `offset` / `limit` (default 25, cap 25,000). The notice names the UTC window the terms cover when an explicit edge falls inside a period, and an `endDatetime` exactly on the clock hour counts as the second before it, with the same short-window and exact-30-minute rules as `gdelt_get_tv_breakdown`. `totalTerms` counts the returned vocabulary across all pages, not matching clips; `nextOffset` and `truncated` disclose remaining terms
- An empty result for `stations` names each selected station whose monitoring range the window misses

---

### `gdelt_list_tv_stations` <sub>tool</sub>

- Returns every station with market, network, monitoring start date, and end date — or only those matching the optional `stations`, `network`, and `market` filters
- Filters match whole values case-insensitively and combine with AND (`network: "FOX"` does not match `FOXNEWS`); `activeCount` and `totalCount` count the returned stations
- A filter or station ID that matches nothing is named in the notice; `isActive` is true when the end date is within the last 24 hours
- Use to verify a station was active during a target period, or to find valid station IDs for the `stations` parameter on other TV tools

## Features

Built on [`@cyanheads/mcp-ts-core`](https://github.com/cyanheads/mcp-ts-core): stdio and Streamable HTTP transports, pluggable auth (`none` / `jwt` / `oauth`), swappable storage (`in-memory`, `filesystem`, `Supabase`, `Cloudflare KV/R2/D1`), structured logging with optional OpenTelemetry tracing.

GDELT-specific:

- Shared request pacer across the DOC, Context, and TV tools: one request in flight at 1 req/5s across all three, with a backoff per API (5s, doubling to 60s) after that API's own rate-limit responses, which does not hold the other two
- In-process response cache for DOC, Context, and TV requests, bounded to 128 MiB. An identical request is answered from memory for 15 minutes (24 hours once its explicit window ended more than a day earlier), without a pacer slot, and concurrent identical calls share one fetch. When GDELT rate-limits the refetch, is unavailable (5xx, timeouts), or answers it empty, the stored answer stands in for up to 24 hours after its fetch (a `timespan` answer only while younger than the timespan), and the response says so in `staleResponse`; an invalid query, an unparseable body, or a cancelled call never falls back. A call holding such an answer waits on GDELT at most 45 s, and not at all while its own API (DOC, TV, or Context) is cooling down after a rate limit
- Optional [local GKG mirror](#local-gkg-mirror) for covered filter-only queries, explicit windows under 30 minutes, and fallback when DOC refuses or returns nothing
- Structured `stations` arrays instead of raw TV query syntax
- GKG theme lookup held in memory after first download

Agent-friendly output:

- Query tools echo `effectiveQuery` for follow-ups. `windowClamp` identifies a shorter window when a requested timespan exceeds the supported range.
- Typed series `label` fields (`"Volume Intensity"`, `"Average Tone"`, language/country names) instead of positional arrays
- Station metadata with an `isActive` boolean and ISO 8601 dates
- DOC can return an empty answer under load. A mirror zero applies only to the records and fields the mirror searched.
- Provenance fields: `staleResponse` (`fetchedAt`, `ageSeconds`, `reason`) on every DOC, Context, and TV tool when a stored answer was served; `source`, `attempts`, and `coverage` on the four DOC tools while a mirror is configured

## Getting started

### Public Hosted Instance

A public instance is available at `https://gdelt.caseyjhand.com/mcp` — no installation required. Point any MCP client at it via Streamable HTTP:

```json
{
  "mcpServers": {
    "gdelt-mcp-server": {
      "type": "streamable-http",
      "url": "https://gdelt.caseyjhand.com/mcp"
    }
  }
}
```

### Self-Hosted / Local

Add the following to your MCP client configuration file.

```json
{
  "mcpServers": {
    "gdelt-mcp-server": {
      "type": "stdio",
      "command": "bunx",
      "args": ["@cyanheads/gdelt-mcp-server@latest"],
      "env": {
        "MCP_TRANSPORT_TYPE": "stdio",
        "MCP_LOG_LEVEL": "info"
      }
    }
  }
}
```

Or with npx (no Bun required):

```json
{
  "mcpServers": {
    "gdelt-mcp-server": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@cyanheads/gdelt-mcp-server@latest"],
      "env": {
        "MCP_TRANSPORT_TYPE": "stdio",
        "MCP_LOG_LEVEL": "info"
      }
    }
  }
}
```

Or with Docker:

```json
{
  "mcpServers": {
    "gdelt-mcp-server": {
      "type": "stdio",
      "command": "docker",
      "args": [
        "run", "-i", "--rm",
        "-e", "MCP_TRANSPORT_TYPE=stdio",
        "ghcr.io/cyanheads/gdelt-mcp-server:latest"
      ]
    }
  }
}
```

For Streamable HTTP, set the transport and start the server:

```sh
MCP_TRANSPORT_TYPE=http MCP_HTTP_PORT=3010 bun run start:http
# Server listens at http://localhost:3010/mcp
```

### Prerequisites

- [Bun v1.5.0](https://bun.sh/) or higher (or Node.js v24+).
- No API key required — GDELT is a free public API.

### Installation

1. **Clone the repository:**

```sh
git clone https://github.com/cyanheads/gdelt-mcp-server.git
```

2. **Navigate into the directory:**

```sh
cd gdelt-mcp-server
```

3. **Install dependencies:**

```sh
bun install
```

4. **Configure environment:**

```sh
cp .env.example .env
# edit .env if you need to override defaults
```

## Configuration

All configuration is validated at startup via Zod schemas in `src/config/server-config.ts`. Key environment variables:

| Variable | Description | Default |
|:---------|:------------|:--------|
| `GDELT_BASE_URL` | Override the GDELT API base URL for the DOC, Context, and TV APIs. | `https://api.gdeltproject.org/api/v2` |
| `GDELT_REQUEST_DELAY_MS` | Minimum gap in milliseconds between DOC, Context and TV requests. | `5300` |
| `GDELT_REQUEST_TIMEOUT_MS` | Timeout per attempt in milliseconds. DOC, Context and TV retries share twice this budget. Event downloads use at most five seconds per attempt. | `60000` |
| `GDELT_CLAMP_LIMITS` | Clamp oversized positive integer counts to each tool's served cap, with `limitClamp`, a log, and a counter. Set `false` to reject above-cap counts instead. | `true` |
| `GDELT_MIRROR_PATH` | SQLite database file of the [local GKG mirror](#local-gkg-mirror). Unset leaves the mirror off. | none |
| `GDELT_MIRROR_WINDOW_DAYS` | Days of 15-minute GKG slots the mirror keeps, 1–90. | `7` |
| `MCP_TRANSPORT_TYPE` | Transport: `stdio` or `http`. | `stdio` |
| `MCP_HTTP_PORT` | Port for the HTTP server. | `3010` |
| `MCP_HTTP_ENDPOINT_PATH` | HTTP endpoint path where the MCP server is mounted. | `/mcp` |
| `MCP_PUBLIC_URL` | Public origin override for TLS-terminating reverse-proxy deployments. | none |
| `MCP_AUTH_MODE` | Auth mode: `none`, `jwt`, or `oauth`. | `none` |
| `MCP_SESSION_MODE` | HTTP session mode: `auto`, `stateful`, or `stateless`. | `stateless` |
| `MCP_LOG_LEVEL` | Log level (`debug`, `info`, `warning`, `error`, etc.). | `info` |
| `MCP_GC_PRESSURE_INTERVAL_MS` | Opt-in Bun-only forced-GC loop interval in ms. | `0` (disabled) |
| `LOGS_DIR` | Directory for log files (Node.js only). | `<app-root>/logs` |
| `STORAGE_PROVIDER_TYPE` | Storage backend: `in-memory`, `filesystem`, `supabase`, `cloudflare-kv/r2/d1`. | `in-memory` |
| `OTEL_ENABLED` | Enable [OpenTelemetry instrumentation](https://github.com/cyanheads/mcp-ts-core/tree/main/docs/telemetry). | `false` |
| `MCP_USAGE_REPORTING` | Opt in to a daily summary of tool-call counts, failure types, and latency. See [Usage reports](#usage-reports). | unset (off) |

See [`.env.example`](./.env.example) for the full list of optional overrides.

### Usage reports

Usage reports are **off by default**. Set `MCP_USAGE_REPORTING=true` to opt in. Setting `DO_NOT_TRACK` to any value other than `0`, `false`, `no`, or `off` keeps reports off.

When enabled, the server sends tool-call counts, failure types, latency, server and runtime versions, OS, and CPU architecture to `https://telemetry.cyanheads.com/v1/reports` once a day and at shutdown. Reports use a keyed hash of a random installation ID and never include argument values, results, error messages, environment values, or hostnames. Set `MCP_USAGE_REPORTING_ENDPOINT` to use your own receiver. [Full report format](https://github.com/cyanheads/mcp-ts-core/blob/main/framework-skills/api-telemetry/SKILL.md#usage-reports)

## Running the server

### Local development

- **Build and run:**

  ```sh
  # One-time build
  bun run rebuild

  # Run the built server
  bun run start:stdio
  # or
  bun run start:http
  ```

- **Run checks and tests:**

  ```sh
  bun run devcheck   # Lint, format, typecheck, security audit
  bun run test       # Vitest test suite
  bun run lint:mcp   # Validate MCP definitions against spec
  ```

### Docker

```sh
docker build -t gdelt-mcp-server .
docker run --rm -p 3010:3010 gdelt-mcp-server
```

The Dockerfile defaults to HTTP transport, stateless session mode, and logs to `/var/log/gdelt-mcp-server`. OpenTelemetry peer dependencies are installed by default — build with `--build-arg OTEL_ENABLED=false` to omit them.

### Local GKG mirror

The DOC API sometimes refuses requests for long stretches, or answers empty while overloaded. The optional mirror keeps a local SQLite copy of GDELT's Global Knowledge Graph (GKG), the English and translingual feeds GDELT publishes every 15 minutes on `data.gdeltproject.org`, so the four DOC tools (`gdelt_search_articles`, `gdelt_get_coverage_timeline`, `gdelt_get_tone_distribution`, `gdelt_get_coverage_breakdown`) can still answer. It is off unless `GDELT_MIRROR_PATH` is set. Event search, TV tools, sentence search and theme search run independently of the mirror.

**Which source answers?**

| Request | Routing |
|---|---|
| Explicit window under 30 minutes | DOC never receives it. The mirror answers if possible, even with zero matches. Otherwise the call fails with `invalid_date_range`. The first attempt records `window_too_short` when a mirror is configured. |
| Covered window and only `theme:`, `domain:`, `domainis:`, `sourcelang:`, `tone` or `toneabs` filters | The mirror answers directly, bypassing DOC and its cache. For article search, choose a date or tone sort. The default `relevance` and `hybridRel` require DOC's ranking. If the mirror fails, the server tries DOC. |
| Other requests, including keywords, `sourcecountry:` and the default three-month window | DOC goes first. A stored DOC answer wins over fallback. If DOC is rate-limited or unavailable, the mirror can answer instead. It replaces an empty DOC result only when it finds a match. |

Both feeds must cover the requested window for a direct filter search. A `timespan` may extend up to 45 minutes past the newest shared slot if it still includes at least one complete slot. Explicit dates take precedence and get no such extension.

Read `source` and the `notice` before comparing results. A direct mirror hit returns `source: "gkg_mirror"` without a DOC attempt. When both sources were considered, `attempts` lists their outcomes in order. If neither can answer a refused request, the error preserves DOC's reason and includes the mirror's outcome. Cancellation stops the call. A DOC query error does not trigger fallback.

For partial mirror answers, `coverage` gives the actual bounds and counts missing 15-minute slots. A slot missing either feed contributes no articles or denominator. A bucket with no complete slots is absent from the series, and smoothing uses only observed values within the elapsed interval. The notice also gives the searched and requested bounds and the number of missing slots, except when the only shortfall is a relative end lag of at most 45 minutes.

**How its answers differ from DOC's.**

- Keywords match titles and entity names (persons, organizations, locations), not article text. Translated articles keep their source-language titles.
- `domain:` matches the end of the article hostname, and `domainis:` matches the whole hostname. The mirror drops a leading `www.` from hosts and filters, and the port from hosts. It uses the GKG source common name for country lookup.
- `theme:` matches the exact theme ID. GKG themes are tagged on translated articles too, so a `theme:` element in place of a keyword reaches non-English coverage the keyword misses; the notice says so when the query requires a keyword. `sourcecountry:` and country breakdowns use GDELT's 2015 domain-to-country file, which covered 83–92% of sampled rows; matching articles from outlets it doesn't list are left out of country series and counted in the notice.
- Counts, shares, and the `volume_raw` denominator are over mirrored articles, so they can differ from DOC's figures. Shares, tone means, and smoothed values the mirror computes carry four decimals, as DOC's normalized values do.
- For filter-only queries the mirror picks the newest article references for `volume_with_articles` and tone bins.
- `nearN:`, `repeatN:`, the image operators (`imagetag:` and the rest), unknown `name:` operators, and comparisons other than `tone`/`toneabs` are not compiled; a `sourcelang:` or `sourcecountry:` value it can't resolve is refused too. It also refuses an unquoted keyword that is one character or contains a hyphen, an OR group that nests or contains an exclusion, an excluded OR group, and a query of more than 100 elements or 1,000 characters. The mirror declines a query that uses any of these, and the error or the `attempts` detail names which.

**Enable it.**

1. Set `GDELT_MIRROR_PATH` to a database file, and optionally `GDELT_MIRROR_WINDOW_DAYS`.
2. Build it once with `bun run mirror:init` from a checkout. It downloads every 15-minute slot of both feeds in the window, 2 s apart, resumes where it stopped if interrupted, and never runs on server startup.
3. Start the server. Bun uses its built-in SQLite; on Node, install `better-sqlite3` too, or startup fails when `GDELT_MIRROR_PATH` is set.

With Docker, point the path at a file on a mounted volume (the image creates `/var/lib/gdelt-mirror`, owned by the `bun` user) and run the scripts in the container:

```sh
docker run -d --name gdelt -p 3010:3010 \
  -v gdelt-mirror:/var/lib/gdelt-mirror \
  -e GDELT_MIRROR_PATH=/var/lib/gdelt-mirror/gkg.db \
  gdelt-mcp-server
docker exec gdelt bun run mirror:init
```

**Upgrading a mirror.** Stop processes writing to the store with an older version first. The first open upgrades existing article hosts and builds the theme index in place. It preserves the slot ledger and country assignments, so no new download is required. The server starts at once and works as if no mirror were configured until the upgrade finishes, which can take minutes on a store of several gigabytes. A second server on the same store waits for that upgrade in the same way. An interrupted upgrade rolls back and begins again on the next start. An older version still opens an upgraded store but writes article hosts the old way, so after a rollback `domain:` filters can miss those articles until they leave the window.

`bun run mirror:verify` (or `docker exec gdelt bun run mirror:verify`) reports the SQLite integrity check, sync status, row count, and each feed's covered slots and gaps. It opens the store for writing and applies pending upgrades.

**Disk and bandwidth.** A stored article takes about 1.8 KB, plus about 3 MB for the domain-to-country table. A 7-day window (the default) runs about 3 GB in a typical week and up to about 5.6 GB at weekday peak volume; a busy 15-minute slot holds up to about 4,760 rows across both feeds. The first `mirror:init` for 7 days fetches about 1,344 files, up to about 12.5 GB, and takes 50–60 minutes, most of it the pause between files. Steady-state refresh downloads 0.56–1.71 GB a day. Size scales with `GDELT_MIRROR_WINDOW_DAYS`.

**Refresh.** On HTTP transport the server refreshes the mirror every 15 minutes once a first init has completed. On stdio, run `bun run mirror:refresh` from cron every 15 minutes. One process syncs a store at a time: a run that starts while another holds it stops before fetching anything, so the server skips that tick and `mirror:init` or `mirror:refresh` exits 1 with `Mirror sync is already in progress`; rerun the script once the other run finishes. A run that was killed holds the store for up to two minutes more.

## Project structure

| Directory | Purpose |
|:----------|:--------|
| `src/index.ts` | `createApp()` entry point — registers tools and inits services. |
| `src/config` | Server-specific environment variable parsing and validation with Zod. |
| `src/mcp-server/tools` | Twelve tool definitions (`*.tool.ts`) for DOC, Context, TV, event reports and the GKG theme lookup. |
| `src/services/events` | Quarter-hour event exports, CAMEO labels, location and actor filters, aggregate counts and paging. |
| `src/services/gdelt` | `GdeltDocService`, `GdeltContextService`, and `GdeltTvService` wrapping the DOC, Context, and TV APIs, a rate-limit cooldown per API in front of the request slot all three share, the response cache that serves repeated and stale answers, the router that selects DOC or the mirror, and `GdeltThemeService` for the GKG theme lookup. |
| `src/services/gkg-mirror` | The optional local GKG mirror: feed download and parsing, the SQLite store and its worker thread, the DOC query compiler, and the queries that emulate the four DOC modes. |
| `scripts` | Repository tooling, including the `mirror:init`, `mirror:refresh`, and `mirror:verify` scripts. |
| `tests/` | Unit and integration tests mirroring `src/`. |

## Development guide

See [`CLAUDE.md`](./CLAUDE.md) for development guidelines and architectural rules. The short version:

- Handlers throw, framework catches — no `try/catch` in tool logic
- Use `ctx.log` for request-scoped logging, `ctx.state` for tenant-scoped storage
- Register new tools via the barrels in `src/mcp-server/tools/definitions/index.ts`
- Wrap GDELT API calls: validate raw JSON → normalize to domain type → return output schema; never fabricate missing fields

## Contributing

Issues are welcome. Run checks and tests before submitting:

```sh
bun run devcheck
bun run test
```

## License

Apache-2.0 — see [LICENSE](./LICENSE) for details.
