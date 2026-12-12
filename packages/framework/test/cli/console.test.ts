import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import {
  HELP,
  runConsole,
  ServerConsole,
  type ListenTarget,
  type ServerControl,
} from "../../src/cli/console.ts";
import { createPauseSwitch } from "../../src/cli/pause.ts";

type FakeOptions = { startError?: unknown; stopError?: unknown };

/** Faux kernel : garde l'adresse demandée et note les appels. */
const fakeFactory = (options: FakeOptions = {}) => {
  const created: ListenTarget[] = [];
  const calls: string[] = [];
  const create = (target: ListenTarget): ServerControl => {
    created.push(target);
    return {
      start: async () => {
        calls.push("start");
        if (options.startError !== undefined) throw options.startError;
      },
      stop: async () => {
        calls.push("stop");
        if (options.stopError !== undefined) throw options.stopError;
      },
      address: () => ({ host: target.host ?? "0.0.0.0", port: target.port ?? 8000 }),
    };
  };
  return { create, created, calls };
};

const setup = (options: FakeOptions = {}) => {
  const lines: string[] = [];
  const fake = fakeFactory(options);
  const pause = createPauseSwitch();
  let resets = 0;
  const shell = new ServerConsole({
    create: fake.create,
    pause,
    reset: () => {
      resets += 1;
    },
    write: (line) => lines.push(line),
  });
  return { shell, lines, pause, fake, resets: () => resets };
};

describe("ServerConsole : start / stop", () => {
  it("démarre puis arrête en affichant le déroulement", async () => {
    const { shell, lines, fake, resets } = setup();
    expect(shell.state).toBe("stopped");
    await expect(shell.execute("start")).resolves.toBe(true);
    expect(shell.state).toBe("running");
    expect(resets()).toBe(1);
    await shell.execute("  STOP  ");
    expect(shell.state).toBe("stopped");
    expect(fake.calls).toEqual(["start", "stop"]);
    expect(lines).toEqual([
      "Démarrage : configuration, base de données, routes…",
      "Démarré sur http://0.0.0.0:8000",
      "Arrêt en cours : fin des requêtes en cours, fermeture de la base…",
      "Arrêté",
    ]);
  });

  it("refuse un second start et un stop sans serveur", async () => {
    const { shell, lines } = setup();
    await shell.execute("stop");
    await shell.execute("start");
    lines.length = 0;
    await shell.execute("start");
    expect(lines).toEqual(["Le serveur tourne déjà sur http://0.0.0.0:8000"]);
  });

  it("indique un stop sans serveur", async () => {
    const { shell, lines } = setup();
    await shell.execute("stop");
    expect(lines).toEqual(["Le serveur est déjà arrêté"]);
  });

  it("affiche l'échec du démarrage avec sa cause et reste arrêté", async () => {
    const error = new Error("connexion à la base impossible", { cause: new Error("ECONNREFUSED") });
    const { shell, lines } = setup({ startError: error });
    await shell.execute("start");
    expect(shell.state).toBe("stopped");
    expect(lines.at(-1)).toBe("Échec du démarrage : connexion à la base impossible (ECONNREFUSED)");
  });

  it("affiche un échec sans cause, ou une valeur qui n'est pas une erreur", async () => {
    const first = setup({ startError: new Error("listen EADDRINUSE") });
    await first.shell.execute("start");
    expect(first.lines.at(-1)).toBe("Échec du démarrage : listen EADDRINUSE");

    const second = setup({ startError: "boum" });
    await second.shell.execute("start");
    expect(second.lines.at(-1)).toBe("Échec du démarrage : boum");
  });

  it("signale un arrêt incomplet et considère le serveur arrêté", async () => {
    const { shell, lines } = setup({ stopError: new Error("fermeture de la base") });
    await shell.execute("start");
    await shell.execute("stop");
    expect(shell.state).toBe("stopped");
    expect(lines.at(-1)).toBe("Arrêt incomplet : fermeture de la base");
  });
});

describe("ServerConsole : pause / resume", () => {
  it("suspend puis reprend le service", async () => {
    const { shell, lines, pause } = setup();
    await shell.execute("start");
    lines.length = 0;
    await shell.execute("pause");
    expect(pause.paused).toBe(true);
    expect(shell.state).toBe("paused");
    await shell.execute("pause");
    await shell.execute("resume");
    expect(pause.paused).toBe(false);
    await shell.execute("resume");
    expect(lines).toEqual([
      "Mise en pause…",
      "En pause : les requêtes reçoivent 503 Service Unavailable",
      "Le serveur est déjà en pause",
      "Reprise…",
      "Service repris",
      "Le serveur n'est pas en pause",
    ]);
  });

  it("refuse la pause quand le serveur est arrêté", async () => {
    const { shell, lines, pause } = setup();
    await shell.execute("pause");
    expect(pause.paused).toBe(false);
    expect(lines).toEqual(["Le serveur est arrêté : rien à suspendre"]);
  });
});

