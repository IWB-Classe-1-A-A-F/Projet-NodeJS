import { describe, expect, expectTypeOf, it } from "vitest";
import { HttpError } from "../src/index.ts";
import type {
  AppConfig,
  Context,
  FieldError,
  Handler,
  Middleware,
  ParseResult,
  Reply,
  Schema,
} from "../src/index.ts";

const makeContext = (overrides: Partial<Context> = {}): Context => ({
  method: "GET",
  path: "/",
  params: {},
  query: new Map(),
  body: undefined,
  headers: {},
  ip: "127.0.0.1",
  ...overrides,
});

const reply = (status: number, body: unknown = null): Reply => ({
  status,
  headers: {},
  body,
  format: "json",
});

describe("contrats : Middleware", () => {
  it("peut court-circuiter sans appeler next", async () => {
    const deny: Middleware = async () => reply(401);
    let called = false;

    const result = await deny(makeContext(), async () => {
      called = true;
      return reply(200);
    });

    expect(result.status).toBe(401);
    expect(called).toBe(false);
  });

  it("peut enrichir la réponse de next", async () => {
    const addHeader: Middleware = async (_ctx, next) => {
      const inner = await next();
      return { ...inner, headers: { ...inner.headers, "x-test": "1" } };
    };

    const result = await addHeader(makeContext(), async () => reply(200, { ok: true }));

    expect(result.headers["x-test"]).toBe("1");
    expect(result.body).toEqual({ ok: true });
  });
});

describe("contrats : Handler", () => {
  it("reçoit des paramètres et un corps typés", async () => {
    const handler: Handler<{ id: string }, { name: string }> = async (ctx) => {
      expectTypeOf(ctx.params.id).toEqualTypeOf<string>();
      expectTypeOf(ctx.body.name).toEqualTypeOf<string>();
      return reply(200, `${ctx.params.id}:${ctx.body.name}`);
    };

    const result = await handler({
      ...makeContext(),
      params: { id: "7" },
      body: { name: "Lisbonne" },
    });

    expect(result.body).toBe("7:Lisbonne");
  });

  it("Context expose l'utilisateur et la route de façon optionnelle", () => {
    const ctx = makeContext({
      user: { id: "u1", role: "admin" },
      route: { name: "journeys.show", version: "v1" },
    });

    expect(ctx.user?.role).toBe("admin");
    expect(ctx.route?.version).toBe("v1");
    expect(makeContext().user).toBeUndefined();
  });
});

describe("contrats : Schema", () => {
  const positiveInt: Schema<number> = {
    parse(input: unknown): ParseResult<number> {
      return typeof input === "number" && Number.isInteger(input) && input > 0
        ? { ok: true, value: input }
        : { ok: false, errors: [{ field: "value", message: "entier positif attendu" }] };
    },
  };

  it("renvoie la valeur typée quand l'entrée est valide", () => {
    const result = positiveInt.parse(3);

    expect(result).toEqual({ ok: true, value: 3 });
    if (result.ok) expectTypeOf(result.value).toEqualTypeOf<number>();
  });

  it("renvoie des erreurs champ par champ sinon", () => {
    const result = positiveInt.parse("x");

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expectTypeOf(result.errors).toEqualTypeOf<readonly FieldError[]>();
      expect(result.errors[0]).toEqual({ field: "value", message: "entier positif attendu" });
    }
  });
});

describe("contrats : HttpError et AppConfig", () => {
  it("HttpError est exportée depuis le point d'entrée du framework", () => {
    const error = new HttpError(403, "FORBIDDEN", "Interdit");

    expect(error).toBeInstanceOf(Error);
    expect(error.status).toBe(403);
    expect(error.code).toBe("FORBIDDEN");
  });

  it("AppConfig décrit toutes les clés de configuration", () => {
      const config: AppConfig = {
        apiDefaultVersion: "v1",
        nodeEnv: "test",
        host: "127.0.0.1",
        port: 8000,
        databaseUrl: "postgres://u:p@localhost:5432/db",
        jwtSecret: "secret",
        jwtTtlSeconds: 3600,
        bcryptCost: 4,
        corsEnabled: false,
        corsOrigins: [],
        uploadDir: "./uploads",
        uploadMaxBytes: 1024,
        uploadAllowedTypes: ["image/png"],
        rateLimitMax: 100,
        rateLimitWindowMs: 60_000,
        compressionMinBytes: 1024,
        bodyLimitBytes: 1_048_576,
        securityHeaders: { "x-content-type-options": "nosniff" },
    };

    expect(config.port).toBe(8000);
    expectTypeOf(config.corsOrigins).toEqualTypeOf<readonly string[]>();
  });
});