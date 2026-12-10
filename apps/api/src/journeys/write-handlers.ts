// Contrôleurs des écritures (§3.2). Chacun fait trois choses, toujours dans cet ordre :
// 1. lire et valider la requête (outils de la partie B : validate, parseMultipart) → 422 ;
// 2. enregistrer un éventuel fichier (storage.save : nom généré, type vérifié) → 413 / 415 ;
// 3. appeler la couche des écritures (writes.ts), qui vérifie la propriétaire → 403 / 404.
// L'authentification est exigée par le middleware requireAuth, posé sur chaque route (401).
import {
  from,
  HttpError,
  parseMultipart,
  readRow,
  v,
  validate,
  type AuthenticatedUser,
  type Context,
  type Database,
  type Handler,
  type Reply,
  type Storage,
  type UploadedFile,
} from "@projet/framework";
import { json } from "../http/reply.ts";
import { parseJourneyId } from "./show.ts";
import {
  addComment,
  addStep,
  createJourney,
  deleteComment,
  deleteJourney,
  moveStep,
  updateJourney,
} from "./writes.ts";

export type WriteDeps = { readonly db: Database; readonly storage: Storage };

// ------------------------------------------------------------------ Lecture de la requête

/** requireAuth garantit la présence de l'utilisateur ; on le vérifie quand même pour le typage. */
const currentUser = (ctx: Context): AuthenticatedUser => {
  if (ctx.user === undefined) throw new HttpError(401, "UNAUTHENTICATED", "Authentification requise");
  return ctx.user;
};

const isMultipart = (ctx: Context): boolean =>
  (ctx.headers["content-type"] ?? "").toLowerCase().startsWith("multipart/form-data");

/**
 * Corps de la requête, en JSON ou en multipart/form-data (pour joindre une image).
 * En multipart, chaque champ est un texte : les tags s'écrivent « montagne, hiver ».
 */
const readForm = (ctx: Context, fileField: string): { readonly data: unknown; readonly file: UploadedFile | undefined } => {
  if (!isMultipart(ctx)) return { data: ctx.body ?? {}, file: undefined };
  const form = parseMultipart(ctx);
  const tags = form.fields["tags"];
  return {
    data: tags === undefined ? form.fields : { ...form.fields, tags: tags.split(",") },
    file: form.files.find((part) => part.field === fileField),
  };
};

/** Identifiant d'étape ou de commentaire dans l'URL : même règle que pour un carnet, autre message. */
const parseId = (raw: string | undefined, what: string): number => {
  try {
    return parseJourneyId(raw);
  } catch {
    throw new HttpError(404, "NOT_FOUND", `${what} introuvable`);
  }
};

/** Une date AAAA-MM-JJ qui existe vraiment (le 2026-02-30 est refusé avant d'atteindre la base). */
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const assertRealDate = (value: string, field: string): void => {
  const [, year, month, day] = DATE.exec(value) ?? [];
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (date.getUTCFullYear() !== Number(year) || date.getUTCMonth() !== Number(month) - 1 || date.getUTCDate() !== Number(day)) {
    throw new HttpError(422, "VALIDATION_FAILED", "Données invalides", [{ field, message: "doit être une date existante" }]);
  }
};

/** 201 avec l'identifiant créé et, dans Location, l'adresse où le lire. */
const created = (ctx: Context, path: string, id: number): Reply => ({
  ...json(201, { data: { id } }),
  headers: { Location: `/${ctx.route?.version ?? "v1"}${path}` },
});

const noContent = (): Reply => ({ status: 204, headers: {}, body: undefined, format: "json" });

/** Enregistre le fichier, exécute `work`, et supprime le fichier si `work` échoue. */
const withStoredFile = async <T>(
  storage: Storage,
  file: UploadedFile | undefined,
  work: (name: string | undefined) => Promise<T>,
): Promise<T> => {
  const stored = file === undefined ? undefined : await storage.save(file);
  try {
    return await work(stored?.name);
  } catch (error) {
    if (stored !== undefined) await storage.remove(stored.name);
    throw error;
  }
};

// ------------------------------------------------------------------ Schémas (§2.6)

const tagsSchema = v.array(v.string({ trim: true, min: 1, max: 30 }), { max: 20 });

const newJourneySchema = v.object({
  title: v.string({ trim: true, min: 1, max: 120 }),
  summary: v.string({ trim: true, max: 2000 }).default(""),
  visibility: v.enum(["public", "private"]).default("private"),
  tags: tagsSchema.optional(),
});

const journeyChangesSchema = v.object({
  title: v.string({ trim: true, min: 1, max: 120 }).optional(),
  summary: v.string({ trim: true, max: 2000 }).optional(),
  visibility: v.enum(["public", "private"]).optional(),
  tags: tagsSchema.optional(),
});

const newStepSchema = v.object({
  title: v.string({ trim: true, min: 1, max: 120 }),
  description: v.string({ trim: true, max: 5000 }).default(""),
  date: v.string({ pattern: DATE, message: "doit être une date AAAA-MM-JJ" }),
  position: v.integer({ coerce: true, min: 1 }).optional(),
});

const moveSchema = v.object({
  position: v.integer({ min: 1 }),
});

const commentSchema = v.object({
  content: v.string({ trim: true, min: 1, max: 2000 }),
});

