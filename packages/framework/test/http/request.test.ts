import { describe, expect, it } from "vitest";
import {
  bodyLimitFor,
  MULTIPART_OVERHEAD_BYTES,
  readBody,
  toRequestBase,
  type BodySource,
} from "../../src/index.ts";

const source = (
  chunks: readonly (string | Uint8Array)[],
  headers: BodySource["headers"] = {},
): BodySource => ({
  headers,
  async *[Symbol.asyncIterator]() {
    for (const chunk of chunks) yield typeof chunk === "string" ? Buffer.from(chunk) : chunk;
  },
});

describe("toRequestBase", () => {
  it("découpe le chemin et la query string sans les altérer", () => {
    const base = toRequestBase({
      method: "get",
      url: "/v1/journeys/a%20b?q=x%26y&q=ignoré&page=2&empty",
      headers: { host: "api.test", "set-cookie": ["a=1", "b=2"], "x-none": undefined },
      socket: { remoteAddress: "10.0.0.1" },
    });

    expect(base.method).toBe("GET");
    expect(base.path).toBe("/v1/journeys/a%20b");
    expect([...base.query]).toEqual([
      ["q", "x&y"],
      ["page", "2"],
      ["empty", ""],
    ]);
    expect(base.headers).toEqual({ host: "api.test", "set-cookie": "a=1, b=2", "x-none": undefined });
    expect(base.ip).toBe("10.0.0.1");
  });

  it("garde un « ? » supplémentaire dans la query et ne confond pas // avec un hôte", () => {
    const base = toRequestBase({ url: "//evil.test/x?a=b?c", headers: {}, socket: {} });

    expect(base.path).toBe("//evil.test/x");
    expect(base.query.get("a")).toBe("b?c");
  });

  it("applique des valeurs par défaut quand Node ne fournit rien", () => {
    const base = toRequestBase({ headers: {}, socket: {} });

    expect(base).toMatchObject({ method: "GET", path: "/", ip: "unknown" });
    expect(base.query.size).toBe(0);
  });
});

describe("bodyLimitFor", () => {
  const config = { bodyLimitBytes: 1000, uploadMaxBytes: 5000 };

  it("limite le JSON à bodyLimitBytes et un envoi multipart à la taille des fichiers", () => {
    expect(bodyLimitFor({ "content-type": "application/json" }, config)).toBe(1000);
    expect(bodyLimitFor({}, config)).toBe(1000);
    expect(bodyLimitFor({ "content-type": "Multipart/Form-Data; boundary=x" }, config)).toBe(
      5000 + MULTIPART_OVERHEAD_BYTES,
    );
  });
});

describe("readBody", () => {
  it("renvoie undefined pour un corps vide", async () => {
    expect(await readBody(source([]), 100)).toEqual({ ok: true, body: undefined });
  });

  it("analyse un corps JSON reçu en plusieurs morceaux", async () => {
    const result = await readBody(
      source(['{"a":', "1}"], { "content-type": "application/json; charset=utf-8" }),
      100,
    );

    expect(result).toEqual({ ok: true, body: { a: 1 } });
  });

  it("renvoie les octets bruts pour un autre type de contenu", async () => {
    const result = await readBody(source(["abc"], { "content-type": "multipart/form-data" }), 100);

    expect(result.ok).toBe(true);
    expect(result.ok && Buffer.from(result.body as Uint8Array).toString()).toBe("abc");
  });

  it("renvoie les octets bruts quand le type est absent", async () => {
    const result = await readBody(source(["abc"]), 100);

    expect(result.ok && result.body instanceof Uint8Array).toBe(true);
  });

  it("refuse un JSON invalide (400)", async () => {
    const result = await readBody(source(["{"], { "content-type": "application/json" }), 100);

    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).toMatchObject({ status: 400, code: "INVALID_JSON" });
  });

  it("refuse dès l'en-tête Content-Length quand il dépasse la limite, sans lire le corps", async () => {
    let read = false;
    const spy: BodySource = {
      headers: { "content-length": "500" },
      async *[Symbol.asyncIterator]() {
        read = true;
        yield Buffer.from("x");
      },
    };

    const result = await readBody(spy, 100);

    expect(!result.ok && result.error).toMatchObject({
      status: 413,
      code: "PAYLOAD_TOO_LARGE",
      details: { limitBytes: 100 },
    });
    expect(read).toBe(false);
  });

  it("refuse un corps qui dépasse la limite en cours de lecture (413)", async () => {
    const result = await readBody(source(["x".repeat(60), "y".repeat(60)]), 100);

    expect(!result.ok && result.error.status).toBe(413);
  });

  it("accepte un corps exactement à la limite", async () => {
    expect((await readBody(source(["x".repeat(100)]), 100)).ok).toBe(true);
  });

  it("transforme une erreur de lecture (connexion coupée) en 400", async () => {
    const broken: BodySource = {
      headers: {},
      async *[Symbol.asyncIterator]() {
        yield Buffer.from("x");
        throw new Error("aborted");
      },
    };

    const result = await readBody(broken, 100);

    expect(!result.ok && result.error).toMatchObject({ status: 400, code: "BAD_REQUEST" });
  });
});