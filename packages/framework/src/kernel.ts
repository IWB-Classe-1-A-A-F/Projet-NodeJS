// Kernel : cycle de vie de l'application.
//   démarrage : validation de la configuration → ouverture de la base (vérifiée) → version par
//               défaut + enregistrement des routes → serveur HTTP
//   arrêt     : plus de nouvelle connexion, les requêtes en cours se terminent, la base est fermée.
// Si une étape du démarrage échoue, ce qui était déjà ouvert est refermé avant de relancer l'erreur.

import http from "node:http";
import type { AddressInfo } from "node:net";
import type { AppConfig, Middleware } from "./contracts.ts";
import { validateConfig } from "./config/config.ts";
import {
  openDatabase as openPostgres,
  type Buildable,
  type Database,
} from "./database/database.ts";
import { bodyLimitFor, readBody, toRequestBase } from "./http/request.ts";
import { writeReply } from "./http/respond.ts";
import { createDispatcher, type Dispatcher } from "./pipeline/dispatch.ts";
import type { SerializerMap } from "./response/serializers.ts";
import { appRouter, type Router } from "./routing/router.ts";

export class KernelError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "KernelError";
  }
}

export type KernelStatus = "idle" | "starting" | "running" | "stopping" | "stopped";

/** Ce que le kernel met à disposition des routes au démarrage (dépendances passées explicitement). */
export type RoutesContext = {
  readonly config: AppConfig;
  readonly database: Database;
  /** Vrai si la base répond ; ne lève jamais d'exception. */
  readonly ping: () => Promise<boolean>;
};

export type KernelOptions = {
  /** Configuration brute (voir `configFromEnv`) : le kernel la valide au démarrage. */
  readonly config: unknown;
  /** Déclare les routes ; appelée au démarrage, après la validation de la configuration. */
  readonly routes?: (context: RoutesContext) => void | Promise<void>;
  /** Middlewares globaux, ou fonction qui les construit à partir de la configuration validée. */
  readonly middlewares?: readonly Middleware[] | ((context: RoutesContext) => readonly Middleware[]);
  readonly serializers?: SerializerMap;
  /** Registre de routes (celui de la façade `Route` par défaut). */
  readonly router?: Router;
  /** Ouvre la base ; sert aux tests, par défaut PostgreSQL via le Query Builder. */
  readonly openDatabase?: (url: string) => Database;
  /** Délai laissé aux requêtes en cours avant de couper les connexions restantes. */
  readonly shutdownTimeoutMs?: number;
};

export type ListenAddress = { readonly host: string; readonly port: number };

type Runtime = {
  readonly config: AppConfig;
  readonly database: Database;
  readonly server: http.Server;
};

const DEFAULT_SHUTDOWN_TIMEOUT_MS = 10_000;

const PING: Buildable = { toSQL: () => ({ text: "SELECT 1", values: [] }) };

const probe = (database: Database): Promise<boolean> => database.first(PING, () => true).then(() => true);

const reachable = async (database: Database): Promise<boolean> => {
  try {
    return await probe(database);
  } catch {
    return false;
  }
};

export const listenAddress = (server: { address(): string | AddressInfo | null }): ListenAddress => {
  const info = server.address();
  if (info === null || typeof info === "string") {
    throw new KernelError("adresse d'écoute indisponible");
  }
  return { host: info.address, port: info.port };
};

const listen = (server: http.Server, config: AppConfig): Promise<void> =>
  new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(config.port, config.host, () => {
      server.off("error", reject);
      resolve();
    });
  });

type ServeContext = {
  readonly dispatch: Dispatcher;
  readonly config: AppConfig;
  readonly stopping: () => boolean;
};

const serve = async (
  req: http.IncomingMessage,
  res: http.ServerResponse,
  { dispatch, config, stopping }: ServeContext,
): Promise<void> => {
  const base = toRequestBase(req);
  const read = await readBody(req, bodyLimitFor(base.headers, config));

  // Après une erreur de lecture le corps n'est pas consommé : la connexion ne doit pas être réutilisée.
  if (!read.ok || stopping()) res.setHeader("Connection", "close");

  const reply = read.ok
    ? await dispatch({ ...base, body: read.body })
    : await dispatch({ ...base, body: undefined }, read.error);
  await writeReply(res, reply);
};

export class Kernel {
  readonly #options: KernelOptions;
  #status: KernelStatus = "idle";
  #runtime: Runtime | undefined;
  #stopping: Promise<void> | undefined;

  constructor(options: KernelOptions) {
    this.#options = options;
  }

