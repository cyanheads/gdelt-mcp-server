# gdelt-mcp-server - Directory Structure

Generated on: 2026-12-29 18:13:31

```text
gdelt-mcp-server/
├── .claude-plugin/
│   └── plugin.json
├── .codex-plugin/
│   ├── mcp.json
│   └── plugin.json
├── .github/
│   ├── ISSUE_TEMPLATE/
│   │   ├── bug_report.yml
│   │   ├── config.yml
│   │   └── feature_request.yml
│   ├── workflows/
│   │   └── codeql.yml
│   ├── CODE_OF_CONDUCT.md
│   ├── CONTRIBUTING.md
│   ├── FUNDING.yml
│   └── SECURITY.md
├── .vscode/
│   ├── extensions.json
│   └── settings.json
├── changelog/
│   ├── 0.1.x/
│   ├── 0.10.x/
│   ├── 0.11.x/
│   ├── 0.2.x/
│   ├── 0.3.x/
│   ├── 0.4.x/
│   ├── 0.5.x/
│   ├── 0.6.x/
│   ├── 0.7.x/
│   ├── 0.8.x/
│   ├── 0.9.x/
│   └── template.md
├── docs/
│   ├── design.md
│   └── idea.md
├── framework-skills/
│   ├── add-app-tool/
│   │   └── SKILL.md
│   ├── add-prompt/
│   │   └── SKILL.md
│   ├── add-resource/
│   │   └── SKILL.md
│   ├── add-service/
│   │   └── SKILL.md
│   ├── add-skill/
│   │   └── SKILL.md
│   ├── add-test/
│   │   └── SKILL.md
│   ├── add-tool/
│   │   └── SKILL.md
│   ├── api-auth/
│   │   └── SKILL.md
│   ├── api-canvas/
│   │   └── SKILL.md
│   ├── api-config/
│   │   └── SKILL.md
│   ├── api-context/
│   │   └── SKILL.md
│   ├── api-errors/
│   │   └── SKILL.md
│   ├── api-linter/
│   │   └── SKILL.md
│   ├── api-mirror/
│   │   └── SKILL.md
│   ├── api-services/
│   │   ├── references/
│   │   │   ├── graph.md
│   │   │   ├── llm.md
│   │   │   └── speech.md
│   │   └── SKILL.md
│   ├── api-telemetry/
│   │   └── SKILL.md
│   ├── api-testing/
│   │   └── SKILL.md
│   ├── api-utils/
│   │   ├── references/
│   │   │   ├── formatting.md
│   │   │   ├── parsing.md
│   │   │   └── security.md
│   │   └── SKILL.md
│   ├── api-workers/
│   │   └── SKILL.md
│   ├── code-simplifier/
│   │   └── SKILL.md
│   ├── design-mcp-server/
│   │   └── SKILL.md
│   ├── field-test/
│   │   └── SKILL.md
│   ├── git-wrapup/
│   │   └── SKILL.md
│   ├── maintenance/
│   │   └── SKILL.md
│   ├── orchestrations/
│   │   ├── workflows/
│   │   │   ├── field-test-fix.md
│   │   │   ├── fix-wrapup-release.md
│   │   │   ├── greenfield-build.md
│   │   │   └── maintenance-release.md
│   │   └── SKILL.md
│   ├── polish-docs-meta/
│   │   ├── references/
│   │   │   ├── agent-protocol.md
│   │   │   ├── package-meta.md
│   │   │   ├── readme.md
│   │   │   └── server-json.md
│   │   └── SKILL.md
│   ├── release-and-publish/
│   │   └── SKILL.md
│   ├── release-pr-review/
│   │   └── SKILL.md
│   ├── report-issue-framework/
│   │   └── SKILL.md
│   ├── report-issue-local/
│   │   └── SKILL.md
│   ├── security-pass/
│   │   └── SKILL.md
│   ├── setup/
│   │   └── SKILL.md
│   ├── techniques/
│   │   ├── references/
│   │   │   └── outline-on-overflow.md
│   │   └── SKILL.md
│   ├── tool-defs-analysis/
│   │   └── SKILL.md
│   └── README.md
├── scripts/
│   ├── _mirror-context.ts
│   ├── build-changelog.ts
│   ├── build.ts
│   ├── check-dependency-specifiers.ts
│   ├── check-docs-sync.ts
│   ├── check-framework-antipatterns.ts
│   ├── check-skill-versions.ts
│   ├── check-skills-sync.ts
│   ├── clean-mcpb.ts
│   ├── clean.ts
│   ├── devcheck.ts
│   ├── gkg-mirror-init.ts
│   ├── gkg-mirror-refresh.ts
│   ├── gkg-mirror-verify.ts
│   ├── install-otel.ts
│   ├── lint-mcp.ts
│   ├── lint-packaging.ts
│   ├── list-skills.ts
│   ├── release-github.ts
│   └── tree.ts
├── skills/
│   └── gdelt-guide/
│       └── SKILL.md
├── src/
│   ├── config/
│   │   └── server-config.ts
│   ├── mcp-server/
│   │   ├── prompts/
│   │   │   └── definitions/
│   │   ├── resources/
│   │   │   └── definitions/
│   │   └── tools/
│   │       ├── definitions/
│   │       │   ├── get-coverage-breakdown.tool.ts
│   │       │   ├── get-coverage-timeline.tool.ts
│   │       │   ├── get-tone-distribution.tool.ts
│   │       │   ├── get-tv-breakdown.tool.ts
│   │       │   ├── get-tv-clips.tool.ts
│   │       │   ├── get-tv-context.tool.ts
│   │       │   ├── index.ts
│   │       │   ├── list-tv-stations.tool.ts
│   │       │   ├── search-articles.tool.ts
│   │       │   ├── search-events.tool.ts
│   │       │   ├── search-sentences.tool.ts
│   │       │   ├── search-themes.tool.ts
│   │       │   └── search-tv.tool.ts
│   │       ├── context-window.ts
│   │       ├── date-range.ts
│   │       ├── doc-notice.ts
│   │       ├── limit-clamp.ts
│   │       ├── markdown-escape.ts
│   │       ├── missing-timesteps.ts
│   │       ├── peak-of.ts
│   │       ├── query-input.ts
│   │       ├── source-provenance.ts
│   │       ├── stale-response.ts
│   │       ├── station-ids.ts
│   │       ├── sum-values.ts
│   │       ├── tv-covered-window.ts
│   │       └── window-clamp.ts
│   ├── services/
│   │   ├── events/
│   │   │   ├── action-countries.ts
│   │   │   ├── cameo.ts
│   │   │   ├── event-rows.ts
│   │   │   └── event-service.ts
│   │   ├── gdelt/
│   │   │   ├── date-resolution.ts
│   │   │   ├── doc-source-router.ts
│   │   │   ├── gdelt-context-service.ts
│   │   │   ├── gdelt-doc-service.ts
│   │   │   ├── gdelt-fetch.ts
│   │   │   ├── gdelt-pacer.ts
│   │   │   ├── gdelt-response-cache.ts
│   │   │   ├── gdelt-theme-service.ts
│   │   │   ├── gdelt-tv-service.ts
│   │   │   ├── query-grammar.ts
│   │   │   └── types.ts
│   │   └── gkg-mirror/
│   │       ├── countries.ts
│   │       ├── doc-query-compiler.ts
│   │       ├── gkg-feed.ts
│   │       ├── gkg-mirror-client.ts
│   │       ├── gkg-mirror-queries.ts
│   │       ├── gkg-mirror-schema.ts
│   │       ├── gkg-mirror-store.ts
│   │       ├── gkg-mirror-worker-entry.ts
│   │       ├── gkg-mirror-worker.ts
│   │       ├── languages.ts
│   │       └── types.ts
│   └── index.ts
├── tests/
│   ├── fixtures/
│   │   ├── context/
│   │   │   ├── bird-flu-24h.json
│   │   │   ├── trump-window-page1.json
│   │   │   └── trump-window-page2.json
│   │   ├── doc/
│   │   │   ├── quokka-timelinetone-20260901-20260908.json
│   │   │   └── quokka-timelinevol-20260901-20260908.json
│   │   ├── gkg/
│   │   │   ├── domains-by-country.txt
│   │   │   ├── english-rows.tsv
│   │   │   ├── lastupdate-translation.txt
│   │   │   ├── lastupdate.txt
│   │   │   ├── translation-dup-id-rows.tsv
│   │   │   └── translation-multiline-record.tsv
│   │   ├── tv/
│   │   │   ├── helene-3st-stationchart-raw-20240926000000-20240927235959.json
│   │   │   ├── helene-3st-stationchart-raw-20240926000000-20240928000000.json
│   │   │   ├── helene-cnn-timelinevol-perc-day-20240924000000-20241003235959.json
│   │   │   ├── helene-cnn-timelinevol-perc-day-20240924000000-20241004000000.json
│   │   │   ├── helene-cnn-timelinevol-raw-20240920235959-20240928000000.json
│   │   │   ├── helene-cnn-timelinevol-raw-20240927233000-20240928000000.json
│   │   │   ├── helene-cnn-timelinevol-raw-day-20240920235959-20240927235959.json
│   │   │   ├── helene-cnn-wordcloud-20240927220000-20240927235959.json
│   │   │   ├── helene-cnn-wordcloud-20240927220000-20240928000000.json
│   │   │   ├── impeachment-cnn-timelinevol-raw-20161201000000-20191201000000.json
│   │   │   └── impeachment-cnn-timelinevol-raw-month-20161201000000-20191130235959.json
│   │   ├── event-rows.tsv
│   │   ├── gkg-themes-excerpt.txt
│   │   └── tv-station-catalog.json
│   ├── helpers/
│   │   ├── doc-source-fakes.ts
│   │   ├── gkg-feed-fixtures.ts
│   │   ├── gkg-mirror-fixture.ts
│   │   ├── gkg-mirror-test-worker.ts
│   │   ├── linear-cost.ts
│   │   └── tv-answer-replay.ts
│   ├── prompts/
│   ├── resources/
│   ├── scripts/
│   │   ├── bundle-agent-docs.test.ts
│   │   └── mirror-context.test.ts
│   ├── services/
│   │   ├── countries.test.ts
│   │   ├── date-resolution.test.ts
│   │   ├── doc-query-compiler.test.ts
│   │   ├── doc-source-router-startup.test.ts
│   │   ├── doc-source-router.test.ts
│   │   ├── event-rows.test.ts
│   │   ├── gdelt-context-service.test.ts
│   │   ├── gdelt-doc-service.test.ts
│   │   ├── gdelt-fetch-cache.test.ts
│   │   ├── gdelt-fetch-retry.test.ts
│   │   ├── gdelt-fetch.test.ts
│   │   ├── gdelt-pacer.test.ts
│   │   ├── gdelt-theme-service.test.ts
│   │   ├── gdelt-tv-service.test.ts
│   │   ├── gkg-feed.test.ts
│   │   ├── gkg-mirror-client.test.ts
│   │   ├── gkg-mirror-deadlines.test.ts
│   │   ├── gkg-mirror-queries.test.ts
│   │   ├── gkg-mirror-startup.test.ts
│   │   ├── gkg-mirror-store.test.ts
│   │   ├── gkg-mirror-worker.test.ts
│   │   ├── languages.test.ts
│   │   ├── query-grammar.test.ts
│   │   └── request-contract.test.ts
│   └── tools/
│       ├── blank-dates.test.ts
│       ├── context-window.test.ts
│       ├── count-limits.test.ts
│       ├── date-range.test.ts
│       ├── doc-notices.test.ts
│       ├── error-propagation.test.ts
│       ├── get-coverage-breakdown.tool.test.ts
│       ├── get-coverage-timeline.tool.test.ts
│       ├── get-tone-distribution.tool.test.ts
│       ├── get-tv-breakdown.tool.test.ts
│       ├── get-tv-clips.tool.test.ts
│       ├── get-tv-context.tool.test.ts
│       ├── input-validation.test.ts
│       ├── list-tv-stations.tool.test.ts
│       ├── markdown-escape.test.ts
│       ├── markdown-render.ts
│       ├── mirror-results.test.ts
│       ├── missing-timesteps.test.ts
│       ├── or-grouping.test.ts
│       ├── peak-of.test.ts
│       ├── query-input.test.ts
│       ├── search-articles.tool.test.ts
│       ├── search-events.tool.test.ts
│       ├── search-sentences.tool.test.ts
│       ├── search-themes.tool.test.ts
│       ├── search-tv.tool.test.ts
│       ├── security.test.ts
│       ├── station-ids.test.ts
│       ├── station-range-fixtures.ts
│       ├── sum-values.test.ts
│       ├── theme-operator-hints.test.ts
│       ├── timespan-contract.test.ts
│       ├── tool-surface.test.ts
│       ├── tv-analytics-regressions.test.ts
│       ├── tv-covered-window.test.ts
│       ├── tv-input-regressions.test.ts
│       └── window-clamp.test.ts
├── .dockerignore
├── .env.example
├── .gitattributes
├── .gitignore
├── .mcpbignore
├── AGENTS.md
├── biome.json
├── bun.lock
├── bunfig.toml
├── CHANGELOG.md
├── CITATION.cff
├── CLAUDE.md
├── devcheck.config.json
├── Dockerfile
├── LICENSE
├── manifest.json
├── mcp.json
├── package.json
├── plugin.json
├── README.md
├── server.json
├── tsconfig.build.json
├── tsconfig.json
├── tsconfig.scripts.json
└── vitest.config.ts
```

_Note: This tree excludes files and directories matched by .gitignore and default patterns._
