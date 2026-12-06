import { describe, expect, it } from "vitest";
import { compilePattern, RoutePatternError } from "../../src/index.ts";

describe("compilePattern : littéraux", () => {
  it("la racine ne correspond qu'à « / »", () => {
    const pattern = compilePattern("/");

    expect(pattern.match("/")).toEqual({});
    expect(pattern.match("/x")).toBeNull();
    expect(pattern.match("")).toBeNull();
    expect(pattern.match("x")).toBeNull();
  });

  it("un motif statique couvre le chemin entier, jamais un préfixe", () => {
    const pattern = compilePattern("/journeys");

    expect(pattern.match("/journeys")).toEqual({});
    expect(pattern.match("/journeys/")).toBeNull();
    expect(pattern.match("/journeys/1")).toBeNull();
    expect(pattern.match("/other")).toBeNull();
    expect(pattern.match("/")).toBeNull();
  });

  it("refuse un chemin plus court que le motif", () => {
    expect(compilePattern("/a/b").match("/a")).toBeNull();
  });

  it("échappe les caractères spéciaux des littéraux", () => {
    const pattern = compilePattern("/a.b/{id}");

    expect(pattern.match("/a.b/1")).toEqual({ id: "1" });
    expect(pattern.match("/aXb/1")).toBeNull();
  });


   it("compare les littéraux après décodage", () => {
    expect(compilePattern("/a.b").match("/a%2Eb")).toEqual({});
  });

  it("refuse les littéraux qui ne sont pas sûrs en URL", () => {
    expect(() => compilePattern("/café")).toThrow(/caractère non autorisé/);
    expect(() => compilePattern("/a b")).toThrow(RoutePatternError);
    expect(() => compilePattern("/a%20b")).toThrow(/caractère non autorisé/);
  });

  it("expose la source, la liste des paramètres et le caractère statique", () => {
    const statik = compilePattern("/status");
    const dynamic = compilePattern("/users/{userId}/journeys/{journeyId}");

    expect(statik.source).toBe("/status");
    expect(statik.paramNames).toEqual([]);
    expect(statik.isStatic).toBe(true);
    expect(dynamic.paramNames).toEqual(["userId", "journeyId"]);
    expect(dynamic.isStatic).toBe(false);
  });
});

describe("compilePattern : paramètres", () => {
  it("capture un paramètre non vide", () => {
    const pattern = compilePattern("/journeys/{id}");

    expect(pattern.match("/journeys/7")).toEqual({ id: "7" });
    expect(pattern.match("/journeys/")).toBeNull();
    expect(pattern.match("/journeys//")).toBeNull();
    expect(pattern.match("/journeys/7/steps")).toBeNull();
  });

  it("capture plusieurs paramètres", () => {
    const pattern = compilePattern("/users/{userId}/journeys/{journeyId}");

    expect(pattern.match("/users/u1/journeys/j2")).toEqual({ userId: "u1", journeyId: "j2" });
    expect(pattern.match("/users/u1/journeys")).toBeNull();
  });

  it("gère un paramètre suivi d'un suffixe littéral : {name}.json", () => {
    const pattern = compilePattern("/files/{name}.json");

    expect(pattern.match("/files/report.json")).toEqual({ name: "report" });
    expect(pattern.match("/files/a.b.json")).toEqual({ name: "a.b" });
    expect(pattern.match("/files/.json")).toBeNull();
    expect(pattern.match("/files/report.xml")).toBeNull();
    expect(pattern.match("/files/reportXjson")).toBeNull();
  });

  it("gère deux paramètres dans un même segment", () => {
    const pattern = compilePattern("/range/{from}-{to}");

    expect(pattern.match("/range/10-20")).toEqual({ from: "10", to: "20" });
    expect(pattern.match("/range/10")).toBeNull();
  });

  it("décode les paramètres, y compris %2F, sans casser le découpage", () => {
    const pattern = compilePattern("/tags/{tag}");

    expect(pattern.match("/tags/caf%C3%A9")).toEqual({ tag: "café" });
    expect(pattern.match("/tags/a%2Fb")).toEqual({ tag: "a/b" });
    expect(pattern.match("/tags/a%0Ab")).toEqual({ tag: "a\nb" });
  });

  it("refuse un encodage malformé au lieu de lever une exception", () => {
    expect(compilePattern("/tags/{tag}").match("/tags/%E0%A4%A")).toBeNull();
  });

  it("un nom comme « constructor » reste un simple paramètre", () => {
    const params = compilePattern("/x/{constructor}").match("/x/v");

    expect(params).not.toBeNull();
    expect(Object.hasOwn(params ?? {}, "constructor")).toBe(true);
  });
});

describe("compilePattern : motifs invalides (erreur au démarrage)", () => {
  it.each([
    ["journeys", /commencer par/],
    ["/a//b", /segment vide/],
    ["/a/", /segment vide/],
    ["//", /segment vide/],
    ["/a/{id", /accolade non appariée/],
    ["/a/id}", /accolade non appariée/],
    ["/a/{}", /nom de paramètre invalide/],
    ["/a/{1a}", /nom de paramètre invalide/],
    ["/a/{a-b}", /nom de paramètre invalide/],
    ["/a/{__proto__}", /nom de paramètre invalide/],
    ["/{id}/x/{id}", /en double/],
    ["/a/{x}{y}", /séparés par un littéral/],
  ])("refuse %s", (pattern, reason) => {
    expect(() => compilePattern(pattern)).toThrow(RoutePatternError);
    expect(() => compilePattern(pattern)).toThrow(reason);
  });

  it("l'erreur nomme le motif fautif", () => {
    try {
      compilePattern("/a//b");
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).name).toBe("RoutePatternError");
      expect((error as Error).message).toContain("/a//b");
    }
  });
});