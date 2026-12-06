// Formats de réponse. Un contrôleur choisit son format avec `format` (« json » par défaut) ;
// le framework fournit json, text, html et xml, et reste ouvert : toute application peut
// ajouter un format (csv, flux d'événements...) en passant un sérialiseur supplémentaire.
// La sérialisation produit des octets (ou un flux) et pose le Content-Type : les middlewares
// qui agissent sur la réponse (compression, journalisation) voient donc la réponse finale.

import type { Reply } from "../contracts.ts";
import { escapeHtml } from "./escape.ts";

export const RAW_FORMAT = "raw";

export type SerializedBody = string | Uint8Array | AsyncIterable<string | Uint8Array>;

export type Serialized = {
  readonly contentType: string;
  readonly body: SerializedBody;
};

export type Serializer = (body: unknown) => Serialized;

export type SerializerMap = Readonly<Record<string, Serializer>>;

const NO_BODY_STATUSES: ReadonlySet<number> = new Set([204, 304]);
const XML_NAME = /^[A-Za-z_][A-Za-z0-9_.-]*$/;

const requireText = (body: unknown, format: string): string => {
  if (typeof body !== "string") {
    throw new TypeError(`le format « ${format} » attend un texte, reçu : ${typeof body}`);
  }
  return body;
};

const xmlElement = (name: string, value: unknown): string => {
  if (!XML_NAME.test(name)) throw new TypeError(`nom d'élément XML invalide « ${name} »`);
  if (value === null || value === undefined) return `<${name}/>`;
  if (Array.isArray(value)) {
    return `<${name}>${value.map((item) => xmlElement("item", item)).join("")}</${name}>`;
  }
  if (typeof value === "object") {
    const children = Object.entries(value).map(([key, child]) => xmlElement(key, child));
    return `<${name}>${children.join("")}</${name}>`;
  }
  return `<${name}>${escapeHtml(String(value))}</${name}>`;
};

export const jsonSerializer: Serializer = (body) => ({
  contentType: "application/json; charset=utf-8",
  body: JSON.stringify(body),
});

export const textSerializer: Serializer = (body) => ({
  contentType: "text/plain; charset=utf-8",
  body: requireText(body, "text"),
});

/** Le HTML est servi tel quel : échapper le texte utilisateur avec `escapeHtml`. */
export const htmlSerializer: Serializer = (body) => ({
  contentType: "text/html; charset=utf-8",
  body: requireText(body, "html"),
});

/** Un texte est supposé être un document XML complet ; un objet ou un tableau est converti. */
export const xmlSerializer: Serializer = (body) => ({
  contentType: "application/xml; charset=utf-8",
  body:
    typeof body === "string"
      ? body
      : `<?xml version="1.0" encoding="UTF-8"?>${xmlElement("response", body)}`,
});

export const builtinSerializers: SerializerMap = {
  json: jsonSerializer,
  text: textSerializer,
  html: htmlSerializer,
  xml: xmlSerializer,
};

const hasHeader = (headers: Readonly<Record<string, string>>, name: string): boolean =>
  Object.keys(headers).some((key) => key.toLowerCase() === name);

/**
 * Crée la fonction qui transforme la réponse d'un contrôleur en réponse prête à être écrite.
 * `extra` ajoute (ou remplace) des formats. La fonction est idempotente : une réponse déjà
 * sérialisée (format « raw ») est renvoyée telle quelle.
 */
export const createSerialize = (extra: SerializerMap = {}): ((reply: Reply) => Reply) => {
  const serializers = new Map(Object.entries({ ...builtinSerializers, ...extra }));

  return (reply) => {
    if (reply.format === RAW_FORMAT) return reply;

    if (reply.body === undefined || NO_BODY_STATUSES.has(reply.status)) {
      return { ...reply, body: "", format: RAW_FORMAT };
    }

    const serializer = serializers.get(reply.format);
    if (serializer === undefined) {
      throw new Error(`format de réponse inconnu « ${reply.format} »`);
    }

    const { contentType, body } = serializer(reply.body);
    const headers = hasHeader(reply.headers, "content-type")
      ? reply.headers
      : { ...reply.headers, "Content-Type": contentType };
    return { ...reply, headers, body, format: RAW_FORMAT };
  };
};