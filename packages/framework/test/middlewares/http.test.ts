import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  authenticate,
  compose,
  compression,
  cors,
  createDispatcher,
  createMetrics,
  DEFAULT_SECURITY_HEADERS,
  rateLimit,
  requestLogger,
  requireRole,
  Router,
  securityHeaders,
  type Context,
  type Middleware,
  type Reply,
  type RequestBase,
} from "../../src/index.ts";

const context = (overrides: Partial<Context> = {}): Context => ({
  method: "GET",
  path: "/",
  params: {},
  query: new Map(),
  body: undefined,
  headers: {},
  ip: "127.0.0.1",
  ...overrides,
});

const ok = (headers: Record<string, string> = {}): Reply => ({ status: 200, headers, body: { ok: true }, format: "json" });

describe("CORS", () => {
  const enabled = cors({ corsEnabled: true, corsOrigins: ["https://app.example"] });

  it("ajoute l'origine autorisée et Vary: Origin à la réponse", async () => {
    const reply = await compose([enabled], async () => ok({ Vary: "Accept-Encoding" }))(
      context({ headers: { origin: "https://app.example" } }),
    );
    expect(reply.headers).toEqual({
      "Access-Control-Allow-Origin": "https://app.example",
      "Access-Control-Expose-Headers": "Retry-After, RateLimit-Limit, RateLimit-Remaining",
      Vary: "Accept-Encoding, Origin",
    });
  });

  it("répond à la pré-vérification sans atteindre le contrôleur", async () => {
    let reached = false;
    const reply = await compose([enabled], async () => {
      reached = true;
      return ok();
    })(context({ method: "OPTIONS", headers: { origin: "https://app.example", "access-control-request-method": "PATCH" } }));

    expect(reached).toBe(false);
    expect(reply.status).toBe(204);
    expect(reply.headers).toMatchObject({
      "Access-Control-Allow-Origin": "https://app.example",
      "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Authorization, Content-Type",
    });
  });

  it("refuse explicitement une origine non autorisée, pré-vérification comprise", async () => {
    for (const method of ["GET", "OPTIONS"]) {
      const reply = await compose([enabled], async () => ok())(
        context({ method, headers: { origin: "https://evil.example", "access-control-request-method": "GET" } }),
      );
      expect(reply.status).toBe(403);
      expect(reply.body).toEqual({ error: { code: "ORIGIN_NOT_ALLOWED", message: "Origine non autorisée" } });
    }
  });

  it("un OPTIONS sans Access-Control-Request-Method n'est pas une pré-vérification", async () => {
    const reply = await compose([enabled], async () => ok())(
      context({ method: "OPTIONS", headers: { origin: "https://app.example" } }),
    );
    expect(reply.status).toBe(200);
  });

  it("« * » autorise toute origine", async () => {
    const reply = await compose([cors({ corsEnabled: true, corsOrigins: ["*"] })], async () => ok())(
      context({ headers: { origin: "https://n-importe.example" } }),
    );
    expect(reply.headers["Access-Control-Allow-Origin"]).toBe("*");
  });

  it("désactivé, ou sans en-tête Origin : ne change rien", async () => {
    const disabled = cors({ corsEnabled: false, corsOrigins: [] });
    expect((await compose([disabled], async () => ok())(context({ headers: { origin: "https://x.example" } }))).headers).toEqual(
      {},
    );
    expect((await compose([enabled], async () => ok())(context())).headers).toEqual({});
  });
});

describe("en-têtes de sécurité", () => {
  it("ajoute les en-têtes configurés sans écraser ceux du contrôleur", async () => {
    const middleware = securityHeaders({ securityHeaders: { "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer" } });
    const reply = await compose([middleware], async () => ok({ "referrer-policy": "origin" }))(context());
    expect(reply.headers).toEqual({ "referrer-policy": "origin", "X-Frame-Options": "DENY" });
  });
});

