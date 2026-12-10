// Journalisation : une ligne JSON par requête (méthode, URL, statut, durée, IP, agent, route résolue).
// Ni le corps ni l'en-tête Authorization ne sont écrits.

import type { Context, Middleware } from "../contracts.ts";

export type LogWriter = (line: string) => void;

const urlOf = (ctx: Context): string => {
  const query = new URLSearchParams([...ctx.query]).toString();
  return query === "" ? ctx.path : `${ctx.path}?${query}`;
};

export const requestLogger =
  (write: LogWriter = (line) => console.log(line)): Middleware =>
  async (ctx, next) => {
    const started = performance.now();
    const log = (status: number): void =>
      write(
        JSON.stringify({
          time: new Date().toISOString(),
          method: ctx.method,
          url: urlOf(ctx),
          status,
          durationMs: Math.round((performance.now() - started) * 100) / 100,
          ip: ctx.ip,
          userAgent: ctx.headers["user-agent"] ?? null,
          route: ctx.route?.name ?? null,
        }),
      );

    try {
      const reply = await next();
      log(reply.status);
      return reply;
    } catch (error) {
      log(500);
      throw error;
    }
  };
