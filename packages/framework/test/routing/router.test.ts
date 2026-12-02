import { afterEach, describe, expect, it } from "vitest";
import {
  Route,
  RoutePatternError,
  RouteRegistrationError,
  Router,
  type Handler,
} from "../../src/index.ts";

const ok: Handler = async () => ({ status: 200, headers: {}, body: null, format: "json" });

describe("Router : déclaration", () => {
  it("déclare une route par verbe, en majuscules", () => {
    const router = new Router();

    router.get("/a", ok);
    router.post("/a", ok);
    router.put("/a", ok);
    router.patch("/a", ok);
    router.delete("/a", ok);

    expect(router.all().map((route) => route.method)).toEqual([
      "GET",
      "POST",
      "PUT",
      "PATCH",
      "DELETE",
    ]);
  });

  it("all() renvoie une copie : la modifier ne change pas le registre", () => {
    const router = new Router();
    router.get("/a", ok);

    const copy = router.all() as unknown[];
    copy.length = 0;

    expect(router.all()).toHaveLength(1);
  });

  it("propage l'erreur d'un motif invalide", () => {
    expect(() => new Router().get("sans-slash", ok)).toThrow(RoutePatternError);
  });

  it("refuse deux fois la même route, même avec des noms de paramètres différents", () => {
    const router = new Router();
    router.get("/users/{id}", ok);

    expect(() => router.get("/users/{id}", ok)).toThrow(RouteRegistrationError);
    expect(() => router.get("/users/{userId}", ok)).toThrow(/déjà déclarée/);
    expect(() => router.post("/users/{id}", ok)).not.toThrow();
  });
});

describe("Router : noms de routes", () => {
  it("nomme une route de façon chaînée et la retrouve par son nom", () => {
    const router = new Router();

    const route = router.get("/journeys/{id}", ok).name("journeys.show");

    expect(route.routeName).toBe("journeys.show");
    expect(router.named("journeys.show")).toBe(route);
    expect(router.named("inconnu")).toBeUndefined();
  });

  it("une route sans nom a un routeName indéfini", () => {
    expect(new Router().get("/a", ok).routeName).toBeUndefined();
  });

  it("refuse un nom déjà utilisé", () => {
    const router = new Router();
    router.get("/a", ok).name("x");

    expect(() => router.get("/b", ok).name("x")).toThrow(/déjà utilisé/);
  });

  it("refuse un nom vide", () => {
    expect(() => new Router().get("/a", ok).name("")).toThrow(/vide/);
  });

  it("refuse de renommer une route déjà nommée", () => {
    const route = new Router().get("/a", ok).name("x");

    expect(() => route.name("y")).toThrow(/porte déjà le nom/);
    expect(route.routeName).toBe("x");
  });
});

