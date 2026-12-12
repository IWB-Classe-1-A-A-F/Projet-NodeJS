// Interface de commande : pilote le serveur pendant qu'il tourne.
//   start, stop, pause, resume, port <n>, host <adresse>, status, help, exit
// Chaque commande affiche ce qu'elle fait puis son résultat.
// Un kernel ne démarre qu'une fois : chaque démarrage en crée donc un nouveau, après `reset`
// (vidage du registre de routes, pour que les routes puissent être déclarées à nouveau).
import { createInterface } from "node:readline";
import type { PauseSwitch } from "./pause.ts";

/** Ce dont la console a besoin d'un kernel. */
export type ServerControl = {
  start(): Promise<void>;
  stop(): Promise<void>;
  address(): { readonly host: string; readonly port: number };
};

/** Adresse d'écoute demandée avec `host` et `port` ; absente, celle de la configuration. */
export type ListenTarget = { readonly host?: string; readonly port?: number };

export type ConsoleState = "stopped" | "running" | "paused";

export type ConsoleOptions = {
  /** Crée un nouveau kernel pour l'adresse demandée. */
  readonly create: (target: ListenTarget) => ServerControl;
  readonly pause: PauseSwitch;
  /** Appelée avant chaque démarrage (par exemple `Route.clear`). */
  readonly reset?: () => void;
  readonly write: (line: string) => void;
};

export const HELP = [
  "Commandes :",
  "  start            démarre le serveur",
  "  stop             arrête le serveur (requêtes en cours terminées, base fermée)",
  "  pause            suspend le service : les requêtes reçoivent 503",
  "  resume           reprend le service après une pause",
  "  port <1-65535>   change le port d'écoute (redémarre si le serveur tourne)",
  "  host <adresse>   change l'adresse d'écoute (redémarre si le serveur tourne)",
  "  status           affiche l'état du serveur",
  "  help             affiche cette aide",
  "  exit             arrête le serveur et quitte",
].join("\n");

const url = ({ host, port }: { readonly host: string; readonly port: number }): string =>
  `http://${host.includes(":") ? `[${host}]` : host}:${port}`;

const describe = (error: unknown): string => {
  if (!(error instanceof Error)) return String(error);
  return error.cause instanceof Error ? `${error.message} (${error.cause.message})` : error.message;
};

const parsePort = (value: string | undefined): number | undefined => {
  if (value === undefined || !/^\d{1,5}$/.test(value)) return undefined;
  const port = Number(value);
  return port >= 1 && port <= 65535 ? port : undefined;
};

export class ServerConsole {
  readonly #options: ConsoleOptions;
  #server: ServerControl | undefined;
  #target: ListenTarget = {};

  constructor(options: ConsoleOptions) {
    this.#options = options;
  }

  get state(): ConsoleState {
    if (this.#server === undefined) return "stopped";
    return this.#options.pause.paused ? "paused" : "running";
  }

  /** Exécute une ligne ; renvoie `false` quand la console doit se fermer. */
  async execute(line: string): Promise<boolean> {
    const [name = "", ...args] = line.trim().split(/\s+/);
    switch (name.toLowerCase()) {
      case "":
        return true;
      case "start":
        await this.#start();
        return true;
      case "stop":
        await this.#stop();
        return true;
      case "pause":
        this.#pause();
        return true;
      case "resume":
        this.#resume();
        return true;
      case "port":
        await this.#changePort(args[0]);
        return true;
      case "host":
        await this.#changeHost(args[0]);
        return true;
      case "status":
        this.#status();
        return true;
      case "help":
        this.#write(HELP);
        return true;
      case "exit":
      case "quit":
        await this.close();
        return false;
      default:
        this.#write(`Commande inconnue : ${name} (tapez help)`);
        return true;
    }
  }

  /** Arrête le serveur s'il tourne ; appelée aussi quand l'entrée se ferme (Ctrl+C, Ctrl+D). */
  async close(): Promise<void> {
    if (this.#server !== undefined) await this.#stop();
    this.#write("Au revoir.");
  }

  #write(line: string): void {
    this.#options.write(line);
  }

  async #start(): Promise<void> {
    if (this.#server !== undefined) {
      this.#write(`Le serveur tourne déjà sur ${url(this.#server.address())}`);
      return;
    }
    this.#write("Démarrage : configuration, base de données, routes…");
    this.#options.reset?.();
    const server = this.#options.create(this.#target);
    try {
      await server.start();
    } catch (error) {
      this.#write(`Échec du démarrage : ${describe(error)}`);
      return;
    }
    this.#server = server;
    const paused = this.#options.pause.paused ? " (toujours en pause : resume pour reprendre)" : "";
    this.#write(`Démarré sur ${url(server.address())}${paused}`);
  }

