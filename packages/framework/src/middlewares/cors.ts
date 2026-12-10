// CORS : une origine hors de CORS_ORIGINS est refusée explicitement (403) ; la pré-vérification
// (OPTIONS + Access-Control-Request-Method) reçoit sa réponse ici, avant le routeur.

import type { AppConfig, Middleware } from "../contracts.ts";
import { HttpError } from "../errors.ts";
import { errorReply } from "../pipeline/error-handler.ts";
import { withHeader, withVary } from "./headers.ts";

const METHODS = "GET, POST, PUT, PATCH, DELETE, OPTIONS";
const ALLOWED_HEADERS = "Authorization, Content-Type";
const EXPOSED_HEADERS = "Retry-After, RateLimit-Limit, RateLimit-Remaining";

export const cors =
  ({ corsEnabled, corsOrigins }: Pick<AppConfig, "corsEnabled" | "corsOrigins">): Middleware =>
  async (ctx, next) => {
    const origin = ctx.headers["origin"];
    if (!corsEnabled || origin === undefined) return next();

    const anyOrigin = corsOrigins.includes("*");
    if (!anyOrigin && !corsOrigins.includes(origin)) {
      return errorReply(new HttpError(403, "ORIGIN_NOT_ALLOWED", "Origine non autorisée"), { Vary: "Origin" });
    }
    const allowOrigin = anyOrigin ? "*" : origin;

    if (ctx.method === "OPTIONS" && ctx.headers["access-control-request-method"] !== undefined) {
      return {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": allowOrigin,
          "Access-Control-Allow-Methods": METHODS,
          "Access-Control-Allow-Headers": ALLOWED_HEADERS,
          "Access-Control-Max-Age": "600",
          Vary: "Origin",
        },
        body: undefined,
        format: "json",
      };
    }

    const reply = await next();
    const headers = withHeader(reply.headers, "Access-Control-Allow-Origin", allowOrigin);
    return { ...reply, headers: withVary(withHeader(headers, "Access-Control-Expose-Headers", EXPOSED_HEADERS), "Origin") };
  };