// ------------------------------------------------------------------ Carnets

/** POST /journeys : JSON, ou multipart avec une image « cover ». La propriétaire est l'utilisateur connecté. */
export const createJourneyHandler =
  ({ db, storage }: WriteDeps): Handler =>
  async (ctx) => {
    const user = currentUser(ctx);
    const { data, file } = readForm(ctx, "cover");
    const input = validate(newJourneySchema, data);
    const id = await withStoredFile(storage, file, (coverPath) => createJourney(db, user, { ...input, coverPath }));
    return created(ctx, `/journeys/${id}`, id);
  };

/** PATCH /journeys/{journeyId} : seuls les champs envoyés changent ; les tags envoyés remplacent les anciens. */
export const updateJourneyHandler =
  ({ db }: WriteDeps): Handler =>
  async (ctx) => {
    const user = currentUser(ctx);
    const id = parseJourneyId(ctx.params["journeyId"]);
    await updateJourney(db, user, id, validate(journeyChangesSchema, ctx.body ?? {}));
    return noContent();
  };

const coverOf = (db: Database, journeyId: number) =>
  db.first(from("journeys").select("cover_path").where("id", "=", journeyId), (raw) =>
    readRow(raw).stringOrNull("cover_path"),
  );

/** PUT /journeys/{journeyId}/cover en multipart, champ « cover ». L'ancienne image est supprimée. */
export const updateCoverHandler =
  ({ db, storage }: WriteDeps): Handler =>
  async (ctx) => {
    const user = currentUser(ctx);
    const id = parseJourneyId(ctx.params["journeyId"]);
    const file = parseMultipart(ctx).files.find((part) => part.field === "cover");
    if (file === undefined) {
      throw new HttpError(422, "VALIDATION_FAILED", "Données invalides", [{ field: "cover", message: "est requis" }]);
    }
    const previous = await coverOf(db, id);
    // updateJourney vérifie la propriétaire : en cas de refus, le nouveau fichier est supprimé.
    await withStoredFile(storage, file, (coverPath) => updateJourney(db, user, id, { coverPath }));
    if (previous !== undefined && previous !== null) await storage.remove(previous);
    return noContent();
  };

/** DELETE /journeys/{journeyId} : le carnet, ses étapes et ses commentaires, puis leurs fichiers. */
export const deleteJourneyHandler =
  ({ db, storage }: WriteDeps): Handler =>
  async (ctx) => {
    const user = currentUser(ctx);
    const id = parseJourneyId(ctx.params["journeyId"]);
    const cover = await coverOf(db, id);
    const photos = await db.all(from("steps").select("photo_path").where("journey_id", "=", id).whereNotNull("photo_path"), (raw) =>
      readRow(raw).string("photo_path"),
    );
    await deleteJourney(db, user, id);
    // Les fichiers ne sont supprimés qu'une fois la suppression en base réussie.
    for (const name of [...(cover === undefined || cover === null ? [] : [cover]), ...photos]) await storage.remove(name);
    return noContent();
  };

// ------------------------------------------------------------------ Étapes

/** POST /journeys/{journeyId}/steps : JSON, ou multipart avec une image « photo ». */
export const addStepHandler =
  ({ db, storage }: WriteDeps): Handler =>
  async (ctx) => {
    const user = currentUser(ctx);
    const journeyId = parseJourneyId(ctx.params["journeyId"]);
    const { data, file } = readForm(ctx, "photo");
    const input = validate(newStepSchema, data);
    assertRealDate(input.date, "date");
    const id = await withStoredFile(storage, file, (photoPath) => addStep(db, user, journeyId, { ...input, photoPath }));
    return created(ctx, `/journeys/${journeyId}`, id);
  };

/** PATCH /journeys/{journeyId}/steps/{stepId}/position : { "position": 2 } ; les autres étapes se décalent. */
export const moveStepHandler =
  ({ db }: WriteDeps): Handler =>
  async (ctx) => {
    const user = currentUser(ctx);
    const journeyId = parseJourneyId(ctx.params["journeyId"]);
    const stepId = parseId(ctx.params["stepId"], "Étape");
    const { position } = validate(moveSchema, ctx.body ?? {});
    await moveStep(db, user, journeyId, stepId, position);
    return noContent();
  };

// ------------------------------------------------------------------ Commentaires

/** POST /journeys/{journeyId}/comments : { "content": "..." } sur un carnet lisible. Texte brut, échappé à l'affichage. */
export const addCommentHandler =
  ({ db }: WriteDeps): Handler =>
  async (ctx) => {
    const user = currentUser(ctx);
    const journeyId = parseJourneyId(ctx.params["journeyId"]);
    const { content } = validate(commentSchema, ctx.body ?? {});
    const id = await addComment(db, user, journeyId, content);
    return created(ctx, `/journeys/${journeyId}/comments`, id);
  };

/** DELETE /journeys/{journeyId}/comments/{commentId} : suppression logique (§3.4). */
export const deleteCommentHandler =
  ({ db }: WriteDeps): Handler =>
  async (ctx) => {
    const user = currentUser(ctx);
    const journeyId = parseJourneyId(ctx.params["journeyId"]);
    const commentId = parseId(ctx.params["commentId"], "Commentaire");
    await deleteComment(db, user, journeyId, commentId);
    return noContent();
  };