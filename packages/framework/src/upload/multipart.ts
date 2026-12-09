// Lecture d'un corps multipart/form-data déjà lu par le kernel (taille bornée par UPLOAD_MAX_BYTES).

import type { Context } from "../contracts.ts";
import { HttpError } from "../errors.ts";

export type UploadedFile = {
  readonly field: string;
  /** Nom envoyé par le client : informatif, jamais utilisé pour écrire sur le disque. */
  readonly filename: string;
  readonly type: string;
  readonly data: Buffer;
};

export type MultipartForm = {
  readonly fields: Readonly<Record<string, string>>;
  readonly files: readonly UploadedFile[];
};

const BOUNDARY = /^multipart\/form-data\s*;.*\bboundary=(?:"([^"]+)"|([^\s;]+))/i;
const CRLF = Buffer.from("\r\n");
const HEADER_END = Buffer.from("\r\n\r\n");

const invalid = (message: string): HttpError => new HttpError(400, "INVALID_MULTIPART", message);

const headerParam = (header: string, name: string): string | undefined =>
  new RegExp(`;\\s*${name}="([^"]*)"`, "i").exec(header)?.[1];

const readPart = (part: Buffer): { readonly headers: Map<string, string>; readonly content: Buffer } => {
  const end = part.indexOf(HEADER_END);
  if (end === -1) throw invalid("En-têtes de partie manquants");

  const headers = new Map<string, string>();
  for (const line of part.subarray(0, end).toString("utf8").split("\r\n")) {
    const colon = line.indexOf(":");
    if (colon > 0) headers.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim());
  }
  return { headers, content: part.subarray(end + HEADER_END.length) };
};

export const parseMultipart = (ctx: Pick<Context, "headers" | "body">): MultipartForm => {
  const match = BOUNDARY.exec(ctx.headers["content-type"] ?? "");
  if (match === null) {
    throw new HttpError(415, "UNSUPPORTED_MEDIA_TYPE", "Envoi multipart/form-data attendu");
  }
  if (!(ctx.body instanceof Uint8Array)) throw invalid("Corps multipart vide");

  const body = Buffer.from(ctx.body.buffer, ctx.body.byteOffset, ctx.body.byteLength);
  const opening = Buffer.from(`--${match[1] ?? match[2]}`);
  const delimiter = Buffer.concat([CRLF, opening]);

  const fields = new Map<string, string>();
  const files: UploadedFile[] = [];

  let cursor = body.indexOf(opening);
  if (cursor === -1) throw invalid("Délimiteur multipart introuvable");
  cursor += opening.length;

  while (body.toString("latin1", cursor, cursor + 2) !== "--") {
    if (!body.subarray(cursor, cursor + 2).equals(CRLF)) throw invalid("Corps multipart mal formé");
    const next = body.indexOf(delimiter, cursor);
    if (next === -1) throw invalid("Corps multipart non terminé");

    const { headers, content } = readPart(body.subarray(cursor + CRLF.length, next));
    const disposition = headers.get("content-disposition") ?? "";
    const name = headerParam(disposition, "name");
    if (name === undefined) throw invalid("Partie sans nom de champ");

    const filename = headerParam(disposition, "filename");
    if (filename === undefined) fields.set(name, content.toString("utf8"));
    else if (filename !== "" || content.length > 0) {
      const type = (headers.get("content-type") ?? "application/octet-stream").replace(/;.*$/s, "").trim().toLowerCase();
      files.push({ field: name, filename, type, data: content });
    }
    cursor = next + delimiter.length;
  }

  return { fields: Object.fromEntries(fields), files };
};
