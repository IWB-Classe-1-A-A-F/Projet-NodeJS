// Journalisation : une ligne JSON par requête (méthode, URL, statut, durée, IP, agent, route résolue).
// Ni le corps ni l'en-tête Authorization ne sont écrits.

import type { Context, Middleware } from "../contracts.ts";
import { observe } from "./observe.ts";

export type LogWriter = (line: string) => void;

const urlOf = (ctx: Context): string => {
  const query = new URLSearchParams([...ctx.query]).toString();
  return query === "" ? ctx.path : `${ctx.path}?${query}`;
};

export const requestLogger = (write: LogWriter = (line) => console.log(line)): Middleware =>
  observe((ctx, status, durationMs) =>
    write(
      JSON.stringify({
        time: new Date().toISOString(),
        method: ctx.method,
        url: urlOf(ctx),
        status,
        durationMs,
        ip: ctx.ip,
        userAgent: ctx.headers["user-agent"] ?? null,
        route: ctx.route?.name ?? null,
      }),
    ),
  );
