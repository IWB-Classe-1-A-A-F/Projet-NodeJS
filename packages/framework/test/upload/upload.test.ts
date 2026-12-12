import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createStorage,
  HttpError,
  parseMultipart,
  resolveInside,
  type Context,
  type Storage,
  type UploadedFile,
} from "../../src/index.ts";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9, 9]);

type Part = { name: string; filename?: string; type?: string; content: string | Buffer };

const multipart = (parts: readonly Part[], boundary = "XyZ"): Buffer =>
  Buffer.concat([
    ...parts.flatMap((part) => [
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${part.name}"` +
          (part.filename === undefined ? "" : `; filename="${part.filename}"`) +
          (part.type === undefined ? "" : `\r\nContent-Type: ${part.type}`) +
          "\r\n\r\n",
      ),
      Buffer.from(part.content),
      Buffer.from("\r\n"),
    ]),
    Buffer.from(`--${boundary}--\r\n`),
  ]);

const form = (body: unknown, contentType = "multipart/form-data; boundary=XyZ"): Pick<Context, "headers" | "body"> => ({
  headers: { "content-type": contentType },
  body,
});

const failure = (action: () => unknown): HttpError | undefined => {
  try {
    action();
  } catch (error) {
    return error instanceof HttpError ? error : undefined;
  }
  return undefined;
};

describe("multipart", () => {
  it("sépare les champs texte et les fichiers, octets compris", () => {
    const body = multipart([
      { name: "title", content: "Été à Lyon" },
      { name: "cover", filename: "../../etc/passwd.png", type: "IMAGE/PNG; charset=binary", content: PNG },
    ]);

    const result = parseMultipart(form(body));

    expect(result.fields).toEqual({ title: "Été à Lyon" });
    expect(result.files).toHaveLength(1);
    expect(result.files[0]).toMatchObject({ field: "cover", filename: "../../etc/passwd.png", type: "image/png" });
    expect(result.files[0]?.data.equals(PNG)).toBe(true);
  });

  it("accepte une frontière entre guillemets, un préambule et un fichier sans type", () => {
    const body = Buffer.concat([Buffer.from("préambule\r\n"), multipart([{ name: "f", filename: "a", content: "x" }], "a b")]);
    const result = parseMultipart(form(body, 'multipart/form-data; boundary="a b"'));
    expect(result.files[0]?.type).toBe("application/octet-stream");
  });

  it("ignore un champ fichier laissé vide, et une ligne d'en-tête sans deux-points", () => {
    const empty = multipart([{ name: "avatar", filename: "", type: "application/octet-stream", content: "" }]);
    expect(parseMultipart(form(empty)).files).toEqual([]);

    const odd = Buffer.from('--XyZ\r\nContent-Disposition: form-data; name="a"\r\nbizarre\r\n\r\nv\r\n--XyZ--');
    expect(parseMultipart(form(odd)).fields).toEqual({ a: "v" });
  });

  it("garde une clé __proto__ comme simple champ", () => {
    const result = parseMultipart(form(multipart([{ name: "__proto__", content: "x" }])));
    expect(Object.getPrototypeOf(result.fields)).toBe(Object.prototype);
    expect(Object.keys(result.fields)).toEqual(["__proto__"]);
  });

  it("415 si la requête n'est pas multipart", () => {
    expect(failure(() => parseMultipart(form(Buffer.from("{}"), "application/json")))?.status).toBe(415);
    expect(failure(() => parseMultipart({ headers: {}, body: undefined }))?.status).toBe(415);
  });

  it("400 pour un corps absent ou mal formé", () => {
    const cases: unknown[] = [
      undefined,
      Buffer.from("rien"),
      Buffer.from("--XyZ\r\nContent-Disposition: form-data; name=\"a\"\r\n\r\nv"),
      Buffer.from("--XyZ\r\nContent-Disposition: form-data; name=\"a\"\r\nv\r\n--XyZ--"),
      Buffer.from("--XyZ\r\nContent-Disposition: form-data\r\n\r\nv\r\n--XyZ--"),
      Buffer.from("--XyZ\r\nContent-Type: text/plain\r\n\r\nv\r\n--XyZ--"),
      Buffer.from("--XyZ  \r\n\r\nv\r\n--XyZ--"),
      Buffer.from('--XyZ\r\nContent-Disposition: form-data; name="a"\r\n\r\nv\r\n--XyZ'),
    ];
    for (const body of cases) {
      const error = failure(() => parseMultipart(form(body)));
      expect(error?.status).toBe(400);
      expect(error?.code).toBe("INVALID_MULTIPART");
    }
  });
});

describe("resolveInside", () => {
  const root = "/srv/uploads";
  const windows = process.platform === "win32";

  it("accepte un chemin dans le répertoire", () => {
    // resolve() écrit le chemin attendu au format du système qui lance les tests :
    // /srv/uploads/a.png sous Linux, C:\srv\uploads\a.png sous Windows.
    expect(resolveInside(root, "a.png")).toBe(resolve(root, "a.png"));
    expect(resolveInside(root, "sub/../b.png")).toBe(resolve(root, "b.png"));
    expect(resolveInside(root, "..fichier")).toBe(resolve(root, "..fichier"));
  });

  it("refuse tout ce qui sort du répertoire ou le désigne lui-même", () => {
    for (const forged of ["../secret", "a/../../b", "/etc/passwd", "", ".", "..", "../uploads-voisin/x", "a\0.png"]) {
      expect(resolveInside(root, forged)).toBeUndefined();
    }
  });

  // Sous Windows, l'antislash est un séparateur de chemin : « ..\secret » remonte d'un dossier.
  it.runIf(windows)("Windows : refuse les remontées avec antislash et les chemins avec lecteur", () => {
    for (const forged of ["..\\secret", "a\\..\\..\\b", "C:\\Windows\\win.ini", "\\\\serveur\\partage\\x"]) {
      expect(resolveInside(root, forged)).toBeUndefined();
    }
  });

  // Sous Linux, l'antislash est un caractère comme un autre : « ..\secret » est un simple nom de fichier,
  // qui reste donc dans le répertoire.
  it.skipIf(windows)("Linux : l'antislash fait partie du nom, le fichier reste dans le répertoire", () => {
    expect(resolveInside(root, "..\\secret")).toBe(resolve(root, "..\\secret"));
  });
});

