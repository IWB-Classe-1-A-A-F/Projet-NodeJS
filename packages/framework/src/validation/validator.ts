// Validateur maison : un schéma vérifie une donnée inconnue et renvoie le type attendu.
// Un objet validé ne garde que les clés déclarées dans son schéma.

import type { FieldError, Handler, ParseResult, Schema } from "../contracts.ts";
import { HttpError } from "../errors.ts";

type Check<T> = (input: unknown, path: string) => ParseResult<T>;

export type Validator<T> = Schema<T> & {
  readonly check: Check<T>;
  optional(): OptionalValidator<T>;
  default(value: T): Validator<T>;
};

export type OptionalValidator<T> = Validator<T | undefined> & { readonly isOptional: true };

export type Infer<S> = S extends Schema<infer T> ? T : never;

type Shape = { readonly [key: string]: Validator<unknown> };

type OptionalKeys<S extends Shape> = {
  [K in keyof S]: S[K] extends { readonly isOptional: true } ? K : never;
}[keyof S];

type Simplify<T> = { [K in keyof T]: T[K] } & {};

export type ObjectOutput<S extends Shape> = Simplify<
  { readonly [K in Exclude<keyof S, OptionalKeys<S>>]: Infer<S[K]> } & {
    readonly [K in OptionalKeys<S>]?: Exclude<Infer<S[K]>, undefined>;
  }
>;

const pass = <T>(value: T): ParseResult<T> => ({ ok: true, value });

const fail = (path: string, message: string): ParseResult<never> => ({
  ok: false,
  errors: [{ field: path === "" ? "$" : path, message }],
});

const make = <T>(check: Check<T>): Validator<T> => ({
  check,
  parse: (input) => check(input, ""),
  optional: () => ({
    ...make<T | undefined>((input, path) => (input === undefined ? pass(undefined) : check(input, path))),
    isOptional: true,
  }),
  default: (value) => make((input, path) => (input === undefined ? pass(value) : check(input, path))),
});

const required =
  <T>(check: Check<T>): Check<T> =>
  (input, path) =>
    input === undefined ? fail(path, "est requis") : check(input, path);

type StringRules = {
  readonly min?: number;
  readonly max?: number;
  readonly pattern?: RegExp;
  readonly message?: string;
  readonly trim?: boolean;
};

const string = (rules: StringRules = {}): Validator<string> =>
  make(
    required((input, path) => {
      if (typeof input !== "string") return fail(path, "doit être un texte");
      const value = rules.trim === true ? input.trim() : input;
      if (rules.min !== undefined && value.length < rules.min) {
        return fail(path, `doit contenir au moins ${rules.min} caractères`);
      }
      if (rules.max !== undefined && value.length > rules.max) {
        return fail(path, `doit contenir au plus ${rules.max} caractères`);
      }
      if (rules.pattern !== undefined && !rules.pattern.test(value)) {
        return fail(path, rules.message ?? "a un format invalide");
      }
      return pass(value);
    }),
  );

type NumberRules = {
  readonly min?: number;
  readonly max?: number;
  readonly sign?: "positive" | "negative";
  /** Accepte aussi un nombre écrit en texte (paramètre de requête, champ multipart). */
  readonly coerce?: boolean;
};

const numeric =
  (integer: boolean) =>
  (rules: NumberRules = {}): Validator<number> =>
    make(
      required((input, path) => {
        const value = rules.coerce === true && typeof input === "string" && input.trim() !== "" ? Number(input) : input;
        if (typeof value !== "number" || !Number.isFinite(value)) return fail(path, "doit être un nombre");
        if (integer && !Number.isSafeInteger(value)) return fail(path, "doit être un entier");
        if (rules.sign === "positive" && value <= 0) return fail(path, "doit être positif");
        if (rules.sign === "negative" && value >= 0) return fail(path, "doit être négatif");
        if (rules.min !== undefined && value < rules.min) return fail(path, `doit être supérieur ou égal à ${rules.min}`);
        if (rules.max !== undefined && value > rules.max) return fail(path, `doit être inférieur ou égal à ${rules.max}`);
        return pass(value);
      }),
    );

const boolean = (): Validator<boolean> =>
  make(required((input, path) => (typeof input === "boolean" ? pass(input) : fail(path, "doit valoir true ou false"))));

const oneOf = <const T extends string>(values: readonly T[]): Validator<T> =>
  make(
    required((input, path) => {
      const found = values.find((value) => value === input);
      return found === undefined ? fail(path, `doit valoir ${values.join(", ")}`) : pass(found);
    }),
  );

const collect = <T>(results: readonly ParseResult<T>[]): { values: T[]; errors: FieldError[] } => {
  const values: T[] = [];
  const errors: FieldError[] = [];
  for (const result of results) {
    if (result.ok) values.push(result.value);
    else errors.push(...result.errors);
  }
  return { values, errors };
};

const array = <T>(item: Validator<T>, rules: { readonly min?: number; readonly max?: number } = {}): Validator<readonly T[]> =>
  make(
    required((input, path) => {
      if (!Array.isArray(input)) return fail(path, "doit être une liste");
      if (rules.min !== undefined && input.length < rules.min) {
        return fail(path, `doit contenir au moins ${rules.min} éléments`);
      }
      if (rules.max !== undefined && input.length > rules.max) {
        return fail(path, `doit contenir au plus ${rules.max} éléments`);
      }
      const { values, errors } = collect(input.map((entry: unknown, index) => item.check(entry, `${path}[${index}]`)));
      return errors.length > 0 ? { ok: false, errors } : pass(values);
    }),
  );

const object = <S extends Shape>(shape: S): Validator<ObjectOutput<S>> =>
  make(
    required((input, path) => {
      if (typeof input !== "object" || input === null || Array.isArray(input)) {
        return fail(path, "doit être un objet");
      }
      const fields = new Map(Object.entries(input));
      const output: Record<string, unknown> = {};
      const errors: FieldError[] = [];
      for (const [key, validator] of Object.entries(shape)) {
        const result = validator.check(fields.get(key), path === "" ? key : `${path}.${key}`);
        if (!result.ok) errors.push(...result.errors);
        else if (result.value !== undefined) output[key] = result.value;
      }
      // Seul endroit où le type est affirmé : chaque clé de `output` vient d'un validateur du schéma.
      return errors.length > 0 ? { ok: false, errors } : pass(output as ObjectOutput<S>);
    }),
  );

export const v = {
  string,
  number: numeric(false),
  integer: numeric(true),
  boolean,
  enum: oneOf,
  array,
  object,
};

/** Valide ou lève une 422 avec le détail des erreurs champ par champ. */
export const validate = <T>(schema: Schema<T>, input: unknown): T => {
  const result = schema.parse(input);
  if (!result.ok) throw new HttpError(422, "VALIDATION_FAILED", "Données invalides", result.errors);
  return result.value;
};

/** Le contrôleur reçoit un corps déjà validé et typé par le schéma. */
export const validated =
  <T, P = Record<string, string>>(schema: Schema<T>, handler: Handler<P, T>): Handler<P> =>
  async (ctx) =>
    handler({ ...ctx, body: validate(schema, ctx.body) });
