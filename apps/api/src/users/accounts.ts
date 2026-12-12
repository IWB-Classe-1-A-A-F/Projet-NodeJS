// Inscription, connexion, déconnexion.
// Compte inexistant et mauvais mot de passe : même réponse, même durée (comparaison bcrypt dans les deux cas).
import {
  DatabaseError,
  from,
  HttpError,
  insertInto,
  PG_ERROR,
  readRow,
  signToken,
  v,
  validated,
  type AppConfig,
  type Database,
  type Handler,
  type PasswordHasher,
} from "@projet/framework";
import { json } from "../http/reply.ts";
import { publicUser, toUser, USER_COLUMNS } from "./user.ts";

type Deps = { readonly db: Database; readonly config: AppConfig; readonly passwords: PasswordHasher };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const registerSchema = v.object({
  email: v.string({ trim: true, max: 254, pattern: EMAIL, message: "doit être une adresse e-mail valide" }),
  password: v.string({ min: 8, max: 72 }),
  displayName: v.string({ trim: true, min: 1, max: 60 }).optional(),
});

const loginSchema = v.object({
  email: v.string({ trim: true, max: 254 }),
  password: v.string({ max: 1024 }),
});

const isDuplicate = (error: unknown): boolean =>
  error instanceof DatabaseError && error.code === PG_ERROR.uniqueViolation;

export const register = ({ db, passwords }: Deps): Handler =>
  validated(registerSchema, async ({ body }) => {
    const email = body.email.toLowerCase();
    const row = {
      email,
      password_hash: await passwords.hash(body.password),
      display_name: body.displayName ?? email.slice(0, email.indexOf("@")),
    };

    const [user] = await db.all(insertInto("users").values(row).returning(...USER_COLUMNS), toUser).catch((error: unknown) => {
      // Le message ne dit pas que le courriel est déjà pris.
      if (isDuplicate(error)) throw new HttpError(409, "REGISTRATION_FAILED", "Inscription impossible avec ces informations");
      throw error;
    });
    if (user === undefined) throw new Error("INSERT sans ligne renvoyée");
    return json(201, { data: publicUser(user) });
  });

export const login = ({ db, config, passwords }: Deps): Handler =>
  validated(loginSchema, async ({ body }) => {
    const account = await db.first(
      from("users").select("id", "role", "password_hash").where("email", "=", body.email.toLowerCase()),
      (raw) => {
        const row = readRow(raw);
        return { id: row.number("id"), role: row.string("role"), hash: row.string("password_hash") };
      },
    );

    const valid = await passwords.verify(body.password, account?.hash);
    if (!valid || account === undefined) {
      throw new HttpError(401, "INVALID_CREDENTIALS", "Courriel ou mot de passe incorrect");
    }

    const token = signToken(
      { id: String(account.id), role: account.role },
      { secret: config.jwtSecret, ttlSeconds: config.jwtTtlSeconds },
    );
    return json(200, { data: { token, tokenType: "Bearer", expiresIn: config.jwtTtlSeconds } });
  });

/** Le jeton n'est pas révoqué : le client l'abandonne, son expiration reste la protection. */
export const logout: Handler = async () => ({ status: 204, headers: {}, body: undefined, format: "json" });
