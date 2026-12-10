// Mesure la durée d'une requête et appelle `done` avec son statut (500 si la chaîne a levé une exception).

import type { Context, Middleware } from "../contracts.ts";

export const observe =
  (done: (ctx: Context, status: number, durationMs: number) => void): Middleware =>
  async (ctx, next) => {
    const started = performance.now();
    const finish = (status: number): void => done(ctx, status, Math.round((performance.now() - started) * 100) / 100);

    try {
      const reply = await next();
      finish(reply.status);
      return reply;
    } catch (error) {
      finish(500);
      throw error;
    }
  };
