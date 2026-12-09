import jwt from "jsonwebtoken";
import { describe, expect, it } from "vitest";
import {
  authenticate,
  compose,
  passwordHasher,
  requireAuth,
  requireRole,
  signToken,
  verifyToken,
  type Context,
  type Middleware,
  type Reply,
} from "../../src/index.ts";

const SECRET = "s".repeat(40);

const context = (headers: Record<string, string> = {}, user?: Context["user"]): Context => ({
  method: "GET",
  path: "/",
  params: {},
  query: new Map(),
  body: undefined,
  headers,
  ip: "127.0.0.1",
  ...(user === undefined ? {} : { user }),
});

const run = async (middlewares: readonly Middleware[], ctx: Context): Promise<{ reply: Reply; user: unknown }> => {
  let user: unknown = "contrôleur non atteint";
  const reply = await compose(middlewares, async (inner) => {
    user = inner.user;
    return { status: 200, headers: {}, body: null, format: "json" };
  })(ctx);
  return { reply, user };
};

const bearer = (token: string): Record<string, string> => ({ authorization: `Bearer ${token}` });

describe("jetons", () => {
  it("un jeton signé redonne l'identifiant et le rôle", () => {
    const token = signToken({ id: "12", role: "admin" }, { secret: SECRET, ttlSeconds: 60 });
    expect(verifyToken(token, SECRET)).toEqual({ ok: true, user: { id: "12", role: "admin" } });
  });

  it("la durée de vie vient de la configuration", () => {
    const token = signToken({ id: "1", role: "user" }, { secret: SECRET, ttlSeconds: 90 });
    const payload = jwt.decode(token);
    expect(typeof payload === "object" && payload !== null && (payload.exp ?? 0) - (payload.iat ?? 0)).toBe(90);
  });

  it("refuse une signature faite avec un autre secret", () => {
    const token = signToken({ id: "1", role: "user" }, { secret: "x".repeat(40), ttlSeconds: 60 });
    expect(verifyToken(token, SECRET)).toEqual({ ok: false, reason: "invalid" });
  });

  it("distingue un jeton expiré", () => {
    const token = jwt.sign({ role: "user" }, SECRET, { subject: "1", expiresIn: -10 });
    expect(verifyToken(token, SECRET)).toEqual({ ok: false, reason: "expired" });
  });

  it("refuse un jeton non signé (alg none) ou signé avec un autre algorithme", () => {
    const unsigned = jwt.sign({ role: "admin" }, null, { algorithm: "none", subject: "1" });
    const hs512 = jwt.sign({ role: "admin" }, SECRET, { algorithm: "HS512", subject: "1" });
    expect(verifyToken(unsigned, SECRET).ok).toBe(false);
    expect(verifyToken(hs512, SECRET).ok).toBe(false);
  });

  it("refuse un jeton valide mais sans sub ou sans rôle, ou dont le contenu est un texte", () => {
    expect(verifyToken(jwt.sign({ role: "user" }, SECRET), SECRET).ok).toBe(false);
    expect(verifyToken(jwt.sign({ role: 3 }, SECRET, { subject: "1" }), SECRET).ok).toBe(false);
    expect(verifyToken(jwt.sign("texte", SECRET), SECRET).ok).toBe(false);
    expect(verifyToken("pas-un-jeton", SECRET)).toEqual({ ok: false, reason: "invalid" });
  });
});

describe("mots de passe", () => {
  const passwords = passwordHasher(4);

  it("hache avec le coût demandé et un sel différent à chaque fois", async () => {
    const first = await passwords.hash("motdepasse");
    const second = await passwords.hash("motdepasse");
    expect(first).toMatch(/^\$2[aby]\$04\$/);
    expect(first).not.toBe(second);
    expect(first).not.toContain("motdepasse");
  });

  it("vérifie le bon mot de passe et refuse un mauvais", async () => {
    const hash = await passwords.hash("motdepasse");
    expect(await passwords.verify("motdepasse", hash)).toBe(true);
    expect(await passwords.verify("autre", hash)).toBe(false);
  });

  it("sans empreinte (compte inexistant), répond non après une vraie comparaison", async () => {
    expect(await passwords.verify("compte-inexistant", undefined)).toBe(false);
    expect(await passwords.verify("x", undefined)).toBe(false);
  });
});

describe("authenticate", () => {
  const auth = authenticate(SECRET);

  it("sans en-tête, la requête reste anonyme", async () => {
    const { reply, user } = await run([auth], context());
    expect(reply.status).toBe(200);
    expect(user).toBeUndefined();
  });

  it("un jeton valide place l'utilisateur dans le contexte du contrôleur", async () => {
    const token = signToken({ id: "5", role: "user" }, { secret: SECRET, ttlSeconds: 60 });
    const { user } = await run([auth], context(bearer(token)));
    expect(user).toEqual({ id: "5", role: "user" });
  });

  it("401 pour un en-tête mal formé, un jeton invalide ou expiré, sans atteindre le contrôleur", async () => {
    const expired = jwt.sign({ role: "user" }, SECRET, { subject: "1", expiresIn: -1 });
    const cases: [Record<string, string>, string][] = [
      [{ authorization: "Basic abc" }, "Jeton invalide"],
      [bearer("abc.def.ghi"), "Jeton invalide"],
      [bearer(expired), "Jeton expiré"],
    ];
    for (const [headers, message] of cases) {
      const { reply, user } = await run([auth], context(headers));
      expect(reply.status).toBe(401);
      expect(reply.headers).toEqual({ "WWW-Authenticate": "Bearer" });
      expect(reply.body).toEqual({ error: { code: "UNAUTHENTICATED", message } });
      expect(user).toBe("contrôleur non atteint");
    }
  });
});

describe("requireAuth et requireRole : 401 contre 403", () => {
  it("requireAuth : 401 sans utilisateur, laisse passer sinon", async () => {
    expect((await run([requireAuth], context())).reply.status).toBe(401);
    expect((await run([requireAuth], context({}, { id: "1", role: "user" }))).reply.status).toBe(200);
  });

  it("requireRole : 401 anonyme, 403 rôle insuffisant, 200 rôle autorisé", async () => {
    const admin = requireRole("admin");
    expect((await run([admin], context())).reply.status).toBe(401);

    const forbidden = await run([admin], context({}, { id: "1", role: "user" }));
    expect(forbidden.reply.status).toBe(403);
    expect(forbidden.reply.body).toEqual({ error: { code: "FORBIDDEN", message: "Accès refusé" } });
    expect(forbidden.user).toBe("contrôleur non atteint");

    expect((await run([admin], context({}, { id: "1", role: "admin" }))).reply.status).toBe(200);
  });

  it("de bout en bout : jeton valide d'un simple utilisateur sur une route admin = 403", async () => {
    const token = signToken({ id: "2", role: "user" }, { secret: SECRET, ttlSeconds: 60 });
    const { reply } = await run([authenticate(SECRET), requireRole("admin")], context(bearer(token)));
    expect(reply.status).toBe(403);
  });
});
