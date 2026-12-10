import http from "node:http";
import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it } from "vitest";
import {
  configFromEnv,
  ConfigError,
  createKernel,
  HttpError,
  Kernel,
  KernelError,
  Route,
  listenAddress,
  Router,
  stopOnSignals,
  type Database,
  type Executor,
  type Handler,
  type KernelOptions,
  type Middleware,
  type RoutesContext,
  type Reply,
} from "../src/index.ts";

const env = {
  NODE_ENV: "test",
  HOST: "127.0.0.1",
  PORT: "0",
  DATABASE_URL: "postgres://carnet:motdepasse@localhost:5432/carnet",
  JWT_SECRET: "s".repeat(40),
  BODY_LIMIT_BYTES: "100",
};

const reply = (status: number, body: unknown = null, headers: Record<string, string> = {}): Reply => ({
  status,
  headers,
  body,
  format: "json",
});

type FakeDatabase = Database & {
  readonly state: { closed: number; pings: number; failPing: boolean };
};

const fakeDatabase = (options: { failPing?: boolean; failClose?: boolean } = {}): FakeDatabase => {
  const state = { closed: 0, pings: 0, failPing: options.failPing === true };
  const executor: Executor = {
    all: async () => [],
    first: async (_query, map) => {
      state.pings += 1;
      if (state.failPing) throw new Error("password authentication failed for user carnet");
      return map({});
    },
    run: async () => 0,
  };
    return {
    ...executor,
    transaction: (work) => work(executor),
    migrate: async () => [],
    close: async () => {
      state.closed += 1;
      if (options.failClose === true) throw new Error("close failed");
    },
    state,
  };
};

type Response = { status: number; headers: http.IncomingHttpHeaders; body: string };

const send = (
  kernel: Kernel,
  options: { method?: string; path: string; headers?: Record<string, string>; body?: string },
): Promise<Response> =>
  new Promise((resolve, reject) => {
    const { host, port } = kernel.address();
    const request = http.request(
      { host, port, method: options.method ?? "GET", path: options.path, headers: options.headers, agent: false },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () =>
          resolve({
            status: response.statusCode ?? 0,
            headers: response.headers,
            body: Buffer.concat(chunks).toString(),
          }),
        );
      },
    );
    request.on("error", reject);
    request.end(options.body);
  });

const kernels: Kernel[] = [];
const boot = async (
  options: Partial<KernelOptions> & { router?: Router } = {},
  environment: Record<string, string> = env,
): Promise<{ kernel: Kernel; database: FakeDatabase; router: Router }> => {
  const database = fakeDatabase();
  const router = options.router ?? new Router();
  const kernel = createKernel({
    config: configFromEnv(environment),
    router,
    openDatabase: () => database,
    ...options,
  });
  kernels.push(kernel);
  await kernel.start();
  return { kernel, database, router };
};

afterEach(async () => {
  await Promise.all(kernels.splice(0).map((kernel) => kernel.stop()));
});