describe("stockage", () => {
  let dir: string;
  let storage: Storage;

  const file = (data: Buffer, type: string, filename = "photo"): UploadedFile => ({ field: "f", filename, type, data });

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "uploads-"));
    storage = createStorage({
      uploadDir: join(dir, "store"),
      uploadMaxBytes: 64,
      uploadAllowedTypes: ["image/png", "image/jpeg", "text/plain"],
    });
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("enregistre sous un nom généré, jamais celui du client", async () => {
    const stored = await storage.save(file(PNG, "image/png", "../../evil.png"));

    expect(stored).toMatchObject({ type: "image/png", size: PNG.length });
    expect(stored.name).toMatch(/^[0-9a-f-]{36}\.png$/);
    expect(await readdir(storage.root)).toEqual([stored.name]);
    expect((await readFile(join(storage.root, stored.name))).equals(PNG)).toBe(true);
  });

  it("un type autorisé sans extension connue est enregistré sans extension", async () => {
    const stored = await storage.save(file(Buffer.from("bonjour"), "text/plain"));
    expect(stored.name).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("413 au-delà de la taille maximale, rien n'est écrit", async () => {
    await expect(storage.save(file(Buffer.alloc(65), "text/plain"))).rejects.toMatchObject({
      status: 413,
      code: "FILE_TOO_LARGE",
    });
    await expect(readdir(storage.root)).rejects.toThrow();
  });

  it("415 pour un type non autorisé ou un contenu qui ne correspond pas au type annoncé", async () => {
    await expect(storage.save(file(Buffer.from("x"), "application/pdf"))).rejects.toMatchObject({ status: 415 });
    await expect(storage.save(file(JPEG, "image/png"))).rejects.toMatchObject({
      status: 415,
      code: "UNSUPPORTED_FILE_TYPE",
    });
    expect((await storage.save(file(JPEG, "image/jpeg"))).name).toMatch(/\.jpg$/);
  });

  it("vérifie la signature de chaque type connu", async () => {
    const all = createStorage({
      uploadDir: join(dir, "all"),
      uploadMaxBytes: 64,
      uploadAllowedTypes: ["image/gif", "image/webp", "application/pdf"],
    });
    const webp = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBPVP8 ")]);

    expect((await all.save(file(Buffer.from("GIF89a"), "image/gif"))).name).toMatch(/\.gif$/);
    expect((await all.save(file(webp, "image/webp"))).name).toMatch(/\.webp$/);
    expect((await all.save(file(Buffer.from("%PDF-1.7"), "application/pdf"))).name).toMatch(/\.pdf$/);
    for (const type of ["image/gif", "image/webp", "application/pdf"]) {
      await expect(all.save(file(Buffer.from("RIFF....AVI "), type))).rejects.toMatchObject({ status: 415 });
    }
  });

  it("remove efface le fichier et ignore un nom forgé", async () => {
    const stored = await storage.save(file(PNG, "image/png"));
    await writeFile(join(dir, "secret"), "x");

    await storage.remove("../secret");
    await storage.remove(stored.name);
    await storage.remove(stored.name);

    expect(await readdir(storage.root)).toEqual([]);
    expect(await readFile(join(dir, "secret"), "utf8")).toBe("x");
  });

  describe("service des fichiers", () => {
    const request = (path: string | undefined): Context => ({
      method: "GET",
      path: "/files",
      params: path === undefined ? {} : { path },
      query: new Map(),
      body: undefined,
      headers: {},
      ip: "127.0.0.1",
    });

    it("sert le fichier en flux, avec son type et sa taille", async () => {
      const stored = await storage.save(file(PNG, "image/png"));

      const reply = await storage.serve("path")(request(stored.name));

      expect(reply.status).toBe(200);
      expect(reply.headers).toMatchObject({ "Content-Type": "image/png", "Content-Length": String(PNG.length) });
      expect(reply.format).toBe("raw");
      expect(reply.body).toBeInstanceOf(Readable);
      const chunks: Buffer[] = [];
      for await (const chunk of reply.body as Readable) chunks.push(Buffer.from(chunk));
      expect(Buffer.concat(chunks).equals(PNG)).toBe(true);
    });

    it("un fichier sans extension connue part en application/octet-stream", async () => {
      await mkdir(storage.root, { recursive: true });
      await writeFile(join(storage.root, "notes.bin"), "x");
      const reply = await storage.serve("path")(request("notes.bin"));
      expect(reply.headers["Content-Type"]).toBe("application/octet-stream");
      (reply.body as Readable).destroy();
    });

    it("404 pour un chemin forgé, un fichier absent, un dossier ou un paramètre manquant", async () => {
      await writeFile(join(dir, "secret"), "x");
      await mkdir(join(storage.root, "dossier"), { recursive: true });

      for (const path of ["../secret", "%2e%2e/secret", "absent.png", "dossier", undefined]) {
        await expect(storage.serve("path")(request(path))).rejects.toMatchObject({ status: 404, code: "NOT_FOUND" });
      }
    });
  });
});