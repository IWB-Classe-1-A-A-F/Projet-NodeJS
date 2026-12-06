import { afterEach, describe, expect, it } from "vitest";
import {
  compilePattern,
  Route,
  RoutePatternError,
  Router,
  UrlGenerationError,
  type Handler,
} from "../../src/index.ts";

const ok: Handler = async () => ({ status: 200, headers: {}, body: null, format: "json" });

afterEach(() => Route.clear());

describe("motif : fin de chemin entière {nom*}", () => {
  const pattern = compilePattern("/files/{path*}");

  it("capture le reste du chemin, séparateurs compris, décodé", () => {
    expect(pattern.match("/files/a.png")).toEqual({ path: "a.png" });
    expect(pattern.match("/files/photos/2026/a%20b.png")).toEqual({ path: "photos/2026/a b.png" });
    expect(pattern.paramNames).toEqual(["path"]);
    expect(pattern.isStatic).toBe(false);
    expect(pattern.isCatchAll).toBe(true);
  });

  it("refuse un reste vide, un segment vide ou un encodage malformé", () => {
    expect(pattern.match("/files")).toBeNull();
    expect(pattern.match("/files/")).toBeNull();
    expect(pattern.match("/files/a//b")).toBeNull();
    expect(pattern.match("/files/%E0%A4%A")).toBeNull();
    expect(pattern.match("/other/a")).toBeNull();
  });

  it("garde les paramètres précédents", () => {
    expect(compilePattern("/u/{id}/files/{path*}").match("/u/7/files/a/b")).toEqual({
      id: "7",
      path: "a/b",
    });
  });

  it.each([
    ["/files/{path*}/more", /dernier segment/],
    ["/files/x{path*}", /segment entier/],
    ["/files/{path*}.png", /segment entier/],
    ["/files/{*}", /nom de paramètre invalide/],
    ["/{id}/{id*}", /en double/],
  ])("refuse le motif %s", (source, reason) => {
    expect(() => compilePattern(source)).toThrow(RoutePatternError);
    expect(() => compilePattern(source)).toThrow(reason);
  });
});

describe("motif : génération d'URL (format)", () => {
  it("renvoie un motif statique tel quel", () => {
    expect(compilePattern("/v1/status").format({})).toEqual({ ok: true, url: "/v1/status" });
    expect(compilePattern("/").format({})).toEqual({ ok: true, url: "/" });
  });

  it("encode chaque valeur dans un seul segment", () => {
    const pattern = compilePattern("/tags/{tag}");

    expect(pattern.format({ tag: "a/b?c d" })).toEqual({ ok: true, url: "/tags/a%2Fb%3Fc%20d" });
    expect(pattern.format({ tag: 12 })).toEqual({ ok: true, url: "/tags/12" });
    expect(pattern.match("/tags/a%2Fb%3Fc%20d")).toEqual({ tag: "a/b?c d" });
  });

  it("gère les suffixes et les paramètres multiples d'un segment", () => {
    expect(compilePattern("/files/{name}.json").format({ name: "a b" })).toEqual({
      ok: true,
      url: "/files/a%20b.json",
    });
    expect(compilePattern("/range/{from}-{to}").format({ from: 1, to: 2 })).toEqual({
      ok: true,
      url: "/range/1-2",
    });
  });

  it("garde les « / » d'un paramètre de fin de chemin et encode le reste", () => {
    const pattern = compilePattern("/files/{path*}");

    expect(pattern.format({ path: "photos/a b.png" })).toEqual({
      ok: true,
      url: "/files/photos/a%20b.png",
    });
    expect(pattern.format({ path: "a//b" })).toEqual({ ok: false, param: "path", reason: "vide" });
  });

  it("signale un paramètre manquant ou vide, y compris dans un segment composé", () => {
    expect(compilePattern("/u/{id}").format({})).toEqual({
      ok: false,
      param: "id",
      reason: "manquant",
    });
    expect(compilePattern("/u/{id}").format({ id: "" })).toEqual({
      ok: false,
      param: "id",
      reason: "vide",
    });
    expect(compilePattern("/r/{from}-{to}").format({ from: 1 })).toEqual({
      ok: false,
      param: "to",
      reason: "manquant",
    });
    expect(compilePattern("/f/{path*}").format({})).toEqual({
      ok: false,
      param: "path",
      reason: "manquant",
    });
  });

  it("ignore les propriétés héritées de Object.prototype", () => {
    expect(compilePattern("/x/{constructor}").format({})).toEqual({
      ok: false,
      param: "constructor",
      reason: "manquant",
    });
  });
});