describe("kernel : démarrage", () => {
  it("valide la configuration, ouvre la base, enregistre les routes puis écoute", async () => {
    const order: string[] = [];
    const router = new Router();
    const database = fakeDatabase();
    const kernel = createKernel({
      config: configFromEnv({ ...env, API_DEFAULT_VERSION: "v2" }),
      router,
      openDatabase: () => {
        order.push("base");
        return database;
      },
      routes: () => {
        order.push("routes");
        router.get("/hello", async () => reply(200, { hello: "world" }));
      },
    });
    kernels.push(kernel);

    expect(kernel.status).toBe("idle");
    await kernel.start();
    order.push("écoute");

    expect(order).toEqual(["base", "routes", "écoute"]);
    expect(kernel.status).toBe("running");
    expect(database.state.pings).toBe(1);
    expect(kernel.config.apiDefaultVersion).toBe("v2");
    expect(kernel.database).toBe(database);
    expect(kernel.address().host).toBe("127.0.0.1");
    expect(kernel.address().port).toBeGreaterThan(0);

    const response = await send(kernel, { path: "/v2/hello" });
    expect(response.status).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ hello: "world" });
    expect(response.headers["content-type"]).toBe("application/json; charset=utf-8");
  });

  it("passe aux routes la configuration, la base et un test de santé", async () => {
    let received: RoutesContext | undefined;
    const { kernel, database } = await boot({
      routes: (context) => {
        received = context;
      },
    });

    expect(received?.config.nodeEnv).toBe("test");
    expect(received?.database).toBe(database);
    expect(await received?.ping()).toBe(true);
    database.state.failPing = true;
    expect(await received?.ping()).toBe(false);
    expect(await kernel.ping()).toBe(false);
    database.state.failPing = false;
    expect(await kernel.ping()).toBe(true);
  });

  it("refuse le test de santé avant le démarrage", () => {
    expect(() => new Kernel({ config: configFromEnv(env) }).ping()).toThrow(/n'est pas démarré/);
  });

  it("accepte des routes déclarées de façon asynchrone et un registre par défaut", async () => {
    const router = new Router();
    const { kernel } = await boot({
      router,
      routes: async () => {
        await Promise.resolve();
        router.get("/later", async () => reply(200, "ok"));
      },
    });

    expect((await send(kernel, { path: "/later" })).status).toBe(200);
  });

  it("refuse de démarrer avec une configuration invalide, sans ouvrir la base", async () => {
    let opened = false;
    const kernel = createKernel({
      config: configFromEnv({ ...env, JWT_SECRET: "court" }),
      openDatabase: () => {
        opened = true;
        return fakeDatabase();
      },
    });

    await expect(kernel.start()).rejects.toThrow(ConfigError);
    await expect(kernel.start()).rejects.toThrow(/déjà|une seule fois/);
    expect(opened).toBe(false);
    expect(kernel.status).toBe("stopped");
  });

  it("ouvre PostgreSQL par défaut et échoue clairement quand la base est injoignable", async () => {
    const kernel = createKernel({
      config: configFromEnv({
        ...env,
        DATABASE_URL: "postgres://carnet:motdepasse@127.0.0.1:1/carnet",
      }),
      router: new Router(),
    });

    await expect(kernel.start()).rejects.toThrow(/connexion à la base de données impossible/);
    expect(kernel.status).toBe("stopped");
  });

  it("n'expose jamais le message du pilote quand la base est injoignable, et referme la base", async () => {
    const database = fakeDatabase({ failPing: true });
    const kernel = createKernel({
      config: configFromEnv(env),
      router: new Router(),
      openDatabase: () => database,
    });

    const error = await kernel.start().catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(KernelError);
    expect((error as KernelError).message).not.toContain("password");
    expect((error as KernelError).cause).toBeInstanceOf(Error);
    expect(database.state.closed).toBe(1);
  });

  it("referme la base si l'enregistrement des routes échoue", async () => {
    const database = fakeDatabase();
    const kernel = createKernel({
      config: configFromEnv(env),
      router: new Router(),
      openDatabase: () => database,
      routes: () => {
        throw new Error("nom de route déjà utilisé");
      },
    });

    await expect(kernel.start()).rejects.toThrow("nom de route déjà utilisé");
    expect(database.state.closed).toBe(1);
  });

  it("referme la base même si sa fermeture échoue lors d'un échec de démarrage", async () => {
    const database = fakeDatabase({ failClose: true });
    const kernel = createKernel({
      config: configFromEnv(env),
      router: new Router(),
      openDatabase: () => database,
      routes: () => {
        throw new Error("routes");
      },
    });

    await expect(kernel.start()).rejects.toThrow("routes");
    expect(database.state.closed).toBe(1);
  });

  it("referme la base si le port est déjà utilisé", async () => {
    const { kernel } = await boot();
    const database = fakeDatabase();
    const second = createKernel({
      config: configFromEnv({ ...env, PORT: String(kernel.address().port) }),
      router: new Router(),
      openDatabase: () => database,
    });

    await expect(second.start()).rejects.toThrow(/EADDRINUSE/);
    expect(database.state.closed).toBe(1);
    expect(second.status).toBe("stopped");
  });

  it("ne peut être démarré qu'une fois", async () => {
    const { kernel } = await boot();

    await expect(kernel.start()).rejects.toThrow(KernelError);
  });

  it("refuse l'accès à la configuration, à la base et à l'adresse avant le démarrage", () => {
    const kernel = new Kernel({ config: configFromEnv(env) });

    expect(() => kernel.config).toThrow(/n'est pas démarré/);
    expect(() => kernel.database).toThrow(KernelError);
    expect(() => kernel.address()).toThrow(KernelError);
  });
});

