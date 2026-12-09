// Jetons signés (HS256) : identifiant de l'utilisateur dans `sub`, rôle dans `role`.
// La vérification contrôle la signature ET l'expiration : un jeton seulement décodé ne prouve rien.

import jwt from "jsonwebtoken";
import type { AuthenticatedUser } from "../contracts.ts";

export type TokenOptions = { readonly secret: string; readonly ttlSeconds: number };

export type TokenCheck =
  | { readonly ok: true; readonly user: AuthenticatedUser }
  | { readonly ok: false; readonly reason: "expired" | "invalid" };

const ALGORITHM = "HS256";

export const signToken = (user: AuthenticatedUser, { secret, ttlSeconds }: TokenOptions): string =>
  jwt.sign({ role: user.role }, secret, { algorithm: ALGORITHM, subject: user.id, expiresIn: ttlSeconds });

export const verifyToken = (token: string, secret: string): TokenCheck => {
  try {
    const payload = jwt.verify(token, secret, { algorithms: [ALGORITHM] });
    const role: unknown = typeof payload === "string" ? undefined : payload["role"];
    if (typeof payload === "string" || typeof payload.sub !== "string" || typeof role !== "string") {
      return { ok: false, reason: "invalid" };
    }
    return { ok: true, user: { id: payload.sub, role } };
  } catch (error) {
    return { ok: false, reason: error instanceof jwt.TokenExpiredError ? "expired" : "invalid" };
  }
};
