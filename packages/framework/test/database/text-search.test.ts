import { describe, expect, it } from "vitest";
import { from, QueryBuilderError, type TextSearchLanguage } from "../../src/index.ts";

describe("whereTextSearch", () => {
  it("cherche dans plusieurs colonnes, en français par défaut, avec le texte lié", () => {
    expect(from("journeys").whereTextSearch(["title", "summary"], "lac montagne").toSQL()).toEqual({
      text:
        "SELECT * FROM \"journeys\" WHERE to_tsvector('french', coalesce(\"title\", '') || ' ' || " +
        "coalesce(\"summary\", '')) @@ plainto_tsquery('french', $1)",
      values: ["lac montagne"],
    });
  });

  it("accepte une seule colonne, un alias de table et une autre langue autorisée", () => {
    expect(from("journeys", "j").whereTextSearch(["j.title"], "lake", "english").toSQL().text).toBe(
      "SELECT * FROM \"journeys\" AS \"j\" WHERE to_tsvector('english', coalesce(\"j\".\"title\", '')) " +
        "@@ plainto_tsquery('english', $1)",
    );
  });

  it("garde un texte malveillant hors du SQL", () => {
    const attack = "x'); DROP TABLE users; --";
    const { text, values } = from("journeys").whereTextSearch(["title"], attack).toSQL();

    expect(text).not.toContain("DROP");
    expect(values).toEqual([attack]);
  });

  it("se numérote avec les autres conditions, LIMIT et OFFSET", () => {
    const query = from("journeys")
      .where("visibility", "=", "public")
      .whereTextSearch(["title", "summary"], "alpes", "simple")
      .limit(10)
      .offset(0);

    expect(query.toSQL().values).toEqual(["public", "alpes", 10, 0]);
    expect(query.toSQL().text).toContain("plainto_tsquery('simple', $2) LIMIT $3 OFFSET $4");
  });

  it("refuse une liste de colonnes vide", () => {
    expect(() => from("journeys").whereTextSearch([], "alpes")).toThrow(QueryBuilderError);
  });

  it("refuse une colonne invalide", () => {
    expect(() => from("journeys").whereTextSearch(["title, summary"], "alpes")).toThrow(QueryBuilderError);
  });

  it("refuse une langue hors liste, car elle est écrite dans le SQL", () => {
    const language = "french'); DROP TABLE users; --" as TextSearchLanguage;

    expect(() => from("journeys").whereTextSearch(["title"], "alpes", language)).toThrow(QueryBuilderError);
  });

  it.each(["", "   "])("refuse un texte de recherche vide (%j)", (text) => {
    expect(() => from("journeys").whereTextSearch(["title"], text)).toThrow("Le texte de recherche est vide");
  });
});