describe("kernel : registre global", () => {
  afterEach(() => Route.clear());

  it("utilise le registre de la façade Route quand aucun routeur n'est fourni", async () => {
    const kernel = createKernel({
      config: configFromEnv(env),
      openDatabase: () => fakeDatabase(),
      routes: () => {
        Route.get("/global", async () => reply(200, { global: true }));
      },
    });
    kernels.push(kernel);
    await kernel.start();

    const response = await send(kernel, { path: "/global" });

    expect(JSON.parse(response.body)).toEqual({ global: true });
  });
});

describe("kernel : requêtes", () => {
  const hello: Handler = async (ctx) =>
    reply(200, { params: ctx.params, query: [...ctx.query], body: ctx.body, ip: ctx.ip, route: ctx.route });

  it("transmet les paramètres, la query, le corps JSON, l'adresse IP et la route", async () => {
    const router = new Router();
    router.post("/echo/{id}", hello).name("echo");
    const { kernel } = await boot({ router });

    const response = await send(kernel, {
      method: "POST",
      path: "/echo/7?lang=fr",
      headers: { "content-type": "application/json" },
      body: '{"a":1}',
    });

    expect(JSON.parse(response.body)).toEqual({
      params: { id: "7" },
      query: [["lang", "fr"]],
      body: { a: 1 },
      ip: expect.stringContaining("127.0.0.1"),
      route: { name: "echo", version: "v1" },
    });
  });

  it("répond 404 et 405 au format d'erreur unique, avec l'en-tête Allow", async () => {
    const router = new Router();
    router.get("/only-get", hello);
    const { kernel } = await boot({ router });

    const missing = await send(kernel, { path: "/nope" });
    const wrong = await send(kernel, { method: "DELETE", path: "/only-get" });

    expect(missing.status).toBe(404);
    expect(JSON.parse(missing.body).error.code).toBe("NOT_FOUND");
    expect(wrong.status).toBe(405);
    expect(wrong.headers["allow"]).toBe("GET");
  });

  it("refuse un corps trop gros (413) et un JSON invalide (400), connexion fermée", async () => {
    const router = new Router();
    router.post("/echo", hello);
    const { kernel } = await boot({ router });

    const large = await send(kernel, {
      method: "POST",
      path: "/echo",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "x".repeat(200) }),
    });
    const invalid = await send(kernel, {
      method: "POST",
      path: "/echo",
      headers: { "content-type": "application/json" },
      body: "{",
    });

    expect(large.status).toBe(413);
    expect(large.headers["connection"]).toBe("close");
    expect(JSON.parse(large.body).error.code).toBe("PAYLOAD_TOO_LARGE");
    expect(invalid.status).toBe(400);
    expect(JSON.parse(invalid.body).error.code).toBe("INVALID_JSON");
  });

  it("applique les middlewares globaux, y compris à une erreur de lecture", async () => {
    const seen: number[] = [];
    const observe: Middleware = async (_ctx, next) => {
      const result = await next();
      seen.push(result.status);
      return result;
    };
    const router = new Router();
    router.get("/ok", hello);
    const { kernel } = await boot({ router, middlewares: [observe] });

    await send(kernel, { path: "/ok" });
    await send(kernel, {
      method: "POST",
      path: "/ok",
      headers: { "content-type": "application/json" },
      body: "{",
    });

    expect(seen).toEqual([200, 400]);
  });

  it("construit les middlewares globaux à partir de la configuration validée", async () => {
    const seen: unknown[] = [];
    const router = new Router();
    router.get("/ok", hello);
    const { kernel } = await boot({
      router,
      middlewares: ({ config }) => [
        async (_ctx, next) => {
          seen.push(config.port, config.bodyLimitBytes);
          return next();
        },
      ],
    });

    await send(kernel, { path: "/ok" });

    expect(seen).toEqual([0, 100]);
  });

  it("répond 500 générique en production et détaillé hors production", async () => {
    const failing: Handler = async () => {
      throw new Error("détail technique");
    };
    const productionRouter = new Router();
    productionRouter.get("/boom", failing);
    const developmentRouter = new Router();
    developmentRouter.get("/boom", failing);

    const { kernel: production } = await boot({ router: productionRouter }, { ...env, NODE_ENV: "production" });
    const { kernel: development } = await boot({ router: developmentRouter }, { ...env, NODE_ENV: "development" });

    expect((await send(production, { path: "/boom" })).body).not.toContain("détail technique");
    expect((await send(development, { path: "/boom" })).body).toContain("détail technique");
  });

  it("sert un format fourni par l'application et les serializers passés au kernel", async () => {
    const router = new Router();
    router.get("/export", async () => ({ ...reply(200, ["a", "b"]), format: "csv" }));
    const { kernel } = await boot({
      router,
      serializers: {
        csv: (body) => ({ contentType: "text/csv", body: Array.isArray(body) ? body.join(",") : "" }),
      },
    });

    const response = await send(kernel, { path: "/export" });

    expect(response.body).toBe("a,b");
    expect(response.headers["content-type"]).toBe("text/csv");
  });

  it("diffuse un flux de réponse", async () => {
    async function* events(): AsyncGenerator<string> {
      yield "data: 1\n\n";
      yield "data: 2\n\n";
    }
    const router = new Router();
    router.get("/stream", async () => ({ ...reply(200, null), format: "events" }));
    const { kernel } = await boot({
      router,
      serializers: { events: () => ({ contentType: "text/event-stream", body: events() }) },
    });

    const response = await send(kernel, { path: "/stream" });

    expect(response.body).toBe("data: 1\n\ndata: 2\n\n");
    expect(response.headers["content-type"]).toBe("text/event-stream");
  });

  it("coupe la connexion si la réponse ne peut pas être écrite (en-tête invalide)", async () => {
    const router = new Router();
    router.get("/bad", async () => reply(200, "x", { "X-Bad": "a\nb" }));
    const { kernel } = await boot({ router });

    await expect(send(kernel, { path: "/bad" })).rejects.toThrow();
  });

  it("lit un envoi multipart jusqu'à la taille des fichiers, pas jusqu'à celle du JSON", async () => {
    const router = new Router();
    router.post("/upload", async (ctx) =>
      reply(200, { bytes: ctx.body instanceof Uint8Array ? ctx.body.byteLength : -1 }),
    );
    const { kernel } = await boot({ router });

    const response = await send(kernel, {
      method: "POST",
      path: "/upload",
      headers: { "content-type": "multipart/form-data; boundary=x" },
      body: "x".repeat(500),
    });

    expect(JSON.parse(response.body)).toEqual({ bytes: 500 });
  });
});

