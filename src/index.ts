#!/usr/bin/env node
/**
 * @fileoverview gdelt-mcp-server MCP server entry point.
 * @module index
 */

import { createApp } from '@cyanheads/mcp-ts-core';
import { getServerConfig } from './config/server-config.js';
import { disposeEventService, initEventService } from './services/events/event-service.js';
import { disposeDocSourceRouter, initDocSourceRouter } from './services/gdelt/doc-source-router.js';
import { initGdeltContextService } from './services/gdelt/gdelt-context-service.js';
import { initGdeltDocService } from './services/gdelt/gdelt-doc-service.js';
import { disposeGdeltPacer, initGdeltPacer } from './services/gdelt/gdelt-pacer.js';
import {
  disposeGdeltResponseCache,
  initGdeltResponseCache,
} from './services/gdelt/gdelt-response-cache.js';
import { initGdeltThemeService } from './services/gdelt/gdelt-theme-service.js';
import { initGdeltTvService } from './services/gdelt/gdelt-tv-service.js';

// Definitions depend on validated server configuration; setup runs after framework .env loading.
const tools: NonNullable<NonNullable<Parameters<typeof createApp>[0]>['tools']> = [];

/** Set by setup() when the GKG mirror is configured. */
let disposeGkgMirror: (() => Promise<void>) | undefined;

await createApp({
  name: 'gdelt-mcp-server',
  title: 'gdelt-mcp-server',
  tools,
  resources: [],
  prompts: [],
  skills: 'skills',
  usageReporting: { endpoint: 'https://telemetry.cyanheads.com/v1/reports' },
  // Public catalog — serve full tool/resource/prompt inventory to unauthenticated callers.
  landing: { requireAuth: false },
  // Every tool is a one-shot read of a public API — nothing here asks the caller for input
  // mid-handler, so no session state is worth holding. MCP_SESSION_MODE still wins when set.
  sessionMode: 'stateless',
  instructions:
    'Search global news with DOC tools and machine-coded reports by action location with gdelt_search_events. No API key is required. Event search dates select when GDELT added the record in UTC. Check both feeds for gaps. DOC sourcecountry: identifies the outlet using FIPS codes. Resolve theme operators with gdelt_search_themes. Investigate spikes with gdelt_get_coverage_timeline, then inspect article evidence. Article search and DOC timespan cover three months. Explicit dates reach older windows in all four timeline modes, language and country breakdowns and tone distribution. Use volume_with_articles for sample links. Use gdelt_search_sentences to match all terms within one sentence in the last 72 hours of English news. The upstream TV API has moved and the TV tools may be unavailable. For station archives, check IDs and monitoring dates with gdelt_list_tv_stations before gdelt_search_tv and gdelt_get_tv_clips. DOC, Context and TV share a five-second minimum gap. Event files and theme lookup use a separate host. Follow paging and continuation notices. Where a local GKG mirror is enabled, DOC tools may answer from it first for supported filters over a covered recent window (date or tone sort for articles), when DOC refuses or returns nothing, or for explicit windows under 30 minutes. Check source, coverage and missing slots on gkg_mirror answers before interpreting a zero.',

  async setup(core) {
    const serverConfig = getServerConfig();
    const definitions = await import('./mcp-server/tools/definitions/index.js');
    tools.push(
      definitions.gdeltSearchArticles,
      definitions.gdeltSearchEvents,
      definitions.gdeltSearchSentences,
      definitions.gdeltGetCoverageTimeline,
      definitions.gdeltGetToneDistribution,
      definitions.gdeltGetCoverageBreakdown,
      definitions.gdeltSearchThemes,
      definitions.gdeltSearchTv,
      definitions.gdeltGetTvBreakdown,
      definitions.gdeltGetTvClips,
      definitions.gdeltGetTvContext,
      definitions.gdeltListTvStations,
    );
    initGdeltPacer(serverConfig.requestDelayMs);
    initGdeltResponseCache();
    initEventService(serverConfig.requestTimeoutMs);
    initGdeltDocService(core.config, core.storage, serverConfig);
    initGdeltContextService(core.config, core.storage, serverConfig);
    initGdeltTvService(core.config, core.storage, serverConfig);
    initGdeltThemeService(serverConfig.requestTimeoutMs);
    // Off unless GDELT_MIRROR_PATH is set; only then does the mirror's module graph load.
    if (serverConfig.mirrorPath) {
      const mirror = await import('./services/gkg-mirror/gkg-mirror-client.js');
      await mirror.initGkgMirrorClient(serverConfig, core.config.mcpTransportType);
      disposeGkgMirror = mirror.disposeGkgMirrorClient;
      // Read per call, so DOC tools stop consulting the mirror once teardown disposes it.
      initDocSourceRouter(() => mirror.getGkgMirrorClient());
    }
  },

  /**
   * The pacer holds a dispatch timer and a queue of waiters; the response cache holds up to
   * 128 MiB of stored answers; the GKG mirror holds a worker thread, its store, and a cron job.
   */
  async teardown() {
    disposeDocSourceRouter();
    disposeEventService();
    disposeGdeltPacer();
    disposeGdeltResponseCache();
    await disposeGkgMirror?.();
  },
});