describe("métriques", () => {
  it("compte les requêtes, les statuts, les 429, les durées et l'effet de la compression", async () => {
    const metrics = createMetrics();
    expect(metrics.snapshot()).toMatchObject({
      requests: { total: 0, byStatus: {}, rateLimited: 0 },
      durationMs: { average: 0, max: 0 },
      compression: { responses: 0, savedPercent: 0 },
    });

    const answer = (status: number) => compose([metrics.middleware], async () => ({ ...ok(), status }))(context());
    await answer(200);
    await answer(429);
    await answer(200);
    await expect(
      compose([metrics.middleware, async () => Promise.reject(new Error("x"))], async () => ok())(context()),
    ).rejects.toThrow("x");
    metrics.recordCompression(1000, 250);

    const snapshot = metrics.snapshot();
    expect(snapshot.requests).toEqual({ total: 4, byStatus: { 200: 2, 429: 1, 500: 1 }, rateLimited: 1 });
    expect(snapshot.compression).toEqual({ responses: 1, bytesBefore: 1000, bytesAfter: 250, savedPercent: 75 });
    expect(snapshot.durationMs.max).toBeGreaterThanOrEqual(snapshot.durationMs.average);
    expect(snapshot.uptimeSeconds).toBeGreaterThanOrEqual(0);
  });
});

describe("pile complète derrière le dispatcher", () => {
  const request = (overrides: Partial<RequestBase> = {}): RequestBase => ({
    method: "GET",
    path: "/v1/journeys",
    query: new Map(),
    body: undefined,
    headers: {},
    ip: "127.0.0.1",
    ...overrides,
  });

  const dispatcher = () => {
    const router = new Router();
    router.get("/journeys", async () => ({ status: 200, headers: {}, body: { data: "x".repeat(4000) }, format: "json" }));
    router.get("/admin", async () => ok()).middleware(requireRole("admin"));
    const metrics = createMetrics();
    const globals: Middleware[] = [
      securityHeaders({ securityHeaders: DEFAULT_SECURITY_HEADERS }),
      metrics.middleware,
      requestLogger(() => undefined),
      cors({ corsEnabled: true, corsOrigins: ["https://app.example"] }),
      rateLimit({ rateLimitMax: 100, rateLimitWindowMs: 60_000 }),
      authenticate("s".repeat(40)),
      compression({ compressionMinBytes: 1024 }, metrics.recordCompression),
    ];
    return { dispatch: createDispatcher({ router, production: true, middlewares: globals }), metrics };
  };

  it("une réponse du contrôleur est compressée et porte les en-têtes de sécurité", async () => {
    const { dispatch, metrics } = dispatcher();
    const reply = await dispatch(request({ headers: { "accept-encoding": "gzip" } }));

    expect(reply.headers).toMatchObject({ ...DEFAULT_SECURITY_HEADERS, "Content-Encoding": "gzip", Vary: "Accept-Encoding" });
    const body = reply.body instanceof Uint8Array ? reply.body : Buffer.alloc(0);
    expect(JSON.parse(gunzipSync(body).toString())).toEqual({ data: "x".repeat(4000) });
    expect(metrics.snapshot().compression.responses).toBe(1);
  });

  it("les erreurs du routeur et des middlewares gardent le format unique et les en-têtes de sécurité", async () => {
    const { dispatch } = dispatcher();
    const notFound = await dispatch(request({ path: "/nope" }));
    const preflight = await dispatch(
      request({ method: "OPTIONS", path: "/nope", headers: { origin: "https://app.example", "access-control-request-method": "GET" } }),
    );
    const unauthorized = await dispatch(request({ path: "/v1/admin", headers: { authorization: "Bearer faux" } }));
    const anonymous = await dispatch(request({ path: "/v1/admin" }));

    expect(notFound.status).toBe(404);
    expect(preflight.status).toBe(204);
    expect(unauthorized.status).toBe(401);
    expect(anonymous.status).toBe(401);
    for (const reply of [notFound, preflight, unauthorized, anonymous]) {
      expect(reply.headers).toMatchObject(DEFAULT_SECURITY_HEADERS);
    }
    expect(JSON.parse(String(unauthorized.body))).toEqual({ error: { code: "UNAUTHENTICATED", message: "Jeton invalide" } });
  });
});