describe("kernel : arrêt gracieux", () => {
  it("laisse les requêtes en cours se terminer, puis ferme la base", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started: () => void = () => undefined;
    const running = new Promise<void>((resolve) => {
      started = resolve;
    });
    const router = new Router();
    router.get("/slow", async () => {
      started();
      await gate;
      return reply(200, { done: true });
    });
    const { kernel, database } = await boot({ router });

    const pending = send(kernel, { path: "/slow" });
    await running;
    const address = kernel.address();
    const stopping = kernel.stop();
    expect(kernel.status).toBe("stopping");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(database.state.closed).toBe(0);

    release();
    const response = await pending;
    await stopping;

    expect(response.status).toBe(200);
    expect(response.headers["connection"]).toBe("close");
    expect(JSON.parse(response.body)).toEqual({ done: true });
    expect(database.state.closed).toBe(1);
    expect(kernel.status).toBe("stopped");
    await expect(
      new Promise((resolve, reject) => {
        const request = http.request({ host: address.host, port: address.port, agent: false }, resolve);
        request.on("error", reject);
        request.end();
      }),
    ).rejects.toThrow();
  });

  it("coupe les connexions restantes après le délai accordé", async () => {
    let started: () => void = () => undefined;
    const running = new Promise<void>((resolve) => {
      started = resolve;
    });
    const router = new Router();
    router.get("/never", async () => {
      started();
      return new Promise<Reply>(() => undefined);
    });
    const { kernel, database } = await boot({ router, shutdownTimeoutMs: 30 });

    const pending = send(kernel, { path: "/never" }).catch((error: unknown) => error);
    await running;
    await kernel.stop();

    expect(await pending).toBeInstanceOf(Error);
    expect(database.state.closed).toBe(1);
    expect(kernel.status).toBe("stopped");
  });

  it("stop est sûr à appeler plusieurs fois, ou sans démarrage", async () => {
    const idle = new Kernel({ config: configFromEnv(env) });
    const { kernel, database } = await boot();

    await idle.stop();
    await Promise.all([kernel.stop(), kernel.stop()]);
    await kernel.stop();

    expect(idle.status).toBe("idle");
    expect(database.state.closed).toBe(1);
  });

  it("rejette l'arrêt si la fermeture de la base échoue, mais marque le kernel arrêté", async () => {
    const database = fakeDatabase({ failClose: true });
    const kernel = createKernel({
      config: configFromEnv(env),
      router: new Router(),
      openDatabase: () => database,
    });
    kernels.push(kernel);
    await kernel.start();

    await expect(kernel.stop()).rejects.toThrow("close failed");
    expect(kernel.status).toBe("stopped");
    kernels.pop();
  });
});