describe("Router : résolution", () => {
  it("résout une route statique", () => {
    const router = new Router();
    const route = router.get("/journeys", ok);

    expect(router.resolve("GET", "/journeys")).toEqual({ kind: "found", route, params: {} });
  });

  it("résout une route dynamique avec ses paramètres", () => {
    const router = new Router();
    const route = router.get("/journeys/{id}", ok);

    expect(router.resolve("GET", "/journeys/7")).toEqual({
      kind: "found",
      route,
      params: { id: "7" },
    });
  });

  it("la méthode est insensible à la casse", () => {
    const router = new Router();
    router.get("/a", ok);

    expect(router.resolve("get", "/a").kind).toBe("found");
  });

  it("la route statique l'emporte sur la route dynamique", () => {
    const router = new Router();
    const fixed = router.get("/journeys/new", ok);
    router.get("/journeys/{id}", ok);

    expect(router.resolve("GET", "/journeys/new")).toEqual({
      kind: "found",
      route: fixed,
      params: {},
    });
  });

  it("retombe sur la route dynamique si la statique n'a pas la bonne méthode", () => {
    const router = new Router();
    router.post("/x/new", ok);
    const dynamic = router.get("/x/{id}", ok);

    expect(router.resolve("GET", "/x/new")).toEqual({
      kind: "found",
      route: dynamic,
      params: { id: "new" },
    });
  });

  it("parmi les routes dynamiques, la première déclarée l'emporte", () => {
    const router = new Router();
    const json = router.get("/files/{name}.json", ok);
    router.get("/files/{id}", ok);

    expect(router.resolve("GET", "/files/a.json")).toEqual({
      kind: "found",
      route: json,
      params: { name: "a" },
    });
  });

  it("ignore les routes dynamiques qui ne correspondent pas", () => {
    const router = new Router();
    router.get("/files/{name}.json", ok);
    const other = router.get("/files/{id}", ok);

    expect(router.resolve("GET", "/files/abc")).toEqual({
      kind: "found",
      route: other,
      params: { id: "abc" },
    });
  });

  it("renvoie not-found quand aucune route ne correspond", () => {
    const router = new Router();
    router.get("/a/{id}", ok);

    expect(router.resolve("GET", "/inconnu")).toEqual({ kind: "not-found" });
    expect(router.resolve("GET", "/a/1/2")).toEqual({ kind: "not-found" });
    expect(router.resolve("GET", "/")).toEqual({ kind: "not-found" });
    expect(router.resolve("GET", "")).toEqual({ kind: "not-found" });
  });

  it("renvoie method-not-allowed avec les méthodes permises, triées (statique)", () => {
    const router = new Router();
    router.post("/journeys", ok);
    router.get("/journeys", ok);

    expect(router.resolve("DELETE", "/journeys")).toEqual({
      kind: "method-not-allowed",
      allow: ["GET", "POST"],
    });
  });

  it("renvoie method-not-allowed pour une route dynamique", () => {
    const router = new Router();
    router.get("/journeys/{id}", ok);
    router.put("/journeys/{id}", ok);

    expect(router.resolve("POST", "/journeys/7")).toEqual({
      kind: "method-not-allowed",
      allow: ["GET", "PUT"],
    });
  });

  it("combine les méthodes statiques et dynamiques dans Allow", () => {
    const router = new Router();
    router.post("/x/new", ok);
    router.get("/x/{id}", ok);

    expect(router.resolve("DELETE", "/x/new")).toEqual({
      kind: "method-not-allowed",
      allow: ["GET", "POST"],
    });
  });

  it("continue après une route dynamique de mauvaise méthode", () => {
    const router = new Router();
    router.get("/u/{id}", ok);
    const post = router.post("/u/{name}", ok);

    expect(router.resolve("POST", "/u/1")).toEqual({
      kind: "found",
      route: post,
      params: { name: "1" },
    });
  });
});

describe("Router : vidage", () => {
  it("clear() vide les routes, les noms et les tables de résolution", () => {
    const router = new Router();
    router.get("/a", ok).name("a");
    router.get("/b/{id}", ok);

    router.clear();

    expect(router.all()).toEqual([]);
    expect(router.named("a")).toBeUndefined();
    expect(router.resolve("GET", "/a")).toEqual({ kind: "not-found" });
    expect(router.resolve("GET", "/b/1")).toEqual({ kind: "not-found" });
    expect(() => router.get("/a", ok).name("a")).not.toThrow();
  });
});

describe("Route : façade statique", () => {
  afterEach(() => Route.clear());

  it("déclare, nomme et résout via le registre global", () => {
    const show = Route.get("/journeys/{id}", ok).name("journeys.show");
    Route.post("/journeys", ok);
    Route.put("/journeys/{id}", ok);
    Route.patch("/journeys/{id}/steps", ok);
    Route.delete("/journeys/{id}", ok);

    expect(Route.all()).toHaveLength(5);
    expect(Route.named("journeys.show")).toBe(show);
    expect(Route.resolve("GET", "/journeys/3")).toEqual({
      kind: "found",
      route: show,
      params: { id: "3" },
    });
  });

  it("clear() remet le registre global à zéro", () => {
    Route.get("/a", ok);

    Route.clear();

    expect(Route.all()).toEqual([]);
    expect(Route.resolve("GET", "/a")).toEqual({ kind: "not-found" });
  });
});