// Compression négociée avec Accept-Encoding (br, puis gzip, puis deflate ; q=0 = refusé).
// Seules les réponses déjà sérialisées, textuelles et au-dessus de COMPRESSION_MIN_BYTES sont compressées.
// Vary: Accept-Encoding est posé dans tous les cas : la réponse dépend de cet en-tête.

import { promisify } from "node:util";
import { brotliCompress, constants, deflate, gzip } from "node:zlib";
import type { AppConfig, Middleware } from "../contracts.ts";
import { RAW_FORMAT } from "../response/serializers.ts";
import { headerOf, withHeader, withoutHeader, withVary } from "./headers.ts";

const ENCODINGS = ["br", "gzip", "deflate"] as const;
export type Encoding = (typeof ENCODINGS)[number];

const brotliAsync = promisify(brotliCompress);
const gzipAsync = promisify(gzip);
const deflateAsync = promisify(deflate);

const ENCODERS: Readonly<Record<Encoding, (data: Buffer) => Promise<Buffer>>> = {
  // Qualité 4 : le maximum (11) coûte beaucoup de CPU pour un gain faible sur une réponse d'API.
  br: (data) => brotliAsync(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } }),
  gzip: (data) => gzipAsync(data),
  deflate: (data) => deflateAsync(data),
};

const ENTRY = /^\s*([\w*-]+)\s*(?:;\s*q\s*=\s*([\d.]+))?\s*$/;
const COMPRESSIBLE = /^(text\/|application\/(json|xml|javascript)|image\/svg\+xml)/i;

export const negotiateEncoding = (header: string | undefined): Encoding | undefined => {
  const weights = new Map<string, number>();
  for (const part of (header ?? "").toLowerCase().split(",")) {
    const match = ENTRY.exec(part);
    if (match?.[1] !== undefined) weights.set(match[1], match[2] === undefined ? 1 : Number(match[2]));
  }
  return ENCODINGS.find((encoding) => (weights.get(encoding) ?? weights.get("*") ?? 0) > 0);
};

export const compression =
  (
    { compressionMinBytes }: Pick<AppConfig, "compressionMinBytes">,
    onCompressed?: (before: number, after: number) => void,
  ): Middleware =>
  async (ctx, next) => {
    const reply = await next();
    const headers = withVary(reply.headers, "Accept-Encoding");
    const encoding = negotiateEncoding(ctx.headers["accept-encoding"]);
    const { body } = reply;

    if (
      encoding === undefined ||
      reply.format !== RAW_FORMAT ||
      !(typeof body === "string" || body instanceof Uint8Array) ||
      headerOf(headers, "Content-Encoding") !== undefined ||
      !COMPRESSIBLE.test(headerOf(headers, "Content-Type") ?? "")
    ) {
      return { ...reply, headers };
    }

    const data = typeof body === "string" ? Buffer.from(body) : Buffer.from(body.buffer, body.byteOffset, body.byteLength);
    if (data.byteLength < Math.max(compressionMinBytes, 1)) return { ...reply, headers };

    const compressed = await ENCODERS[encoding](data);
    onCompressed?.(data.byteLength, compressed.byteLength);
    return {
      ...reply,
      body: compressed,
      headers: withHeader(withoutHeader(headers, "Content-Length"), "Content-Encoding", encoding),
    };
  };
