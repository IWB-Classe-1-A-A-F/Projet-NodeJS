// Métriques en mémoire pour la route /metrics : volume, statuts (dont les 429), durées
// et effet de la compression (octets avant / après).

import type { Middleware } from "../contracts.ts";
import { observe } from "./observe.ts";

export type MetricsSnapshot = {
  readonly uptimeSeconds: number;
  readonly requests: {
    readonly total: number;
    readonly byStatus: Readonly<Record<string, number>>;
    readonly rateLimited: number;
  };
  readonly durationMs: { readonly average: number; readonly max: number };
  readonly compression: {
    readonly responses: number;
    readonly bytesBefore: number;
    readonly bytesAfter: number;
    readonly savedPercent: number;
  };
};

export type Metrics = {
  readonly middleware: Middleware;
  /** À passer à `compression(config, metrics.recordCompression)`. */
  readonly recordCompression: (before: number, after: number) => void;
  readonly snapshot: () => MetricsSnapshot;
};

const round = (value: number): number => Math.round(value * 100) / 100;

export const createMetrics = (): Metrics => {
  const startedAt = Date.now();
  const byStatus = new Map<number, number>();
  const totals = { requests: 0, durationMs: 0, maxMs: 0, compressed: 0, bytesBefore: 0, bytesAfter: 0 };

  return {
    middleware: observe((_ctx, status, durationMs) => {
      totals.requests += 1;
      totals.durationMs += durationMs;
      totals.maxMs = Math.max(totals.maxMs, durationMs);
      byStatus.set(status, (byStatus.get(status) ?? 0) + 1);
    }),

    recordCompression: (before, after) => {
      totals.compressed += 1;
      totals.bytesBefore += before;
      totals.bytesAfter += after;
    },

    snapshot: () => ({
      uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
      requests: {
        total: totals.requests,
        byStatus: Object.fromEntries([...byStatus].sort(([a], [b]) => a - b)),
        rateLimited: byStatus.get(429) ?? 0,
      },
      durationMs: {
        average: totals.requests === 0 ? 0 : round(totals.durationMs / totals.requests),
        max: totals.maxMs,
      },
      compression: {
        responses: totals.compressed,
        bytesBefore: totals.bytesBefore,
        bytesAfter: totals.bytesAfter,
        savedPercent: totals.bytesBefore === 0 ? 0 : round((1 - totals.bytesAfter / totals.bytesBefore) * 100),
      },
    }),
  };
};
