import { describe, expect, expectTypeOf, it } from "vitest";
import { HttpError, v, validate, validated, type Context, type Infer, type ParseResult } from "../../src/index.ts";

const errorsOf = (result: ParseResult<unknown>) => (result.ok ? [] : result.errors);

describe("validateur : chaînes", () => {
  it("accepte un texte dans les bornes", () => {
    expect(v.string({ min: 2, max: 5 }).parse("abc")).toEqual({ ok: true, value: "abc" });
  });

  it("refuse un texte trop court, trop long, ou d'un autre type", () => {
    const schema = v.string({ min: 2, max: 3 });
    expect(errorsOf(schema.parse("a"))).toEqual([{ field: "$", message: "doit contenir au moins 2 caractères" }]);
    expect(errorsOf(schema.parse("abcd"))).toEqual([{ field: "$", message: "doit contenir au plus 3 caractères" }]);
    expect(errorsOf(schema.parse(12))).toEqual([{ field: "$", message: "doit être un texte" }]);
  });

  it("vérifie l'expression régulière, avec un message par défaut ou fourni", () => {
    expect(v.string({ pattern: /^\d+$/ }).parse("12").ok).toBe(true);
    expect(errorsOf(v.string({ pattern: /^\d+$/ }).parse("a1"))[0]?.message).toBe("a un format invalide");
    expect(errorsOf(v.string({ pattern: /@/, message: "doit être un courriel" }).parse("x"))[0]?.message).toBe(
      "doit être un courriel",
    );
  });

  it("retire les espaces seulement si trim est demandé, avant de mesurer", () => {
    expect(v.string({ trim: true, min: 1 }).parse("  a  ")).toEqual({ ok: true, value: "a" });
    expect(v.string({ trim: true, min: 1 }).parse("   ").ok).toBe(false);
    expect(v.string().parse("  a  ")).toEqual({ ok: true, value: "  a  " });
  });

  it("une valeur absente est requise par défaut", () => {
    expect(errorsOf(v.string().parse(undefined))).toEqual([{ field: "$", message: "est requis" }]);
  });
});

describe("validateur : nombres", () => {
  it("entiers : bornes incluses, décimaux refusés", () => {
    const schema = v.integer({ min: 1, max: 10 });
    expect(schema.parse(1)).toEqual({ ok: true, value: 1 });
    expect(schema.parse(10)).toEqual({ ok: true, value: 10 });
    expect(schema.parse(0).ok).toBe(false);
    expect(schema.parse(11).ok).toBe(false);
    expect(schema.parse(1.5)).toEqual({ ok: false, errors: [{ field: "$", message: "doit être un entier" }] });
    expect(v.integer().parse(2 ** 60).ok).toBe(false);
  });

  it("décimaux : NaN, Infinity et texte refusés", () => {
    const schema = v.number({ min: -1.5, max: 1.5 });
    expect(schema.parse(1.25)).toEqual({ ok: true, value: 1.25 });
    expect(schema.parse(Number.NaN).ok).toBe(false);
    expect(schema.parse(Number.POSITIVE_INFINITY).ok).toBe(false);
    expect(schema.parse("1").ok).toBe(false);
    expect(schema.parse(-2)).toEqual({ ok: false, errors: [{ field: "$", message: "doit être supérieur ou égal à -1.5" }] });
    expect(schema.parse(2)).toEqual({ ok: false, errors: [{ field: "$", message: "doit être inférieur ou égal à 1.5" }] });
  });

  it("signe : positif strict ou négatif strict", () => {
    expect(v.number({ sign: "positive" }).parse(0.1).ok).toBe(true);
    expect(v.number({ sign: "positive" }).parse(0)).toEqual({ ok: false, errors: [{ field: "$", message: "doit être positif" }] });
    expect(v.integer({ sign: "negative" }).parse(-1).ok).toBe(true);
    expect(v.integer({ sign: "negative" }).parse(0)).toEqual({ ok: false, errors: [{ field: "$", message: "doit être négatif" }] });
  });

  it("coerce : lit un nombre écrit en texte, mais pas un texte vide", () => {
    const schema = v.integer({ coerce: true, min: 1 });
    expect(schema.parse("42")).toEqual({ ok: true, value: 42 });
    expect(schema.parse(" ").ok).toBe(false);
    expect(schema.parse("4a").ok).toBe(false);
    expect(schema.parse("0").ok).toBe(false);
  });
});

describe("validateur : booléens et listes de valeurs", () => {
  it("booléen strict", () => {
    expect(v.boolean().parse(false)).toEqual({ ok: true, value: false });
    expect(v.boolean().parse("true")).toEqual({ ok: false, errors: [{ field: "$", message: "doit valoir true ou false" }] });
  });

  it("valeurs autorisées, avec le type littéral en sortie", () => {
    const schema = v.enum(["public", "private"]);
    expect(schema.parse("public")).toEqual({ ok: true, value: "public" });
    expect(schema.parse("admin")).toEqual({ ok: false, errors: [{ field: "$", message: "doit valoir public, private" }] });
    expectTypeOf<Infer<typeof schema>>().toEqualTypeOf<"public" | "private">();
  });
});

