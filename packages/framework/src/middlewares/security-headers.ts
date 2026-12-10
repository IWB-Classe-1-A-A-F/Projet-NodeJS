// En-têtes de sécurité (SECURITY_HEADERS) ajoutés à chaque réponse, erreurs comprises.
// Un en-tête déjà posé par le contrôleur est conservé.

import type { AppConfig, Middleware } from "../contracts.ts";
import { headerOf } from "./headers.ts";

export const securityHeaders =
  ({ securityHeaders: defaults }: Pick<AppConfig, "securityHeaders">): Middleware =>
  async (_ctx, next) => {
    const reply = await next();
    const missing = Object.entries(defaults).filter(([name]) => headerOf(reply.headers, name) === undefined);
    return { ...reply, headers: { ...reply.headers, ...Object.fromEntries(missing) } };
  };
