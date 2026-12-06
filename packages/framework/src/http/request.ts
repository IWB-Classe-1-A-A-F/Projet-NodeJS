// Lecture d'une requête Node : construction de la partie « requête » du contexte, et lecture
// du corps avec une taille maximale. La couche réseau (Node) reste confinée à ce dossier.

import type { AppConfig } from "../contracts.ts";
import { HttpError } from "../errors.ts";
import type { RequestBase } from "../pipeline/dispatch.ts";

type RawHeaders = Readonly<Record<string, string | string[] | undefined>>;

export type IncomingLike = {
  readonly method?: string | undefined;
  readonly url?: string | undefined;
  readonly headers: RawHeaders;
  readonly socket: { readonly remoteAddress?: string | undefined };
};

export type BodySource = AsyncIterable<Uint8Array> & { readonly headers: RawHeaders };

export type BodyResult =
  | { readonly ok: true; readonly body: unknown }
  | { readonly ok: false; readonly error: HttpError };

/** Marge accordée aux champs et aux séparateurs d'un envoi multipart, en plus du fichier. */
export const MULTIPART_OVERHEAD_BYTES = 64 * 1024;

export const toRequestBase = (req: IncomingLike): Omit<RequestBase, "body"> => {
  const url = req.url ?? "/";
  const queryStart = url.indexOf("?");
  const path = queryStart === -1 ? url : url.slice(0, queryStart);

  const query = new Map<string, string>();
  if (queryStart !== -1) {
    for (const [key, value] of new URLSearchParams(url.slice(queryStart + 1))) {
      if (!query.has(key)) query.set(key, value);
    }
  }

  const headers: Record<string, string | undefined> = {};
  for (const [name, value] of Object.entries(req.headers)) {
    headers[name] = Array.isArray(value) ? value.join(", ") : value;
  }

  return {
    method: (req.method ?? "GET").toUpperCase(),
    path,
    query,
    headers,
    ip: req.socket.remoteAddress ?? "unknown",
  };
};

const contentTypeOf = (headers: Readonly<Record<string, string | undefined>>): string =>
  (headers["content-type"] ?? "").toLowerCase();

/** Taille maximale du corps : celle des fichiers pour un envoi multipart, sinon celle du JSON. */
export const bodyLimitFor = (
  headers: Readonly<Record<string, string | undefined>>,
  config: Pick<AppConfig, "bodyLimitBytes" | "uploadMaxBytes">,
): number =>
  contentTypeOf(headers).startsWith("multipart/form-data")
    ? config.uploadMaxBytes + MULTIPART_OVERHEAD_BYTES
    : config.bodyLimitBytes;

const tooLarge = (limit: number): HttpError =>
  new HttpError(413, "PAYLOAD_TOO_LARGE", "Corps de requête trop volumineux", { limitBytes: limit });

/**
 * Lit le corps (jamais plus de `limit` octets). Renvoie `undefined` pour un corps vide, la valeur
 * analysée pour du JSON, et les octets bruts pour tout autre type (multipart, par exemple).
 */
export const readBody = async (req: BodySource, limit: number): Promise<BodyResult> => {
  const declared = Number(req.headers["content-length"] ?? 0);
  if (declared > limit) return { ok: false, error: tooLarge(limit) };

  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for await (const chunk of req) {
      size += chunk.byteLength;
      if (size > limit) return { ok: false, error: tooLarge(limit) };
      chunks.push(chunk);
    }
  } catch {
    return { ok: false, error: new HttpError(400, "BAD_REQUEST", "Corps de requête illisible") };
  }

  if (size === 0) return { ok: true, body: undefined };

  const bytes = Buffer.concat(chunks);
  const type = String(req.headers["content-type"] ?? "").toLowerCase();
  if (!type.startsWith("application/json")) return { ok: true, body: bytes };

  try {
    return { ok: true, body: JSON.parse(bytes.toString("utf8")) };
  } catch {
    return { ok: false, error: new HttpError(400, "INVALID_JSON", "Corps JSON invalide") };
  }
};