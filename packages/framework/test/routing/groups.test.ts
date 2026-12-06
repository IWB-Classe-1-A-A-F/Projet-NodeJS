import { afterEach, describe, expect, it } from "vitest";
import {
  Route,
  RouteRegistrationError,
  Router,
  type Handler,
  type Middleware,
} from "../../src/index.ts";

const ok: Handler = async () => ({ status: 200, headers: {}, body: null, format: "json" });
const passthrough = (): Middleware => async (_ctx, next) => next();

const foundRoute = (router: Router, method: string, path: string) => {
  const result = router.resolve(method, path);
  if (result.kind !== "found") throw new Error(`route introuvable : ${method} ${path}`);
  return result.route;
};

describe("groupes : préfixe", () => {
  it("préfixe les routes du groupe", () => {
    const router = new Router();
    router.group({ prefix: "/api" }, (api) => {
      api.get("/journeys", ok);
      api.get("/", ok);
    });

    expect(router.resolve("GET", "/api/journeys").kind).toBe("found");
    expect(router.resolve("GET", "/api").kind).toBe("found");
    expect(router.resolve("GET", "/journeys").kind).toBe("not-found");
  });

  it("imbrique les préfixes et accepte un groupe sans option", () => {
    const router = new Router();
    router.group({ prefix: "/api" }, (api) => {
      api.group({ prefix: "/admin" }, (admin) => {
        admin.group({}, (inner) => inner.delete("/users/{id}", ok));
      });
    });

    expect(router.resolve("DELETE", "/api/admin/users/3")).toMatchObject({
      kind: "found",
      params: { id: "3" },
    });
  });

  it("déclare tous les verbes dans un groupe", () => {
    const router = new Router();
    router.group({ prefix: "/g" }, (group) => {
      group.get("/a", ok);
      group.post("/a", ok);
      group.put("/a", ok);
      group.patch("/a", ok);
      group.delete("/a", ok);
    });

    expect(router.all().map((route) => route.method)).toEqual([
      "GET",
      "POST",
      "PUT",
      "PATCH",
      "DELETE",
    ]);
  });

  it.each(["api", "/api/", "/"])("refuse le préfixe invalide %s", (prefix) => {
    expect(() => new Router().group({ prefix }, () => undefined)).toThrow(RouteRegistrationError);
    expect(() => new Router().group({ prefix }, () => undefined)).toThrow(/préfixe de groupe/);
  });

  it("détecte un doublon entre un groupe et le niveau racine", () => {
    const router = new Router();
    router.get("/api/x", ok);

    expect(() => router.group({ prefix: "/api" }, (api) => api.get("/x", ok))).toThrow(
      /déjà déclarée/,
    );
  });
});

describe("groupes : middlewares", () => {
  it("ordonne groupe externe, groupe interne, puis route", () => {
    const [outer, inner, own] = [passthrough(), passthrough(), passthrough()];
    const router = new Router();
    router.group({ middlewares: [outer] }, (a) => {
      a.group({ middlewares: [inner] }, (b) => {
        b.get("/x", ok).middleware(own);
      });
    });

    const { middlewares } = foundRoute(router, "GET", "/x");

    expect(middlewares).toHaveLength(3);
    expect(middlewares[0]).toBe(outer);
    expect(middlewares[1]).toBe(inner);
    expect(middlewares[2]).toBe(own);
  });

  it("une route hors groupe n'a aucun middleware, et la liste exposée est une copie", () => {
    const router = new Router();
    const route = router.get("/x", ok);

    (route.middlewares as Middleware[]).push(passthrough());

    expect(route.middlewares).toHaveLength(0);
  });

  it("les middlewares d'une route n'affectent pas les autres routes du groupe", () => {
    const router = new Router();
    router.group({ middlewares: [passthrough()] }, (group) => {
      group.get("/a", ok).middleware(passthrough());
      group.get("/b", ok);
    });

    expect(foundRoute(router, "GET", "/a").middlewares).toHaveLength(2);
    expect(foundRoute(router, "GET", "/b").middlewares).toHaveLength(1);
  });
});

describe("groupes : préfixe de nom", () => {
  it("concatène les préfixes de nom des groupes imbriqués", () => {
    const router = new Router();
    router.group({ namePrefix: "journeys." }, (journeys) => {
      journeys.get("/journeys", ok).name("index");
      journeys.group({ namePrefix: "steps." }, (steps) => {
        steps.get("/journeys/{id}/steps", ok).name("index");
      });
    });

       expect(router.named("journeys.index")?.pattern.source).toBe("/v1/journeys");
    expect(router.named("journeys.steps.index")?.pattern.source).toBe("/v1/journeys/{id}/steps");
    expect(foundRoute(router, "GET", "/journeys").routeName).toBe("journeys.index");
  });

  it("refuse un nom vide même avec un préfixe, et un doublon après préfixe", () => {
    const router = new Router();
    router.group({ namePrefix: "x." }, (group) => {
      expect(() => group.get("/a", ok).name("")).toThrow(/vide/);
      group.get("/b", ok).name("b");
      expect(() => group.get("/c", ok).name("b")).toThrow(/déjà utilisé/);
    });
  });
});

