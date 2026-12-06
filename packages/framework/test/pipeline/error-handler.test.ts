import { describe, expect, it } from "vitest";
import {
  errorReply,
  HttpError,
  INTERNAL_ERROR_MESSAGE,
  toErrorReply,
} from "../../src/index.ts";

describe("errorReply", () => {
  it("produit une réponse JSON au format d'erreur unique", () => {
    const reply = errorReply(new HttpError(422, "VALIDATION_FAILED", "Invalide", [{ field: "a" }]));

    expect(reply).toEqual({
      status: 422,
      headers: {},
      format: "json",
      body: { error: { code: "VALIDATION_FAILED", message: "Invalide", details: [{ field: "a" }] } },
    });
  });

  it("accepte des en-têtes", () => {
    const reply = errorReply(new HttpError(405, "METHOD_NOT_ALLOWED", "x"), { Allow: "GET" });

    expect(reply.headers).toEqual({ Allow: "GET" });
  });
});

describe("toErrorReply", () => {
  it("conserve le statut, le code et les détails d'une HttpError", () => {
    const reply = toErrorReply(new HttpError(403, "FORBIDDEN", "Interdit"), true);

    expect(reply.status).toBe(403);
    expect(reply.body).toEqual({ error: { code: "FORBIDDEN", message: "Interdit" } });
  });

  it("en production, une erreur interne reste générique : ni message, ni pile", () => {
    const reply = toErrorReply(new Error("password authentication failed for user pg"), true);
    const serialized = JSON.stringify(reply.body);

    expect(reply.status).toBe(500);
    expect(reply.body).toEqual({
      error: { code: "INTERNAL_ERROR", message: INTERNAL_ERROR_MESSAGE },
    });
    expect(serialized).not.toContain("password");
    expect(serialized).not.toContain("at ");
  });

  it("hors production, expose le message (jamais la pile) pour faciliter le débogage", () => {
    const reply = toErrorReply(new Error("clé manquante"), false);

    expect(reply.body).toEqual({
      error: { code: "INTERNAL_ERROR", message: INTERNAL_ERROR_MESSAGE, details: "clé manquante" },
    });
  });

  it("une valeur levée qui n'est pas une Error reste générique", () => {
    const reply = toErrorReply("texte", false);

    expect(reply.body).toEqual({
      error: { code: "INTERNAL_ERROR", message: INTERNAL_ERROR_MESSAGE },
    });
  });
});