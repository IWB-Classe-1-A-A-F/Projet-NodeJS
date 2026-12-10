import { brotliDecompressSync, gunzipSync, inflateSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  compose,
  compression,
  negotiateEncoding,
  rateLimit,
  requestLogger,
  type Context,
  type Middleware,
  type Reply,
} from "../../src/index.ts";

const context = (overrides: Partial<Context> = {}): Context => ({
  method: "GET",
  path: "/v1/journeys",
  params: {},
  query: new Map(),
  body: undefined,
  headers: {},
  ip: "10.0.0.1",
  ...overrides,
});

const ok: Reply = { status: 200, headers: {}, body: null, format: "json" };

const raw = (body: Reply["body"], headers: Record<string, string> = { "Content-Type": "application/json" }): Reply => ({
  status: 200,
  headers,
  body,
  format: "raw",
});

describe("limitation de débit", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const limiter = (max = 2, windowMs = 1000): ((ip?: string) => Promise<Reply>) => {
    const middleware = rateLimit({ rateLimitMax: max, rateLimitWindowMs: windowMs });
    return (ip = "10.0.0.1") => compose([middleware], async () => ok)(context({ ip }));
  };

  it("laisse passer jusqu'au maximum et indique le nombre restant", async () => {
    const send = limiter(2);
    expect((await send()).headers).toMatchObject({ "RateLimit-Limit": "2", "RateLimit-Remaining": "1" });
    expect((await send()).headers).toMatchObject({ "RateLimit-Remaining": "0" });
  });

  it("répond 429 avec Retry-After au-delà, sans appeler le contrôleur", async () => {
    let calls = 0;
    const middleware = rateLimit({ rateLimitMax: 1, rateLimitWindowMs: 30_000 });
    const send = (): Promise<Reply> =>
      compose([middleware], async () => {
        calls += 1;
        return ok;
      })(context());

    await send();
    vi.advanceTimersByTime(10_000);
    const reply = await send();

    expect(calls).toBe(1);
    expect(reply.status).toBe(429);
    expect(reply.headers).toMatchObject({ "Retry-After": "20", "RateLimit-Remaining": "0" });
    expect(reply.body).toEqual({
      error: { code: "TOO_MANY_REQUESTS", message: "Trop de requêtes, réessayez plus tard", details: { retryAfterSeconds: 20 } },
    });
  });

  it("fenêtre glissante : une requête redevient possible dès que la plus ancienne sort de la fenêtre", async () => {
    const send = limiter(2, 1000);
    await send();
    vi.advanceTimersByTime(600);
    await send();
    vi.advanceTimersByTime(399);
    expect((await send()).status).toBe(429);

    vi.advanceTimersByTime(2);
    expect((await send()).status).toBe(200);
    const blocked = await send();
    expect(blocked.status).toBe(429);
    expect(blocked.headers["Retry-After"]).toBe("1");
  });

  it("compte chaque adresse IP séparément", async () => {
    const send = limiter(1);
    expect((await send("1.1.1.1")).status).toBe(200);
    expect((await send("1.1.1.1")).status).toBe(429);
    expect((await send("2.2.2.2")).status).toBe(200);
  });

  it("une seule minuterie par IP, repoussée à chaque requête, qui s'efface à l'expiration", async () => {
    const send = limiter(5, 1000);
    await send("1.1.1.1");
    await send("1.1.1.1");
    await send("1.1.1.1");
    expect(vi.getTimerCount()).toBe(1);

    await send("2.2.2.2");
    expect(vi.getTimerCount()).toBe(2);

    vi.advanceTimersByTime(1000);
    expect(vi.getTimerCount()).toBe(0);
    expect((await send("1.1.1.1")).headers["RateLimit-Remaining"]).toBe("4");
  });
});

describe("journalisation", () => {
  it("écrit méthode, URL, statut, durée, IP, agent et nom de route", async () => {
    const lines: string[] = [];
    const ctx = context({
      query: new Map([["q", "alpes"]]),
      headers: { "user-agent": "curl/8", authorization: "Bearer secret" },
      route: { name: "v1.journeys.index", version: "v1" },
    });

    await compose([requestLogger((line) => lines.push(line))], async () => ({ ...ok, status: 201 }))(ctx);

    expect(lines).toHaveLength(1);
    const entry: unknown = JSON.parse(lines[0] ?? "");
    expect(entry).toMatchObject({
      method: "GET",
      url: "/v1/journeys?q=alpes",
      status: 201,
      ip: "10.0.0.1",
      userAgent: "curl/8",
      route: "v1.journeys.index",
    });
    expect(entry).toHaveProperty("durationMs", expect.any(Number));
    expect(lines[0]).not.toContain("secret");
  });

  it("sans route ni agent, écrit null ; une exception est journalisée en 500 puis relancée", async () => {
    const lines: string[] = [];
    const failing: Middleware = async () => {
      throw new Error("boom");
    };

    await expect(compose([requestLogger((line) => lines.push(line)), failing], async () => ok)(context())).rejects.toThrow(
      "boom",
    );

    expect(JSON.parse(lines[0] ?? "")).toMatchObject({ url: "/v1/journeys", status: 500, userAgent: null, route: null });
  });

  it("écrit sur la sortie standard par défaut", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    await compose([requestLogger()], async () => ok)(context());
    expect(log).toHaveBeenCalledTimes(1);
  });
});

