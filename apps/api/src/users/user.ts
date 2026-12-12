// Lecture d'un compte et forme renvoyée au client (jamais l'empreinte du mot de passe).
import { from, HttpError, readRow, Route, type Context, type Database } from "@projet/framework";

export const USER_COLUMNS = ["id", "email", "display_name", "role", "avatar_path", "created_at", "updated_at"] as const;

export type User = {
  readonly id: number;
  readonly email: string;
  readonly displayName: string;
  readonly role: string;
  readonly avatarPath: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
};

export const toUser = (raw: unknown): User => {
  const row = readRow(raw);
  return {
    id: row.number("id"),
    email: row.string("email"),
    displayName: row.string("display_name"),
    role: row.string("role"),
    avatarPath: row.stringOrNull("avatar_path"),
    createdAt: row.date("created_at"),
    updatedAt: row.date("updated_at"),
  };
};

export const publicUser = (user: User) => ({
  id: user.id,
  email: user.email,
  displayName: user.displayName,
  role: user.role,
  avatarUrl: user.avatarPath === null ? null : Route.url("files.show", { path: user.avatarPath }),
  createdAt: user.createdAt.toISOString(),
  updatedAt: user.updatedAt.toISOString(),
});

export const findUser = (db: Database, id: number): Promise<User | undefined> =>
  db.first(from("users").select(...USER_COLUMNS).where("id", "=", id), toUser);

export const accountNotFound = (): HttpError => new HttpError(404, "NOT_FOUND", "Compte introuvable");

/** Identifiant de l'utilisateur du jeton ; les routes qui l'appellent sont derrière requireAuth. */
export const currentUserId = (ctx: Pick<Context, "user">): number => {
  if (ctx.user === undefined) throw new HttpError(401, "UNAUTHENTICATED", "Authentification requise");
  return Number(ctx.user.id);
};
