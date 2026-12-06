// Gestionnaire d'erreurs central : toute erreur devient une Reply au format unique
// { "error": { "code", "message", "details"? } }, y compris celles du routeur et des middlewares.
// En production, une erreur interne ne renvoie jamais son message ni sa pile.

import type { Reply } from "../contracts.ts";
import { HttpError, isHttpError } from "../errors.ts";

export const INTERNAL_ERROR_MESSAGE = "Erreur interne du serveur";

export const errorReply = (
  error: HttpError,
  headers: Readonly<Record<string, string>> = {},
): Reply => ({
  status: error.status,
  headers,
  body: error.toBody(),
  format: "json",
});

export const toErrorReply = (error: unknown, production: boolean): Reply => {
  if (isHttpError(error)) return errorReply(error);

  const details = !production && error instanceof Error ? error.message : undefined;
  return errorReply(new HttpError(500, "INTERNAL_ERROR", INTERNAL_ERROR_MESSAGE, details));
};