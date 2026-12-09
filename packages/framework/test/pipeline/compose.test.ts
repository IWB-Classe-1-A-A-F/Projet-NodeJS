import { describe, expect, it } from "vitest";
import { compose, type Context, type Handler, type Middleware, type Reply } from "../../src/index.ts";

const context: Context = {
  method: "GET",
  path: "/",
  params: {},
  query: new Map(),
  body: undefined,
  headers: {},
  ip: "127.0.0.1",
};

const reply = (status: number, body: unknown = null): Reply => ({
  status,
  headers: {},
  body,
  format: "json",
});

describe("compose : oignon", () => {
  it("sans middleware, appelle directement le contrôleur", async () => {
    const handler: Handler = async () => reply(200, "direct");

    const result = await compose([], handler)(context);

    expect(result.body).toBe("direct");
  });

  it("exécute les middlewares dans l'ordre à l'aller, en sens inverse au retour", async () => {
    const trace: string[] = [];
    const layer =
      (name: string): Middleware =>
      async (_ctx, next) => {
        trace.push(`${name}:avant`);
        const result = await next();
        trace.push(`${name}:après`);
        return result;
      };
    const handler: Handler = async () => {
      trace.push("contrôleur");
      return reply(200);
    };

    await compose([layer("A"), layer("B"), layer("C")], handler)(context);

    expect(trace).toEqual([
      "A:avant",
      "B:avant",
      "C:avant",
      "contrôleur",
      "C:après",
      "B:après",
      "A:après",
    ]);
  });

  it("un middleware peut modifier la réponse au retour", async () => {
    const addHeader: Middleware = async (_ctx, next) => {
      const inner = await next();
      return { ...inner, headers: { ...inner.headers, "x-after": "1" } };
    };

    const result = await compose([addHeader], async () => reply(200))(context);

    expect(result.headers["x-after"]).toBe("1");
  });

  it("un middleware peut interrompre la chaîne sans exception ni appel à next", async () => {
    let handled = false;
    let reached = false;
    const stop: Middleware = async () => reply(401);
    const never: Middleware = async (_ctx, next) => {
      reached = true;
      return next();
    };

    const result = await compose([stop, never], async () => {
      handled = true;
      return reply(200);
    })(context);

    expect(result.status).toBe(401);
    expect(reached).toBe(false);
    expect(handled).toBe(false);
  });

  it("next(ctx) transmet un contexte enrichi au reste de la chaîne", async () => {
    const seen: unknown[] = [];
    const login: Middleware = async (ctx, next) => next({ ...ctx, user: { id: "7", role: "user" } });
    const spy: Middleware = async (ctx, next) => {
      seen.push(ctx.user);
      return next();
    };

    await compose([login, spy], async (ctx) => {
      seen.push(ctx.user);
      return reply(200);
    })(context);

    expect(seen).toEqual([
      { id: "7", role: "user" },
      { id: "7", role: "user" },
    ]);
  });

  it("laisse remonter une exception levée après next", async () => {
    const failAfter: Middleware = async (_ctx, next) => {
      await next();
      throw new Error("après");
    };

    await expect(compose([failAfter], async () => reply(200))(context)).rejects.toThrow("après");
  });

  it("transforme un throw synchrone d'un middleware en rejet", async () => {
    const failing: Middleware = () => {
      throw new Error("sync");
    };

    await expect(compose([failing], async () => reply(200))(context)).rejects.toThrow("sync");
  });
});

describe("compose : réponse unique et promesses", () => {
  it("refuse un second appel à next sans réexécuter le reste de la chaîne", async () => {
    let calls = 0;
    const twice: Middleware = async (_ctx, next) => {
      await next();
      return next();
    };

    await expect(
      compose([twice], async () => {
        calls += 1;
        return reply(200);
      })(context),
    ).rejects.toThrow("next() appelé plusieurs fois");
    expect(calls).toBe(1);
  });

  it("ne laisse aucun rejet non géré quand un middleware ignore la promesse de next", async () => {
    const unhandled: unknown[] = [];
    const listener = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", listener);

    try {
      const ignoring: Middleware = async (_ctx, next) => {
        void next();
        return reply(202);
      };
      const exploding: Middleware = async () => {
        throw new Error("boom");
      };

      const result = await compose([ignoring, exploding], async () => reply(200))(context);
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(result.status).toBe(202);
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", listener);
    }
  });
});