  get status(): KernelStatus {
    return this.#status;
  }

  /** Configuration validée (disponible une fois le kernel démarré). */
  get config(): AppConfig {
    return this.#started().config;
  }

  /** Base ouverte au démarrage : les contrôleurs l'obtiennent par import de ce kernel. */
  get database(): Database {
    return this.#started().database;
  }

  address(): ListenAddress {
    return listenAddress(this.#started().server);
  }

  /** Vrai si la base répond (route d'état) ; ne lève jamais d'exception une fois démarré. */
  ping(): Promise<boolean> {
    return reachable(this.#started().database);
  }

  async start(): Promise<void> {
    if (this.#status !== "idle") {
      throw new KernelError("le kernel ne peut être démarré qu'une seule fois");
    }
    this.#status = "starting";
    try {
      this.#runtime = await this.#boot();
      this.#status = "running";
    } catch (error) {
      this.#status = "stopped";
      throw error;
    }
  }

  /** Arrêt gracieux ; sans effet si le kernel n'est pas démarré, et sûr à appeler plusieurs fois. */
  stop(): Promise<void> {
    if (this.#stopping !== undefined) return this.#stopping;
    if (this.#status !== "running") return Promise.resolve();

    this.#status = "stopping";
    this.#stopping = this.#shutdown(this.#started());
    return this.#stopping;
  }

  #started(): Runtime {
    if (this.#runtime === undefined) throw new KernelError("le kernel n'est pas démarré");
    return this.#runtime;
  }

  async #boot(): Promise<Runtime> {
    const config = validateConfig(this.#options.config);
    const router = this.#options.router ?? appRouter;
    const open = this.#options.openDatabase ?? ((url: string) => openPostgres({ url }));
    const database = open(config.databaseUrl);

    try {
      try {
        await probe(database);
      } catch (error) {
        throw new KernelError("connexion à la base de données impossible (vérifier DATABASE_URL)", {
          cause: error,
        });
      }

      router.setDefaultVersion(config.apiDefaultVersion);
      const routesContext: RoutesContext = { config, database, ping: () => reachable(database) };
      await this.#options.routes?.(routesContext);

      const { middlewares } = this.#options;
      const globals = typeof middlewares === "function" ? middlewares(routesContext) : middlewares;
      const dispatch = createDispatcher({
        router,
        production: config.nodeEnv === "production",
        ...(globals === undefined ? {} : { middlewares: globals }),
        ...(this.#options.serializers === undefined ? {} : { serializers: this.#options.serializers }),
      });
      const context: ServeContext = {
        dispatch,
        config,
        stopping: () => this.#status === "stopping",
      };
      const server = http.createServer((req, res) => {
        serve(req, res, context).catch(() => res.destroy());
      });

      await listen(server, config);
      return { config, database, server };
    } catch (error) {
      await database.close().catch(() => undefined);
      throw error;
    }
  }

  async #shutdown({ server, database }: Runtime): Promise<void> {
    const closed = new Promise<void>((resolve) => server.close(() => resolve()));
    server.closeIdleConnections();
    const deadline = setTimeout(
      () => server.closeAllConnections(),
      this.#options.shutdownTimeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS,
    );

    try {
      await closed;
      await database.close();
    } finally {
      clearTimeout(deadline);
      this.#runtime = undefined;
      this.#status = "stopped";
    }
  }
}

export const createKernel = (options: KernelOptions): Kernel => new Kernel(options);

export type SignalSource = {
  once(signal: NodeJS.Signals, listener: () => void): unknown;
  off(signal: NodeJS.Signals, listener: () => void): unknown;
};

export type ShutdownOptions = {
  readonly signals?: readonly NodeJS.Signals[];
  readonly source?: SignalSource;
  /** Appelée une fois l'arrêt terminé (0) ou échoué (1) ; `process.exit` par défaut. */
  readonly exit?: (code: number) => void;
};

/** Arrête le kernel proprement à la réception de SIGTERM/SIGINT ; renvoie la fonction qui retire les écouteurs. */
export const stopOnSignals = (
  kernel: Pick<Kernel, "stop">,
  options: ShutdownOptions = {},
): (() => void) => {
  const signals = options.signals ?? ["SIGTERM", "SIGINT"];
  const source = options.source ?? process;
  const exit = options.exit ?? process.exit;

  const onSignal = (): void => {
    kernel.stop().then(
      () => exit(0),
      () => exit(1),
    );
  };
  for (const signal of signals) source.once(signal, onSignal);

  return () => {
    for (const signal of signals) source.off(signal, onSignal);
  };
};