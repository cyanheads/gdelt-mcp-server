/**
 * @fileoverview Server-specific configuration parsed from environment variables.
 * @module config/server-config
 */

import { z } from '@cyanheads/mcp-ts-core';
import { parseEnvConfig } from '@cyanheads/mcp-ts-core/config';

const ServerConfigSchema = z.object({
  clampLimits: z
    .stringbool()
    .default(true)
    .describe('Clamp oversized count inputs to their per-call cap; false rejects them.'),
  baseUrl: z
    .string()
    .url()
    .default('https://api.gdeltproject.org/api/v2')
    .describe('Base URL for the GDELT DOC, Context and TV APIs.'),
  requestDelayMs: z.coerce
    .number()
    .int()
    .min(0)
    .default(5300)
    .describe(
      'Minimum gap in milliseconds between DOC, Context and TV requests. The default allows for GDELT’s five-second minimum.',
    ),
  requestTimeoutMs: z.coerce
    .number()
    .int()
    .min(1000)
    .default(60000)
    .describe(
      'Per-request timeout in milliseconds. DOC, Context and TV retries share twice this budget. Event downloads use at most five seconds per attempt.',
    ),
  mirrorPath: z
    .string()
    .optional()
    .describe(
      'Path of the SQLite database file holding the local GKG mirror. Unset leaves the mirror off.',
    ),
  mirrorWindowDays: z.coerce
    .number()
    .int()
    .min(1)
    .max(90)
    .default(7)
    .describe('Days of GKG slots the mirror keeps, ending at the newest published slot'),
});

export type ServerConfig = z.infer<typeof ServerConfigSchema>;

let _config: ServerConfig | undefined;

export function getServerConfig(): ServerConfig {
  _config ??= parseEnvConfig(ServerConfigSchema, {
    clampLimits: 'GDELT_CLAMP_LIMITS',
    baseUrl: 'GDELT_BASE_URL',
    requestDelayMs: 'GDELT_REQUEST_DELAY_MS',
    requestTimeoutMs: 'GDELT_REQUEST_TIMEOUT_MS',
    mirrorPath: 'GDELT_MIRROR_PATH',
    mirrorWindowDays: 'GDELT_MIRROR_WINDOW_DAYS',
  });
  return _config;
}