  async #stop(): Promise<void> {
    const server = this.#server;
    if (server === undefined) {
      this.#write("Le serveur est déjà arrêté");
      return;
    }
    this.#write("Arrêt en cours : fin des requêtes en cours, fermeture de la base…");
    this.#server = undefined;
    try {
      await server.stop();
      this.#write("Arrêté");
    } catch (error) {
      this.#write(`Arrêt incomplet : ${describe(error)}`);
    }
  }

  #pause(): void {
    if (this.#server === undefined) {
      this.#write("Le serveur est arrêté : rien à suspendre");
      return;
    }
    if (this.#options.pause.paused) {
      this.#write("Le serveur est déjà en pause");
      return;
    }
    this.#write("Mise en pause…");
    this.#options.pause.pause();
    this.#write("En pause : les requêtes reçoivent 503 Service Unavailable");
  }

  #resume(): void {
    if (!this.#options.pause.paused) {
      this.#write("Le serveur n'est pas en pause");
      return;
    }
    this.#write("Reprise…");
    this.#options.pause.resume();
    this.#write("Service repris");
  }

  async #changePort(value: string | undefined): Promise<void> {
    const port = parsePort(value);
    if (port === undefined) {
      this.#write("Usage : port <1-65535>");
      return;
    }
    this.#target = { ...this.#target, port };
    await this.#applyTarget(`port ${port}`);
  }

  async #changeHost(value: string | undefined): Promise<void> {
    if (value === undefined) {
      this.#write("Usage : host <adresse> (par exemple 127.0.0.1 ou 0.0.0.0)");
      return;
    }
    this.#target = { ...this.#target, host: value };
    await this.#applyTarget(`adresse ${value}`);
  }

  async #applyTarget(label: string): Promise<void> {
    if (this.#server === undefined) {
      this.#write(`${label} : pris en compte au prochain démarrage`);
      return;
    }
    this.#write(`Redémarrage sur ${label}…`);
    await this.#stop();
    await this.#start();
  }

  #status(): void {
    if (this.#server === undefined) {
      const { host, port } = this.#target;
      const next = [host === undefined ? "" : `adresse ${host}`, port === undefined ? "" : `port ${port}`]
        .filter((part) => part !== "")
        .join(", ");
      this.#write(`État : arrêté${next === "" ? "" : ` (prochain démarrage : ${next})`}`);
      return;
    }
    const state = this.#options.pause.paused ? "en pause (503)" : "démarré";
    this.#write(`État : ${state} sur ${url(this.#server.address())}`);
  }
}

export type RunConsoleOptions = Omit<ConsoleOptions, "write"> & {
  /** `process.stdin` et `process.stdout` pour un vrai terminal. */
  readonly input: NodeJS.ReadableStream;
  readonly output: NodeJS.WritableStream;
  /** Mode terminal de readline ; déduit de la sortie par défaut. */
  readonly terminal?: boolean;
};

/** Lit les commandes ligne par ligne jusqu'à `exit`, Ctrl+C ou la fin de l'entrée. */
export const runConsole = async (options: RunConsoleOptions): Promise<void> => {
  const { input, output } = options;
  const lines = createInterface({
    input,
    output,
    prompt: "> ",
    ...(options.terminal === undefined ? {} : { terminal: options.terminal }),
  });
  lines.on("SIGINT", () => lines.close());

  const write = (line: string): void => {
    output.write(`${line}\n`);
  };
  const shell = new ServerConsole({
    create: options.create,
    pause: options.pause,
    ...(options.reset === undefined ? {} : { reset: options.reset }),
    write,
  });
  write(HELP);
  lines.prompt();

  let open = true;
  for await (const line of lines) {
    open = await shell.execute(line);
    if (!open) break;
    lines.prompt();
  }
  if (open) await shell.close();
  lines.close();
};