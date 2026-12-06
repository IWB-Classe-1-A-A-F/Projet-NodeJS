import { describe, expect, it } from "vitest";
import {
  createDispatcher,
  HttpError,
  Router,
  type Context,
  type Handler,
  type Middleware,
  type Reply,
  type RequestBase,
} from "../../src/index.ts";

const request = (overrides: Partial<RequestBase> = {}): RequestBase => ({
  method: "GET",
  path: "/",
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

const ok: Handler = async () => reply(200, "ok");
const parsed = (response: Reply): unknown => JSON.parse(String(response.body));

describe("dispatcher : contexte transmis", () => {
  it("transmet les paramètres, la requête et la route résolue (nom et version)", async () => {
    const router = new Router();
    let seen: Context | undefined;
    router
      .get("/journeys/{id}", async (ctx) => {
        seen = ctx;
        return reply(200);
      })
      .name("journeys.show");
    const dispatch = createDispatcher({ router, production: true });

    const result = await dispatch(request({ path: "/v1/journeys/7", query: new Map([["q", "x"]]) }));

    expect(result.status).toBe(200);
    expect(seen?.params).toEqual({ id: "7" });
    expect(seen?.query.get("q")).toBe("x");
    expect(seen?.route).toEqual({ name: "journeys.show", version: "v1" });
  });

  it("une route sans nom n'expose que sa version ; /users est servi en v1 par défaut", async () => {
    const router = new Router();
    let seen: Context | undefined;
    router.get("/users", async (ctx) => {
      seen = ctx;
      return reply(200);
    });
    const dispatch = createDispatcher({ router, production: true });

    await dispatch(request({ path: "/users" }));

    expect(seen?.route).toEqual({ version: "v1" });
    expect(seen?.path).toBe("/users");
  });
});

describe("dispatcher : ordre global → groupe → route", () => {
  it("exécute les middlewares dans l'ordre exigé, en oignon", async () => {
    const trace: string[] = [];
    const layer =
      (name: string): Middleware =>
      async (_ctx, next) => {
        trace.push(`${name}:avant`);
        const result = await next();
        trace.push(`${name}:après`);
        return result;
      };
    const router = new Router();
    router.group({ middlewares: [layer("groupe-externe")] }, (outer) => {
      outer.group({ middlewares: [layer("groupe-interne")] }, (inner) => {
        inner
          .get("/x", async () => {
            trace.push("contrôleur");
            return reply(200);
          })
          .middleware(layer("route"));
      });
    });
    const dispatch = createDispatcher({
      router,
      middlewares: [layer("global-1"), layer("global-2")],
      production: true,
    });

    await dispatch(request({ path: "/x" }));

    expect(trace).toEqual([
      "global-1:avant",
      "global-2:avant",
      "groupe-externe:avant",
      "groupe-interne:avant",
      "route:avant",
      "contrôleur",
      "route:après",
      "groupe-interne:après",
      "groupe-externe:après",
      "global-2:après",
      "global-1:après",
    ]);
  });

  it("un middleware peut interrompre la chaîne : le contrôleur n'est pas appelé", async () => {
    let handled = false;
    const router = new Router();
    router
      .get("/x", async () => {
        handled = true;
        return reply(200);
      })
      .middleware(async () => reply(401));
    const dispatch = createDispatcher({ router, production: true });

    const result = await dispatch(request({ path: "/x" }));

    expect(result.status).toBe(401);
    expect(handled).toBe(false);
  });
});

describe("dispatcher : 404 et 405 normalisés", () => {
  it("404 au format d'erreur unique, vu par les middlewares globaux sans route résolue", async () => {
    let seen: Context | undefined;
    let status: number | undefined;
    const observe: Middleware = async (ctx, next) => {
      seen = ctx;
      const result = await next();
      status = result.status;
      return result;
    };
    const dispatch = createDispatcher({ router: new Router(), middlewares: [observe], production: true });

    const result = await dispatch(request({ path: "/inconnu" }));

    expect(result.status).toBe(404);
    expect(parsed(result)).toEqual({ error: { code: "NOT_FOUND", message: "Ressource introuvable" } });    expect(status).toBe(404);
    expect(seen?.route).toBeUndefined();
    expect(seen?.params).toEqual({});
  });

  it("405 avec l'en-tête Allow et le même format d'erreur", async () => {
    const router = new Router();
    router.post("/journeys", ok);
    router.get("/journeys", ok);
    const dispatch = createDispatcher({ router, production: true });

    const result = await dispatch(request({ method: "DELETE", path: "/journeys" }));

    expect(result.status).toBe(405);

    expect(result.headers).toEqual({ Allow: "GET, POST", "Content-Type": "application/json; charset=utf-8" });
    expect(parsed(result)).toEqual({
      error: {
        code: "METHOD_NOT_ALLOWED",
        message: "Méthode non autorisée",
        details: { allow: ["GET", "POST"] },
      },
    });
  });

  it("un middleware global peut répondre à une requête sans route (pré-vérification CORS)", async () => {
    const preflight: Middleware = async (ctx, next) =>
      ctx.method === "OPTIONS" ? reply(204) : next();
    const router = new Router();
    router.get("/journeys", ok);
    const dispatch = createDispatcher({ router, middlewares: [preflight], production: true });

    const result = await dispatch(request({ method: "OPTIONS", path: "/journeys" }));

    expect(result.status).toBe(204);
  });
});

describe("dispatcher : capture des erreurs", () => {
  it("rattrape une exception levée après next par un middleware", async () => {
    const router = new Router();
    router.get("/x", ok).middleware(async (_ctx, next) => {
      await next();
      throw new Error("mot de passe pg incorrect");
    });
    const dispatch = createDispatcher({ router, production: true });

    const result = await dispatch(request({ path: "/x" }));

    expect(result.status).toBe(500);
    expect(JSON.stringify(result.body)).not.toContain("pg");

    expect(parsed(result)).toEqual({
      error: { code: "INTERNAL_ERROR", message: "Erreur interne du serveur" },
    });
  });

  it("respecte le statut d'une HttpError levée après next", async () => {
    const router = new Router();
    router.get("/x", ok).middleware(async (_ctx, next) => {
      await next();
      throw new HttpError(403, "FORBIDDEN", "Interdit");
    });
    const dispatch = createDispatcher({ router, production: true });

    expect((await dispatch(request({ path: "/x" }))).status).toBe(403);
  });

  it("rattrape une exception d'un middleware global levée avant next", async () => {
    const dispatch = createDispatcher({
      router: new Router(),
      middlewares: [
        async () => {
          throw new Error("avant");
        },
      ],
      production: true,
    });

    expect((await dispatch(request())).status).toBe(500);
  });

  it("convertit l'erreur d'un contrôleur en réponse que les middlewares voient passer", async () => {
    let status: number | undefined;
    const observe: Middleware = async (_ctx, next) => {
      const result = await next();
      status = result.status;
      return result;
    };
    const router = new Router();
    router.get("/x", async () => {
      throw new HttpError(409, "CONFLICT", "Conflit");
    });
    const dispatch = createDispatcher({ router, middlewares: [observe], production: true });

    const result = await dispatch(request({ path: "/x" }));

    expect(result.status).toBe(409);
    expect(status).toBe(409);
  });

  it("capture une erreur synchrone et un rejet asynchrone d'un contrôleur", async () => {
    const sync: Handler = () => {
      throw new Error("sync");
    };
    const rejected: Handler = () => Promise.reject(new Error("async"));
    const router = new Router();
    router.get("/sync", sync);
    router.get("/async", rejected);
    const dispatch = createDispatcher({ router, production: true });

    expect((await dispatch(request({ path: "/sync" }))).status).toBe(500);
    expect((await dispatch(request({ path: "/async" }))).status).toBe(500);
  });

  it("hors production, expose le message d'erreur ; en production, jamais", async () => {
    const router = new Router();
    router.get("/x", async () => {
      throw new Error("détail technique");
    });

    const development = await createDispatcher({ router, production: false })(request({ path: "/x" }));
    const production = await createDispatcher({ router, production: true })(request({ path: "/x" }));

    expect(JSON.stringify(development.body)).toContain("détail technique");
    expect(JSON.stringify(production.body)).not.toContain("détail technique");
  });
});

describe("dispatcher : réponse unique", () => {
  it("un second appel à next produit une erreur sans réexécuter le contrôleur", async () => {
    let calls = 0;
    const router = new Router();
    router
      .get("/x", async () => {
        calls += 1;
        return reply(200);
      })
      .middleware(async (_ctx, next) => {
        await next();
        return next();
      });
    const dispatch = createDispatcher({ router, production: true });

    const result = await dispatch(request({ path: "/x" }));

    expect(result.status).toBe(500);
    expect(calls).toBe(1);
  });
});
describe("dispatcher : formats de réponse", () => {
  it("sérialise en JSON par défaut et pose le Content-Type", async () => {
    const router = new Router();
    router.get("/x", async () => reply(200, { ok: true }));
    const dispatch = createDispatcher({ router, production: true });

    const result = await dispatch(request({ path: "/x" }));

    expect(result.body).toBe('{"ok":true}');
    expect(result.headers["Content-Type"]).toBe("application/json; charset=utf-8");
  });

  it("sert le format demandé par le contrôleur (html, text, xml)", async () => {
    const router = new Router();
    router.get("/page", async () => ({ ...reply(200, "<p>x</p>"), format: "html" }));
    router.get("/note", async () => ({ ...reply(200, "salut"), format: "text" }));
    router.get("/data", async () => ({ ...reply(200, { a: 1 }), format: "xml" }));
    const dispatch = createDispatcher({ router, production: true });

    expect((await dispatch(request({ path: "/page" }))).headers["Content-Type"]).toBe(
      "text/html; charset=utf-8",
    );
    expect((await dispatch(request({ path: "/note" }))).body).toBe("salut");
    expect(String((await dispatch(request({ path: "/data" }))).body)).toContain("<a>1</a>");
  });

  it("accepte un format fourni par l'application", async () => {
    const router = new Router();
    router.get("/export", async () => ({ ...reply(200, ["a", "b"]), format: "csv" }));
    const dispatch = createDispatcher({
      router,
      production: true,
      serializers: {
        csv: (body) => ({
          contentType: "text/csv",
          body: Array.isArray(body) ? body.join(",") : "",
        }),
      },
    });

    const result = await dispatch(request({ path: "/export" }));

    expect(result.body).toBe("a,b");
    expect(result.headers["Content-Type"]).toBe("text/csv");
  });

  it("les middlewares voient la réponse déjà sérialisée au retour", async () => {
    let seen: unknown;
    const observe: Middleware = async (_ctx, next) => {
      const result = await next();
      seen = result.body;
      return result;
    };
    const router = new Router();
    router.get("/x", async () => reply(200, { ok: true }));
    const dispatch = createDispatcher({ router, middlewares: [observe], production: true });

    await dispatch(request({ path: "/x" }));

    expect(seen).toBe('{"ok":true}');
  });

  it("sérialise aussi la réponse d'un middleware qui court-circuite la chaîne", async () => {
    const dispatch = createDispatcher({
      router: new Router(),
      middlewares: [async () => reply(429, { error: { code: "TOO_MANY_REQUESTS" } })],
      production: true,
    });

    const result = await dispatch(request());

    expect(result.status).toBe(429);
    expect(parsed(result)).toEqual({ error: { code: "TOO_MANY_REQUESTS" } });
  });

  it("n'envoie pas de corps pour un 204", async () => {
    const router = new Router();
    router.delete("/x", async () => reply(204));
    const dispatch = createDispatcher({ router, production: true });

    const result = await dispatch(request({ method: "DELETE", path: "/x" }));

    expect(result.status).toBe(204);
    expect(result.body).toBe("");
  });

  it("transforme un échec de sérialisation en erreur 500 générique", async () => {
    const circular: Record<string, unknown> = {};
    circular["self"] = circular;
    const router = new Router();
    router.get("/loop", async () => reply(200, circular));
    router.get("/unknown", async () => ({ ...reply(200, "x"), format: "yaml" }));
    router.get("/bigint", async () => reply(200, { n: 1n }));
    const dispatch = createDispatcher({ router, production: true });

    for (const path of ["/loop", "/unknown", "/bigint"]) {
      const result = await dispatch(request({ path }));

      expect(result.status).toBe(500);
      expect(parsed(result)).toEqual({
        error: { code: "INTERNAL_ERROR", message: "Erreur interne du serveur" },
      });
    }
  });

  it("une réponse de middleware non sérialisable devient aussi une erreur 500", async () => {
    const circular: Record<string, unknown> = {};
    circular["self"] = circular;
    const dispatch = createDispatcher({
      router: new Router(),
      middlewares: [async () => reply(200, circular)],
      production: true,
    });

    expect((await dispatch(request())).status).toBe(500);
  });
});