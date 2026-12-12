import { describe, expect, it } from "vitest";
import { appRouter, Router, RouteRegistrationError, type Handler } from "../../src/index.ts";

const ok: Handler = async () => ({ status: 200, headers: {}, body: null, format: "json" });

describe("Router.setDefaultVersion", () => {
  it("range les routes déclarées ensuite sous la nouvelle version", () => {
    const router = new Router();

    router.setDefaultVersion("v3");

    expect(router.get("/users", ok).pattern.source).toBe("/v3/users");
    expect(router.resolve("GET", "/users").kind).toBe("found");
  });

  it("refuse une version invalide", () => {
    expect(() => new Router().setDefaultVersion("latest")).toThrow(/version par défaut invalide/);
  });

  it("refuse de changer de version quand des routes sont déjà déclarées", () => {
    const router = new Router();
    router.get("/users", ok);

    expect(() => router.setDefaultVersion("v2")).toThrow(RouteRegistrationError);
    expect(() => router.setDefaultVersion("v2")).toThrow(/déjà déclarées/);
  });

  it("accepte de répéter la version actuelle même après des déclarations", () => {
    const router = new Router();
    router.get("/users", ok);

    expect(() => router.setDefaultVersion("v1")).not.toThrow();
  });

  it("le registre global de l'application existe et est vide au départ", () => {
    expect(appRouter.all()).toEqual([]);
  });
});