describe("compression", () => {
  const big = JSON.stringify({ data: "x".repeat(2000) });

  const compress = (reply: Reply, acceptEncoding?: string, onCompressed?: (before: number, after: number) => void) =>
    compose([compression({ compressionMinBytes: 1024 }, onCompressed)], async () => reply)(
      context({ headers: acceptEncoding === undefined ? {} : { "accept-encoding": acceptEncoding } }),
    );

  it("négocie l'algorithme avec Accept-Encoding, q=0 compris", () => {
    expect(negotiateEncoding("gzip, deflate, br")).toBe("br");
    expect(negotiateEncoding("gzip;q=0.5, deflate")).toBe("gzip");
    expect(negotiateEncoding("br;q=0, GZIP")).toBe("gzip");
    expect(negotiateEncoding("deflate")).toBe("deflate");
    expect(negotiateEncoding("*")).toBe("br");
    expect(negotiateEncoding("*;q=0, deflate")).toBe("deflate");
    expect(negotiateEncoding("identity")).toBeUndefined();
    expect(negotiateEncoding("gzip;q=abc, ;;")).toBeUndefined();
    expect(negotiateEncoding(undefined)).toBeUndefined();
  });

  it.each([
    ["br", brotliDecompressSync],
    ["gzip", gunzipSync],
    ["deflate", inflateSync],
  ] as const)("compresse en %s et pose Content-Encoding et Vary", async (encoding, decompress) => {
    const sizes: number[] = [];
    const reply = await compress(raw(big, { "Content-Type": "application/json", "content-length": "9" }), encoding, (before, after) =>
      sizes.push(before, after),
    );

    expect(reply.headers).toEqual({ "Content-Type": "application/json", Vary: "Accept-Encoding", "Content-Encoding": encoding });
    expect(reply.body).toBeInstanceOf(Uint8Array);
    expect(decompress(reply.body instanceof Uint8Array ? reply.body : Buffer.alloc(0)).toString()).toBe(big);
    expect(sizes[0]).toBe(big.length);
    expect(sizes[1]).toBeLessThan(big.length);
  });

  it("compresse aussi un corps déjà en octets", async () => {
    const reply = await compress(raw(new TextEncoder().encode(big)), "gzip");
    expect(gunzipSync(reply.body instanceof Uint8Array ? reply.body : Buffer.alloc(0)).toString()).toBe(big);
  });

  it("ne compresse pas sous la taille minimale, mais pose quand même Vary", async () => {
    const reply = await compress(raw('{"a":1}', { "Content-Type": "application/json", Vary: "Origin" }), "gzip");
    expect(reply.body).toBe('{"a":1}');
    expect(reply.headers).toEqual({ "Content-Type": "application/json", Vary: "Origin, Accept-Encoding" });
  });

  it("ne touche ni au corps ni à Vary s'il contient déjà Accept-Encoding", async () => {
    const headers = { "Content-Type": "application/json", vary: "accept-encoding" };
    expect((await compress(raw(big, headers))).headers).toEqual(headers);
  });

  it("laisse passer sans compresser : client sans encodage, réponse non sérialisée, flux, déjà encodée, image", async () => {
    async function* stream(): AsyncGenerator<string> {
      yield big;
    }
    const cases: [Reply, string | undefined][] = [
      [raw(big), undefined],
      [{ ...ok, body: { data: big } }, "gzip"],
      [raw(stream()), "gzip"],
      [raw(big, { "Content-Type": "application/json", "Content-Encoding": "gzip" }), "gzip"],
      [raw("x".repeat(2000), { "Content-Type": "image/png" }), "gzip"],
      [raw("x".repeat(2000), {}), "gzip"],
    ];
    for (const [reply, accept] of cases) {
      const result = await compress(reply, accept);
      expect(result.body).toBe(reply.body);
      expect(result.headers["Vary"]).toBe("Accept-Encoding");
    }
  });

  it("COMPRESSION_MIN_BYTES à 0 ne compresse pas un corps vide", async () => {
    const reply = await compose([compression({ compressionMinBytes: 0 })], async () => raw(""))(
      context({ headers: { "accept-encoding": "gzip" } }),
    );
    expect(reply.body).toBe("");
  });
});
