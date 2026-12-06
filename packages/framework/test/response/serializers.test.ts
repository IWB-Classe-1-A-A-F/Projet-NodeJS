import { describe, expect, it } from "vitest";
import {
  builtinSerializers,
  createSerialize,
  escapeHtml,
  htmlSerializer,
  jsonSerializer,
  RAW_FORMAT,
  textSerializer,
  xmlSerializer,
  type Reply,
  type Serializer,
} from "../../src/index.ts";

const reply = (body: unknown, overrides: Partial<Reply> = {}): Reply => ({
  status: 200,
  headers: {},
  body,
  format: "json",
  ...overrides,
});

describe("escapeHtml", () => {
  it("échappe les caractères qui permettent d'injecter du balisage", () => {
    expect(escapeHtml(`<script>alert("x" & 'y')</script>`)).toBe(
      "&lt;script&gt;alert(&quot;x&quot; &amp; &#39;y&#39;)&lt;/script&gt;",
    );
  });

  it("laisse un texte sans caractère spécial inchangé", () => {
    expect(escapeHtml("Bonjour Lisbonne")).toBe("Bonjour Lisbonne");
  });
});

describe("sérialiseurs fournis", () => {
  it("json : sérialise tout type JSON", () => {
    expect(jsonSerializer({ a: [1, null] })).toEqual({
      contentType: "application/json; charset=utf-8",
      body: '{"a":[1,null]}',
    });
    expect(jsonSerializer(null).body).toBe("null");
  });

  it("text et html : attendent un texte et le servent tel quel", () => {
    expect(textSerializer("salut")).toEqual({
      contentType: "text/plain; charset=utf-8",
      body: "salut",
    });
    expect(htmlSerializer("<p>x</p>")).toEqual({
      contentType: "text/html; charset=utf-8",
      body: "<p>x</p>",
    });
    expect(() => textSerializer({ a: 1 })).toThrow(/attend un texte/);
    expect(() => htmlSerializer(42)).toThrow(/« html »/);
  });

  it("xml : convertit objets, tableaux, null et échappe les valeurs", () => {
    const { contentType, body } = xmlSerializer({
      title: "A & B",
      steps: [{ n: 1 }, { n: 2 }],
      cover: null,
      ok: true,
    });

    expect(contentType).toBe("application/xml; charset=utf-8");
    expect(body).toBe(
      '<?xml version="1.0" encoding="UTF-8"?><response><title>A &amp; B</title>' +
        "<steps><item><n>1</n></item><item><n>2</n></item></steps><cover/><ok>true</ok></response>",
    );
  });

  it("xml : un texte est considéré comme un document déjà complet ; undefined donne un élément vide", () => {
    expect(xmlSerializer("<a/>").body).toBe("<a/>");
    expect(xmlSerializer({ a: undefined }).body).toContain("<a/>");
  });

  it("xml : refuse un nom d'élément invalide", () => {
    expect(() => xmlSerializer({ "a b": 1 })).toThrow(/nom d'élément XML invalide/);
  });

  it("expose les quatre formats fournis", () => {
    expect(Object.keys(builtinSerializers)).toEqual(["json", "text", "html", "xml"]);
  });
});

describe("createSerialize", () => {
  const serialize = createSerialize();

  it("JSON par défaut : pose le Content-Type et marque la réponse comme sérialisée", () => {
    expect(serialize(reply({ ok: true }, { status: 201 }))).toEqual({
      status: 201,
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: '{"ok":true}',
      format: RAW_FORMAT,
    });
  });

  it("conserve les en-têtes du contrôleur et ne remplace pas un Content-Type déjà posé", () => {
    const result = serialize(reply("<p>x</p>", { format: "html", headers: { "content-type": "text/html" } }));

    expect(result.headers).toEqual({ "content-type": "text/html" });
    expect(result.body).toBe("<p>x</p>");
  });

  it("sert chaque format demandé par le contrôleur", () => {
    expect(serialize(reply("a", { format: "text" })).headers["Content-Type"]).toBe(
      "text/plain; charset=utf-8",
    );
    expect(serialize(reply({ a: 1 }, { format: "xml" })).headers["Content-Type"]).toBe(
      "application/xml; charset=utf-8",
    );
  });

  it("n'envoie aucun corps pour undefined, 204 et 304", () => {
    for (const result of [
      serialize(reply(undefined)),
      serialize(reply({ a: 1 }, { status: 204 })),
      serialize(reply({ a: 1 }, { status: 304 })),
    ]) {
      expect(result.body).toBe("");
      expect(result.headers).toEqual({});
      expect(result.format).toBe(RAW_FORMAT);
    }
  });

  it("est idempotente : une réponse déjà sérialisée est renvoyée telle quelle", () => {
    const done = serialize(reply({ a: 1 }));

    expect(serialize(done)).toBe(done);
  });

  it("refuse un format inconnu", () => {
    expect(() => serialize(reply("x", { format: "yaml" }))).toThrow(/format de réponse inconnu « yaml »/);
  });

  it("est ouverte à de nouveaux formats, sans les ajouter au framework", () => {
    const csv: Serializer = (body) => ({
      contentType: "text/csv; charset=utf-8",
      body: Array.isArray(body) ? body.join("\n") : "",
    });
    const result = createSerialize({ csv })(reply(["a", "b"], { format: "csv" }));

    expect(result.body).toBe("a\nb");
    expect(result.headers["Content-Type"]).toBe("text/csv; charset=utf-8");
  });

  it("accepte un flux comme corps (flux d'événements, gros fichiers)", async () => {
    async function* events(): AsyncGenerator<string> {
      yield "data: 1\n\n";
      yield "data: 2\n\n";
    }
    const stream: Serializer = () => ({ contentType: "text/event-stream", body: events() });

    const result = createSerialize({ stream })(reply(null, { format: "stream" }));
    const chunks: unknown[] = [];
    for await (const chunk of result.body as AsyncIterable<unknown>) chunks.push(chunk);

    expect(result.headers["Content-Type"]).toBe("text/event-stream");
    expect(chunks).toEqual(["data: 1\n\n", "data: 2\n\n"]);
  });

  it("un format supplémentaire peut remplacer un format fourni", () => {
    const shout: Serializer = (body) => ({ contentType: "text/plain", body: String(body).toUpperCase() });

    expect(createSerialize({ text: shout })(reply("a", { format: "text" })).body).toBe("A");
  });
});