describe("versions", () => {
  it("v1 et v2 coexistent sur le même chemin et exposent leur version", () => {
    const router = new Router();
    router.group({ version: "v1" }, (v1) => v1.get("/journeys", ok));
    router.group({ version: "v2" }, (v2) => v2.get("/journeys", ok));

    expect(foundRoute(router, "GET", "/v1/journeys").version).toBe("v1");
    expect(foundRoute(router, "GET", "/v2/journeys").version).toBe("v2");
  });

  it("combine version et préfixe : /v2/api/...", () => {
    const router = new Router();
    router.group({ version: "v2", prefix: "/api" }, (group) => group.get("/", ok));

    expect(router.resolve("GET", "/v2/api").kind).toBe("found");
  });

  it("une route hors groupe versionné porte la version par défaut", () => {
    expect(new Router().get("/status", ok).version).toBe("v1");
    expect(new Router({ defaultVersion: "v2" }).get("/status", ok).version).toBe("v2");
  });

  it("un groupe non versionné dans un groupe versionné hérite de la version", () => {
    const router = new Router();
    router.group({ version: "v2" }, (v2) => {
      v2.group({ prefix: "/admin" }, (admin) => admin.get("/users", ok));
    });

    expect(foundRoute(router, "GET", "/v2/admin/users").version).toBe("v2");
  });

  it("refuse deux groupes versionnés imbriqués", () => {
    const router = new Router();

    expect(() =>
      router.group({ version: "v1" }, (v1) => v1.group({ version: "v2" }, () => undefined)),
    ).toThrow(/ne peut pas contenir/);
  });

  it.each(["1", "V1", "v1.2", "latest"])("refuse la version invalide %s", (version) => {
    expect(() => new Router().group({ version }, () => undefined)).toThrow(/version invalide/);
    expect(() => new Router({ defaultVersion: version })).toThrow(/version par défaut invalide/);
  });
});

describe("version par défaut : résolution sans préfixe", () => {
  it("résout /journeys dans la version par défaut", () => {
    const router = new Router();
    const v1 = (() => {
      let route: ReturnType<Router["get"]> | undefined;
      router.group({ version: "v1" }, (group) => {
        route = group.get("/journeys/{id}", ok);
      });
      return route;
    })();
    router.group({ version: "v2" }, (group) => group.get("/journeys/{id}", ok));

    expect(router.resolve("GET", "/journeys/4")).toEqual({
      kind: "found",
      route: v1,
      params: { id: "4" },
    });
  });

  it("suit la version par défaut configurée", () => {
    const router = new Router({ defaultVersion: "v2" });
    router.group({ version: "v1" }, (group) => group.get("/journeys", ok));
    router.group({ version: "v2" }, (group) => group.get("/journeys", ok));

    expect(foundRoute(router, "GET", "/journeys").version).toBe("v2");
  });
  it("une route sans version et la même route en v1 sont un doublon", () => {
    const router = new Router();
    router.get("/journeys", ok);

    expect(() => router.group({ version: "v1" }, (group) => group.get("/journeys", ok))).toThrow(
      /déjà déclarée/,
    );
  });

  it("renvoie not-found si ni le chemin ni sa version par défaut n'existent", () => {
    const router = new Router();
    router.group({ version: "v1" }, (group) => group.get("/journeys", ok));

    expect(router.resolve("GET", "/inconnu")).toEqual({ kind: "not-found" });
    expect(router.resolve("GET", "/")).toEqual({ kind: "not-found" });
  });

  it("405 : méthode refusée dans la version par défaut", () => {
    const router = new Router();
    router.group({ version: "v1" }, (group) => group.get("/journeys", ok));

    expect(router.resolve("POST", "/journeys")).toEqual({
      kind: "method-not-allowed",
      allow: ["GET"],
    });
  });

  it("405 : méthode refusée sur la route directe", () => {
    const router = new Router();
    router.get("/status", ok);

    expect(router.resolve("DELETE", "/status")).toEqual({
      kind: "method-not-allowed",
      allow: ["GET"],
    });
  });

  it("405 : fusionne les méthodes de la route directe et de la version par défaut", () => {
    const router = new Router();
    router.post("/x", ok);
    router.group({ version: "v1" }, (group) => group.get("/x", ok));

    expect(router.resolve("DELETE", "/x")).toEqual({
      kind: "method-not-allowed",
      allow: ["GET", "POST"],
    });
  });

  it("trouve la bonne méthode dans la version par défaut même si la route directe la refuse", () => {
    const router = new Router();
    router.post("/x", ok);
    router.group({ version: "v1" }, (group) => group.get("/x", ok));

    expect(foundRoute(router, "GET", "/x").version).toBe("v1");
  });
});

describe("Route : façade et groupes", () => {
  afterEach(() => Route.clear());

  it("déclare un groupe via le registre global", () => {
    Route.group({ prefix: "/api", version: "v1", namePrefix: "api." }, (api) => {
      api.get("/status", ok).name("status");
    });

    expect(Route.named("api.status")?.version).toBe("v1");
    expect(Route.resolve("GET", "/v1/api/status").kind).toBe("found");
    expect(Route.resolve("GET", "/api/status").kind).toBe("found");
  });
});