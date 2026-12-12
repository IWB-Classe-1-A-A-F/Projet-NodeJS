// 401 : jeton absent, expiré ou invalide. 403 : jeton valide mais rôle insuffisant.
// `authenticate` est global : sans en-tête Authorization la requête reste anonyme,
// avec un en-tête le jeton doit être valide. Les routes protégées ajoutent `requireAuth` / `requireRole`.

import type { Middleware, Reply } from "../contracts.ts";
import { HttpError } from "../errors.ts";
import { errorReply } from "../pipeline/error-handler.ts";
import { verifyToken } from "./token.ts";

const BEARER = /^Bearer\s+(\S+)$/i;

const unauthorized = (message: string): Reply =>
  errorReply(new HttpError(401, "UNAUTHENTICATED", message), { "WWW-Authenticate": "Bearer" });

export const authenticate =
  (secret: string): Middleware =>
  async (ctx, next) => {
    const header = ctx.headers["authorization"];
    if (header === undefined) return next();

    const token = BEARER.exec(header)?.[1];
    if (token === undefined) return unauthorized("Jeton invalide");

    const check = verifyToken(token, secret);
    if (!check.ok) return unauthorized(check.reason === "expired" ? "Jeton expiré" : "Jeton invalide");
    return next({ ...ctx, user: check.user });
  };

export const requireAuth: Middleware = async (ctx, next) =>
  ctx.user === undefined ? unauthorized("Authentification requise") : next();

export const requireRole =
  (...roles: readonly string[]): Middleware =>
  async (ctx, next) => {
    if (ctx.user === undefined) return unauthorized("Authentification requise");
    if (!roles.includes(ctx.user.role)) return errorReply(new HttpError(403, "FORBIDDEN", "Accès refusé"));
    return next();
  };