describe("routeur : génération d'URL par nom de route", () => {
  it("génère l'URL avec la version par défaut", () => {
    const router = new Router();
    router.get("/journeys/{id}", ok).name("journeys.show");

    expect(router.url("journeys.show", { id: 7 })).toBe("/v1/journeys/7");
  });

  it("génère l'URL avec la version du groupe, le préfixe et le nom final", () => {
    const router = new Router();
    router.group({ version: "v2", prefix: "/api", namePrefix: "api." }, (api) => {
      api.get("/journeys/{id}/steps/{step}", ok).name("steps.show");
    });

    expect(router.url("api.steps.show", { id: "a b", step: 3 })).toBe(
      "/v2/api/journeys/a%20b/steps/3",
    );
  });

  it("génère une URL sans paramètres pour une route statique", () => {
    const router = new Router();
    router.get("/status", ok).name("status");

    expect(router.url("status")).toBe("/v1/status");
  });

  it("l'URL générée est résolue vers la même route", () => {
    const router = new Router();
    const route = router.get("/tags/{tag}", ok).name("tags.show");

    const url = router.url("tags.show", { tag: "a/b?c d" });

    expect(router.resolve("GET", url)).toEqual({
      kind: "found",
      route,
      params: { tag: "a/b?c d" },
    });
  });

  it("nomme la route inconnue", () => {
    expect(() => new Router().url("nope")).toThrow(UrlGenerationError);
    expect(() => new Router().url("nope")).toThrow(/route « nope » inconnue/);
  });

  it("nomme la route et le paramètre manquant ou vide", () => {
    const router = new Router();
    router.get("/journeys/{id}", ok).name("journeys.show");

    expect(() => router.url("journeys.show")).toThrow(
      /route « journeys.show » : paramètre « id » manquant/,
    );
    expect(() => router.url("journeys.show", { id: "" })).toThrow(
      /route « journeys.show » : paramètre « id » vide/,
    );
  });

  it("Route.url utilise le registre global", () => {
    Route.get("/journeys/{id}", ok).name("journeys.show");

    expect(Route.url("journeys.show", { id: 1 })).toBe("/v1/journeys/1");
    expect(Route.url("journeys.show", { id: 2 })).toBe("/v1/journeys/2");
  });
});

describe("routeur : routes de fin de chemin", () => {
  it("résout un chemin de n'importe quelle longueur", () => {
    const router = new Router();
    const files = router.get("/files/{path*}", ok);

    expect(router.resolve("GET", "/v1/files/a")).toEqual({
      kind: "found",
      route: files,
      params: { path: "a" },
    });
    expect(router.resolve("GET", "/files/a/b/c")).toEqual({
      kind: "found",
      route: files,
      params: { path: "a/b/c" },
    });
  });

  it("passe après les routes statiques et dynamiques", () => {
    const router = new Router();
    const catchAll = router.get("/files/{path*}", ok);
    const fixed = router.get("/files/index", ok);
    const dynamic = router.get("/files/{id}", ok);

    expect(router.resolve("GET", "/files/index")).toMatchObject({ route: fixed });
    expect(router.resolve("GET", "/files/7")).toMatchObject({ route: dynamic });
    expect(router.resolve("GET", "/files/a/b")).toMatchObject({ route: catchAll });
  });

  it("renvoie 405 avec Allow quand seule la méthode diffère", () => {
    const router = new Router();
    router.get("/files/{path*}", ok);

    expect(router.resolve("DELETE", "/files/a/b")).toEqual({
      kind: "method-not-allowed",
      allow: ["GET"],
    });
  });

  it("clear() vide aussi les routes de fin de chemin", () => {
    const router = new Router();
    router.get("/files/{path*}", ok);

    router.clear();

    expect(router.resolve("GET", "/files/a")).toEqual({ kind: "not-found" });
  });

  it("« {id} » et « {path*} » sont deux routes distinctes, « {a} » et « {b} » non", () => {
    const router = new Router();
    router.get("/files/{id}", ok);

    expect(() => router.get("/files/{path*}", ok)).not.toThrow();
    expect(() => router.get("/files/{other}", ok)).toThrow(/déjà déclarée/);
    expect(() => router.get("/files/{other*}", ok)).toThrow(/déjà déclarée/);
  });
});

describe("routeur : version par défaut", () => {
  it("une route sans version est enregistrée sous /v1", () => {
    const router = new Router();

    expect(router.get("/users", ok).pattern.source).toBe("/v1/users");
    expect(router.get("/", ok).pattern.source).toBe("/v1");
    expect(new Router({ defaultVersion: "v2" }).get("/users", ok).pattern.source).toBe(
      "/v2/users",
    );
  });

  it("/users et /v1/users désignent la même route, la racine aussi", () => {
    const router = new Router();
    const users = router.get("/users", ok);
    const root = router.get("/", ok);

    expect(router.resolve("GET", "/users")).toMatchObject({ route: users });
    expect(router.resolve("GET", "/v1/users")).toMatchObject({ route: users });
    expect(router.resolve("GET", "/")).toMatchObject({ route: root });
    expect(router.resolve("GET", "/v1")).toMatchObject({ route: root });
  });

  it("la version est toujours le premier segment, même après un préfixe", () => {
    const router = new Router();
    router.group({ prefix: "/api" }, (api) => {
      api.group({ version: "v2" }, (v2) => v2.get("/x", ok));
    });

    expect(router.resolve("GET", "/v2/api/x").kind).toBe("found");
  });

  it("refuse un chemin de route sans « / » initial", () => {
    expect(() => new Router().get("users", ok)).toThrow(RoutePatternError);
  });
});