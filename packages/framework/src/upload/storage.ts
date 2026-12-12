// Stockage des fichiers téléversés : le nom sur le disque est toujours généré (UUID + extension
// déduite du type), jamais repris du client. Le service lit en streaming et ne sort pas du répertoire.

import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import { extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { AppConfig, Handler } from "../contracts.ts";
import { HttpError } from "../errors.ts";
import { RAW_FORMAT } from "../response/serializers.ts";
import type { UploadedFile } from "./multipart.ts";

export type StoredFile = { readonly name: string; readonly type: string; readonly size: number };

export type Storage = {
  readonly root: string;
  readonly save: (file: UploadedFile) => Promise<StoredFile>;
  readonly remove: (name: string) => Promise<void>;
  /** Contrôleur qui sert le fichier nommé par le paramètre de route `param` (ex. « {path*} »). */
  readonly serve: (param: string) => Handler;
};

export type StorageOptions = Pick<AppConfig, "uploadDir" | "uploadMaxBytes" | "uploadAllowedTypes">;

const EXTENSIONS: Readonly<Record<string, string>> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "application/pdf": ".pdf",
};

const TYPES = new Map(Object.entries(EXTENSIONS).map(([type, extension]) => [extension, type]));

const startsWith = (data: Buffer, bytes: readonly number[], offset = 0): boolean =>
  bytes.every((byte, index) => data[offset + index] === byte);

const ascii = (text: string): number[] => [...text].map((char) => char.charCodeAt(0));

// Le type annoncé par le client se falsifie : quand on connaît sa signature, on la vérifie.
const SIGNATURES: Readonly<Record<string, (data: Buffer) => boolean>> = {
  "image/jpeg": (data) => startsWith(data, [0xff, 0xd8, 0xff]),
  "image/png": (data) => startsWith(data, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  "image/gif": (data) => startsWith(data, ascii("GIF8")),
  "image/webp": (data) => startsWith(data, ascii("RIFF")) && startsWith(data, ascii("WEBP"), 8),
  "application/pdf": (data) => startsWith(data, ascii("%PDF-")),
};

/** Chemin absolu de `userPath` dans `root`, ou undefined s'il en sort (.., chemin absolu, octet nul). */
export const resolveInside = (root: string, userPath: string): string | undefined => {
  if (userPath === "" || userPath.includes("\0") || isAbsolute(userPath)) return undefined;
  const target = resolve(root, userPath);
  const inside = relative(root, target);
  return inside === "" || inside === ".." || inside.startsWith(`..${sep}`) ? undefined : target;
};

const notFound = (): HttpError => new HttpError(404, "NOT_FOUND", "Fichier introuvable");

export const createStorage = (options: StorageOptions): Storage => {
  const root = resolve(options.uploadDir);

  const save = async (file: UploadedFile): Promise<StoredFile> => {
    if (file.data.byteLength > options.uploadMaxBytes) {
      throw new HttpError(413, "FILE_TOO_LARGE", "Fichier trop volumineux", { maxBytes: options.uploadMaxBytes });
    }
    const signature = SIGNATURES[file.type];
    if (!options.uploadAllowedTypes.includes(file.type) || (signature !== undefined && !signature(file.data))) {
      throw new HttpError(415, "UNSUPPORTED_FILE_TYPE", "Type de fichier non autorisé", {
        allowed: options.uploadAllowedTypes,
      });
    }

    await mkdir(root, { recursive: true });
    const name = `${randomUUID()}${EXTENSIONS[file.type] ?? ""}`;
    await writeFile(join(root, name), file.data, { flag: "wx" });
    return { name, type: file.type, size: file.data.byteLength };
  };

  const remove = async (name: string): Promise<void> => {
    const path = resolveInside(root, name);
    if (path !== undefined) await rm(path, { force: true });
  };

  const serve =
    (param: string): Handler =>
    async (ctx) => {
      const path = resolveInside(root, ctx.params[param] ?? "");
      if (path === undefined) throw notFound();
      const info = await stat(path).catch(() => undefined);
      if (info === undefined || !info.isFile()) throw notFound();

      return {
        status: 200,
        headers: {
          "Content-Type": TYPES.get(extname(path).toLowerCase()) ?? "application/octet-stream",
          "Content-Length": String(info.size),
          "Cache-Control": "private, max-age=86400",
        },
        body: createReadStream(path),
        format: RAW_FORMAT,
      };
    };

  return { root, save, remove, serve };
};
