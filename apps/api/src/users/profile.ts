// Profil courant (lecture, nom affiché, avatar) et liste des comptes réservée aux admins.
import {
  from,
  HttpError,
  parseMultipart,
  readRow,
  update,
  v,
  validate,
  validated,
  type Database,
  type Handler,
  type Storage,
} from "@projet/framework";
import { json } from "../http/reply.ts";
import { PAGE_SIZE } from "../journeys/list-params.ts";
import { accountNotFound, currentUserId, findUser, publicUser, toUser, USER_COLUMNS } from "./user.ts";

type Deps = { readonly db: Database; readonly storage: Storage };

const profileSchema = v.object({
  displayName: v.string({ trim: true, min: 1, max: 60 }),
});

const pageSchema = v.object({
  limit: v.integer({ coerce: true, min: 1 }).default(PAGE_SIZE.default),
  offset: v.integer({ coerce: true, min: 0 }).default(0),
});

export const showProfile =
  ({ db }: Deps): Handler =>
  async (ctx) => {
    const user = await findUser(db, currentUserId(ctx));
    if (user === undefined) throw accountNotFound();
    return json(200, { data: publicUser(user) });
  };

export const updateProfile = ({ db }: Deps): Handler =>
  validated(profileSchema, async (ctx) => {
    const user = await db.first(
      update("users")
        .set({ display_name: ctx.body.displayName })
        .where("id", "=", currentUserId(ctx))
        .returning(...USER_COLUMNS),
      toUser,
    );
    if (user === undefined) throw accountNotFound();
    return json(200, { data: publicUser(user) });
  });

/** PUT /me/avatar en multipart/form-data, champ « avatar ». L'ancien fichier est supprimé. */
export const updateAvatar =
  ({ db, storage }: Deps): Handler =>
  async (ctx) => {
    const id = currentUserId(ctx);
    const file = parseMultipart(ctx).files.find((part) => part.field === "avatar");
    if (file === undefined) {
      throw new HttpError(422, "VALIDATION_FAILED", "Données invalides", [{ field: "avatar", message: "est requis" }]);
    }

    const previous = await findUser(db, id);
    if (previous === undefined) throw accountNotFound();

    const stored = await storage.save(file);
    const user = await db
      .first(update("users").set({ avatar_path: stored.name }).where("id", "=", id).returning(...USER_COLUMNS), toUser)
      .catch(async (error: unknown) => {
        await storage.remove(stored.name);
        throw error;
      });
    if (user === undefined) {
      await storage.remove(stored.name);
      throw accountNotFound();
    }

    if (previous.avatarPath !== null) await storage.remove(previous.avatarPath);
    return json(200, { data: publicUser(user) });
  };

/** GET /admin/users : réservé au rôle admin (403 pour un simple utilisateur). */
export const listUsers =
  ({ db }: Deps): Handler =>
  async (ctx) => {
    const page = validate(pageSchema, Object.fromEntries(ctx.query));
    const limit = Math.min(page.limit, PAGE_SIZE.max);

    const [total, users] = await Promise.all([
      db.first(from("users").selectAggregate("COUNT", "*", "total"), (raw) => readRow(raw).number("total")),
      db.all(from("users").select(...USER_COLUMNS).orderBy("id").limit(limit).offset(page.offset), toUser),
    ]);
    return json(200, { data: users.map(publicUser), pagination: { total: total ?? 0, limit, offset: page.offset } });
  };