describe("listenAddress", () => {
  it("lit l'adresse d'un serveur, et refuse un serveur qui n'écoute pas", () => {
    expect(listenAddress({ address: () => ({ address: "::1", family: "IPv6", port: 80 }) })).toEqual({
      host: "::1",
      port: 80,
    });
    expect(() => listenAddress({ address: () => null })).toThrow(/adresse d'écoute indisponible/);
    expect(() => listenAddress({ address: () => "/tmp/socket" })).toThrow(KernelError);
  });
});

describe("stopOnSignals", () => {
  const fakeKernel = (outcome: "ok" | "fail") => ({
    calls: 0,
    stop() {
      this.calls += 1;
      return outcome === "ok" ? Promise.resolve() : Promise.reject(new Error("échec"));
    },
  });
  const settle = () => new Promise((resolve) => setImmediate(resolve));

  it("arrête le kernel à la réception du signal puis quitte avec le code 0", async () => {
    const source = new EventEmitter();
    const kernel = fakeKernel("ok");
    const codes: number[] = [];

    stopOnSignals(kernel, { source, exit: (code) => codes.push(code) });
    source.emit("SIGTERM");
    await settle();

    expect(kernel.calls).toBe(1);
    expect(codes).toEqual([0]);
  });

  it("quitte avec le code 1 si l'arrêt échoue, et retire ses écouteurs quand on le demande", async () => {
    const source = new EventEmitter();
    const failing = fakeKernel("fail");
    const codes: number[] = [];

    const dispose = stopOnSignals(failing, { source, signals: ["SIGINT"], exit: (code) => codes.push(code) });
    source.emit("SIGINT");
    await settle();
    dispose();

    expect(codes).toEqual([1]);
    expect(source.listenerCount("SIGINT")).toBe(0);
  });

  it("utilise process, SIGTERM et SIGINT par défaut", () => {
    const before = process.listenerCount("SIGTERM");

    const dispose = stopOnSignals(fakeKernel("ok"));
    expect(process.listenerCount("SIGTERM")).toBe(before + 1);
    dispose();

    expect(process.listenerCount("SIGTERM")).toBe(before);
  });
});

describe("HttpError", () => {
  it("reste la classe d'erreur partagée avec le kernel", () => {
    expect(new HttpError(400, "X", "y").status).toBe(400);
  });
});