describe("validateur : tableaux", () => {
  it("valide chaque élément et nomme l'index fautif", () => {
    const schema = v.array(v.integer({ min: 0 }));
    expect(schema.parse([1, 2])).toEqual({ ok: true, value: [1, 2] });
    expect(schema.parse([1, -1, "x"])).toEqual({
      ok: false,
      errors: [
        { field: "[1]", message: "doit être supérieur ou égal à 0" },
        { field: "[2]", message: "doit être un nombre" },
      ],
    });
  });

  it("taille minimale et maximale, et refus d'autre chose qu'une liste", () => {
    const schema = v.array(v.string(), { min: 1, max: 2 });
    expect(schema.parse([]).ok).toBe(false);
    expect(schema.parse(["a", "b", "c"]).ok).toBe(false);
    expect(errorsOf(schema.parse("a"))).toEqual([{ field: "$", message: "doit être une liste" }]);
  });
});

describe("validateur : objets", () => {
  const schema = v.object({
    title: v.string({ min: 1 }),
    summary: v.string().optional(),
    visibility: v.enum(["public", "private"]).default("private"),
    tags: v.array(v.string()).default([]),
    place: v.object({ city: v.string(), lat: v.number().optional() }).optional(),
  });

  it("type de sortie : obligatoires, facultatifs et valeurs par défaut", () => {
    expectTypeOf<Infer<typeof schema>>().toEqualTypeOf<{
      readonly title: string;
      readonly visibility: "public" | "private";
      readonly tags: readonly string[];
      readonly summary?: string;
      readonly place?: { readonly city: string; readonly lat?: number };
    }>();
  });

  it("applique les valeurs par défaut et omet les champs facultatifs absents", () => {
    expect(schema.parse({ title: "Alpes" })).toEqual({
      ok: true,
      value: { title: "Alpes", visibility: "private", tags: [] },
    });
  });

  it("ne garde que les clés déclarées (pas d'injection de rôle ni d'identifiant)", () => {
    const result = schema.parse({ title: "Alpes", role: "admin", authorId: 1, place: { city: "Nice", id: 3 } });
    expect(result).toEqual({
      ok: true,
      value: { title: "Alpes", visibility: "private", tags: [], place: { city: "Nice" } },
    });
  });

  it("ignore une clé __proto__ envoyée par le client", () => {
    const result = schema.parse(JSON.parse('{"title":"a","__proto__":{"role":"admin"}}'));
    expect(result.ok && Object.keys(result.value)).toEqual(["title", "visibility", "tags"]);
    expect(result.ok && "role" in result.value).toBe(false);
  });

  it("rassemble toutes les erreurs avec le chemin de chaque champ", () => {
    expect(schema.parse({ title: "", visibility: "x", tags: [1], place: { lat: "n" } })).toEqual({
      ok: false,
      errors: [
        { field: "title", message: "doit contenir au moins 1 caractères" },
        { field: "visibility", message: "doit valoir public, private" },
        { field: "tags[0]", message: "doit être un texte" },
        { field: "place.city", message: "est requis" },
        { field: "place.lat", message: "doit être un nombre" },
      ],
    });
  });

  it("refuse ce qui n'est pas un objet", () => {
    for (const input of [null, [], "x", 1]) {
      expect(schema.parse(input)).toEqual({ ok: false, errors: [{ field: "$", message: "doit être un objet" }] });
    }
    expect(schema.parse(undefined)).toEqual({ ok: false, errors: [{ field: "$", message: "est requis" }] });
  });

  it("une valeur fournie passe quand même par la validation, même avec un défaut", () => {
    expect(v.integer({ min: 1 }).default(5).parse(0).ok).toBe(false);
    expect(v.integer({ min: 1 }).optional().parse(0).ok).toBe(false);
    expect(v.integer().optional().parse(undefined)).toEqual({ ok: true, value: undefined });
  });
});

describe("validate et validated", () => {
  const schema = v.object({ email: v.string() });

  it("validate renvoie la valeur nettoyée", () => {
    expect(validate(schema, { email: "a@b.c", extra: 1 })).toEqual({ email: "a@b.c" });
  });

  it("validate lève une 422 au format unique, avec le détail champ par champ", () => {
    const error = (() => {
      try {
        validate(schema, {});
      } catch (caught) {
        return caught;
      }
    })();
    expect(error).toBeInstanceOf(HttpError);
    expect(error instanceof HttpError && error.status).toBe(422);
    expect(error instanceof HttpError && error.toBody()).toEqual({
      error: {
        code: "VALIDATION_FAILED",
        message: "Données invalides",
        details: [{ field: "email", message: "est requis" }],
      },
    });
  });

  it("validated donne au contrôleur un corps typé, et ne l'appelle pas si le corps est invalide", async () => {
    const seen: unknown[] = [];
    const handler = validated(schema, async ({ body }) => {
      expectTypeOf(body).toEqualTypeOf<{ readonly email: string }>();
      seen.push(body);
      return { status: 201, headers: {}, body: null, format: "json" };
    });
    const ctx = (body: unknown): Context => ({
      method: "POST",
      path: "/",
      params: {},
      query: new Map(),
      body,
      headers: {},
      ip: "127.0.0.1",
    });

    expect((await handler(ctx({ email: "a", role: "admin" }))).status).toBe(201);
    await expect(handler(ctx({}))).rejects.toMatchObject({ status: 422 });
    expect(seen).toEqual([{ email: "a" }]);
  });
});