describe("ServerConsole : port / host", () => {
  it("retient l'adresse pour le prochain démarrage", async () => {
    const { shell, lines, fake } = setup();
    await shell.execute("status");
    await shell.execute("port 8080");
    await shell.execute("status");
    await shell.execute("host 127.0.0.1");
    await shell.execute("status");
    await shell.execute("start");
    expect(fake.created).toEqual([{ port: 8080, host: "127.0.0.1" }]);
    expect(lines).toEqual([
      "État : arrêté",
      "port 8080 : pris en compte au prochain démarrage",
      "État : arrêté (prochain démarrage : port 8080)",
      "adresse 127.0.0.1 : pris en compte au prochain démarrage",
      "État : arrêté (prochain démarrage : adresse 127.0.0.1, port 8080)",
      "Démarrage : configuration, base de données, routes…",
      "Démarré sur http://127.0.0.1:8080",
    ]);
  });

  it("redémarre proprement sur le nouveau port quand le serveur tourne", async () => {
    const { shell, lines, fake, resets } = setup();
    await shell.execute("start");
    lines.length = 0;
    await shell.execute("port 9000");
    expect(fake.calls).toEqual(["start", "stop", "start"]);
    expect(fake.created).toEqual([{}, { port: 9000 }]);
    expect(resets()).toBe(2);
    expect(lines).toEqual([
      "Redémarrage sur port 9000…",
      "Arrêt en cours : fin des requêtes en cours, fermeture de la base…",
      "Arrêté",
      "Démarrage : configuration, base de données, routes…",
      "Démarré sur http://0.0.0.0:9000",
    ]);
  });

  it("garde la pause pendant un redémarrage et met les adresses IPv6 entre crochets", async () => {
    const { shell, lines } = setup();
    await shell.execute("start");
    await shell.execute("pause");
    await shell.execute("host ::1");
    expect(shell.state).toBe("paused");
    expect(lines.at(-1)).toBe(
      "Démarré sur http://[::1]:8000 (toujours en pause : resume pour reprendre)",
    );
    await shell.execute("status");
    expect(lines.at(-1)).toBe("État : en pause (503) sur http://[::1]:8000");
    await shell.execute("resume");
    await shell.execute("status");
    expect(lines.at(-1)).toBe("État : démarré sur http://[::1]:8000");
  });

  it.each(["port", "port abc", "port 0", "port 65536", "port 123456", "port 80.5"])(
    "refuse « %s »",
    async (line) => {
      const { shell, lines } = setup();
      await shell.execute(line);
      expect(lines).toEqual(["Usage : port <1-65535>"]);
    },
  );

  it("refuse host sans adresse", async () => {
    const { shell, lines } = setup();
    await shell.execute("host");
    expect(lines).toEqual(["Usage : host <adresse> (par exemple 127.0.0.1 ou 0.0.0.0)"]);
  });
});

describe("ServerConsole : help, ligne vide, inconnue, exit", () => {
  it("affiche l'aide, ignore les lignes vides et signale les commandes inconnues", async () => {
    const { shell, lines } = setup();
    await expect(shell.execute("   ")).resolves.toBe(true);
    await shell.execute("help");
    await shell.execute("demarre");
    expect(lines).toEqual([HELP, "Commande inconnue : demarre (tapez help)"]);
  });

  it("exit et quit arrêtent le serveur puis ferment la console", async () => {
    const { shell, lines, fake } = setup();
    await shell.execute("start");
    await expect(shell.execute("exit")).resolves.toBe(false);
    expect(fake.calls).toEqual(["start", "stop"]);
    expect(lines.at(-1)).toBe("Au revoir.");
    await expect(shell.execute("quit")).resolves.toBe(false);
    expect(fake.calls).toEqual(["start", "stop"]);
  });

  it("fonctionne sans fonction reset", async () => {
    const fake = fakeFactory();
    const shell = new ServerConsole({ create: fake.create, pause: createPauseSwitch(), write: () => {} });
    await shell.execute("start");
    expect(shell.state).toBe("running");
  });
});

describe("runConsole", () => {
  const streams = () => {
    const input = new PassThrough();
    const output = new PassThrough();
    let text = "";
    output.on("data", (chunk: Buffer) => {
      text += chunk.toString("utf8");
    });
    return { input, output, text: () => text };
  };

  it("lit les commandes jusqu'à exit", async () => {
    const io = streams();
    const fake = fakeFactory();
    const done = runConsole({ create: fake.create, pause: createPauseSwitch(), input: io.input, output: io.output });
    io.input.write("start\nstatus\nexit\nstart\n");
    await done;
    expect(fake.calls).toEqual(["start", "stop"]);
    const text = io.text();
    expect(text.startsWith(`${HELP}\n> `)).toBe(true);
    expect(text).toContain("Démarré sur http://0.0.0.0:8000\n> ");
    expect(text).toContain("État : démarré sur http://0.0.0.0:8000\n");
    expect(text.trimEnd().endsWith("Au revoir.")).toBe(true);
  });

  it("arrête le serveur quand l'entrée se ferme (Ctrl+D)", async () => {
    const io = streams();
    const fake = fakeFactory();
    let resets = 0;
    const done = runConsole({
      create: fake.create,
      pause: createPauseSwitch(),
      reset: () => {
        resets += 1;
      },
      input: io.input,
      output: io.output,
    });
    io.input.end("start\n");
    await done;
    expect(resets).toBe(1);
    expect(fake.calls).toEqual(["start", "stop"]);
    expect(io.text()).toContain("Arrêté");
  });

  it("se ferme proprement sur Ctrl+C en mode terminal", async () => {
    const io = streams();
    const fake = fakeFactory();
    const done = runConsole({
      create: fake.create,
      pause: createPauseSwitch(),
      input: io.input,
      output: io.output,
      terminal: true,
    });
    io.input.write("\u0003");
    await done;
    expect(io.text()).toContain("Au revoir.");
  });
});