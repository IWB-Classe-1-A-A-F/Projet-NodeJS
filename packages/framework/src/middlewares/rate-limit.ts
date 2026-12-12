// Limitation de débit par adresse IP, en fenêtre glissante : on garde l'heure des requêtes
// acceptées pendant la fenêtre. Pas de minuterie périodique : chaque IP a une seule minuterie
// d'expiration, repoussée à chaque requête, qui efface l'IP quand sa dernière requête sort de la fenêtre.

import type { AppConfig, Middleware } from "../contracts.ts";
import { HttpError } from "../errors.ts";
import { errorReply } from "../pipeline/error-handler.ts";

export type RateLimitOptions = Pick<AppConfig, "rateLimitMax" | "rateLimitWindowMs">;

type Client = { readonly hits: readonly number[]; readonly timer: NodeJS.Timeout };

export const rateLimit = ({ rateLimitMax: max, rateLimitWindowMs: windowMs }: RateLimitOptions): Middleware => {
  const clients = new Map<string, Client>();

  return async (ctx, next) => {
    const now = Date.now();
    const client = clients.get(ctx.ip);
    const hits = (client?.hits ?? []).filter((time) => time > now - windowMs);

    if (hits.length >= max) {
      const retryAfter = Math.max(1, Math.ceil((Math.min(...hits) + windowMs - now) / 1000));
      return errorReply(
        new HttpError(429, "TOO_MANY_REQUESTS", "Trop de requêtes, réessayez plus tard", { retryAfterSeconds: retryAfter }),
        { "Retry-After": String(retryAfter), "RateLimit-Limit": String(max), "RateLimit-Remaining": "0" },
      );
    }

    const timer = client?.timer.refresh() ?? setTimeout(() => clients.delete(ctx.ip), windowMs).unref();
    clients.set(ctx.ip, { hits: [...hits, now], timer });

    const reply = await next();
    return {
      ...reply,
      headers: {
        ...reply.headers,
        "RateLimit-Limit": String(max),
        "RateLimit-Remaining": String(max - hits.length - 1),
      },
    };
  };
};
