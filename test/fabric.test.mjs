import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { fstatSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import prompts from "prompts";
import { checkCompatibility } from "../src/compatibility.ts";
import {
  getMinecraftVersions,
  getServerVersions,
  serverJarUrl,
} from "../src/fabric.ts";
import { editManagedCrontab } from "../src/server/cron.ts";
import { attachTmuxSession, createTmuxSession } from "../src/server/tmux.ts";
import {
  defaultServerJarName,
  downloadServerJar,
  updateFabricServer,
} from "../src/updateFabric.ts";
import { checkForModUpdates } from "../src/updateMods.ts";

const jar = Buffer.from(
  "UEsDBBQAAAAAAGuojl1631ogFgAAABYAAAAUAAAATUVUQS1JTkYvTUFOSUZFU1QuTUZNYW5pZmVzdC1WZXJzaW9uOiAxLjAKUEsBAhQDFAAAAAAAa6iOXXrfWiAWAAAAFgAAABQAAAAAAAAAAAAAAIABAAAAAE1FVEEtSU5GL01BTklGRVNULk1GUEsFBgAAAAABAAEAQgAAAEgAAAAAAA==",
  "base64",
);

const config = () => ({
  modDirectory: "./mods",
  mcVersion: "1.20",
  mcLoader: "forge",
  installed: {},
});

const metadata = {
  game: [{ version: "1.21", stable: true }],
  loader: [
    { loader: { version: "0.17-test", stable: false } },
    { loader: { version: "0.16", stable: true } },
  ],
  installer: [{ version: "1.1", stable: true }],
};

function mockFabricFetch(t) {
  return t.mock.method(globalThis, "fetch", async (input) => {
    const url = String(input);
    if (url.endsWith("/game")) return Response.json(metadata.game);
    if (url.endsWith("/installer")) return Response.json(metadata.installer);
    if (url.endsWith("/server/jar")) return new Response(jar);
    if (url.includes("/loader/")) return Response.json(metadata.loader);
    throw new Error(`Unexpected URL: ${url}`);
  });
}

async function temporaryDirectory(t) {
  const directory = await mkdtemp(join(tmpdir(), "mc-mod-manager-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test("tmux sets history before creating a session when no server is running", async (t) => {
  const directory = await temporaryDirectory(t);
  const log = join(directory, "tmux-calls");
  await writeFile(
    join(directory, "tmux"),
    `#!${process.execPath}
const { appendFileSync } = require("node:fs");
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + "\\n");
if (args[0] === "set-option" && args[1] === "-g") {
  console.error("no server running");
  process.exit(1);
}
`,
    { mode: 0o755 },
  );
  const oldPath = process.env.PATH;
  const oldDirectory = process.env.MC_DIR;
  process.env.PATH = directory;
  process.env.MC_DIR = directory;
  try {
    await createTmuxSession();
  } finally {
    if (oldPath === undefined) delete process.env.PATH;
    else process.env.PATH = oldPath;
    if (oldDirectory === undefined) delete process.env.MC_DIR;
    else process.env.MC_DIR = oldDirectory;
  }
  const calls = (await readFile(log, "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.deepEqual(calls[0].slice(0, 8), [
    "start-server",
    ";",
    "set-option",
    "-g",
    "history-limit",
    "50000",
    ";",
    "new-session",
  ]);
});

test("tmux attach inherits terminal streams, switches clients, and reports errors", async (t) => {
  const directory = await temporaryDirectory(t);
  const log = join(directory, "attach-calls");
  await writeFile(
    join(directory, "tmux"),
    `#!${process.execPath}
const { appendFileSync, fstatSync } = require("node:fs");
const streams = [0, 1, 2].map((fd) => {
  const { dev, ino } = fstatSync(fd);
  return { dev, ino };
});
appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args: process.argv.slice(2), streams }) + "\\n");
if (process.env.FAKE_TMUX_FAILURE) process.exit(7);
`,
    { mode: 0o755 },
  );
  const previous = {
    PATH: process.env.PATH,
    MC_DIR: process.env.MC_DIR,
    TMUX: process.env.TMUX,
    FAKE_TMUX_FAILURE: process.env.FAKE_TMUX_FAILURE,
  };
  process.env.PATH = directory;
  process.env.MC_DIR = directory;
  delete process.env.TMUX;
  delete process.env.FAKE_TMUX_FAILURE;
  try {
    await attachTmuxSession();
    process.env.TMUX = "existing";
    await attachTmuxSession();
    process.env.FAKE_TMUX_FAILURE = "1";
    await assert.rejects(attachTmuxSession(), /switch-client failed \(exit 7\)/);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
  const calls = (await readFile(log, "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.equal(calls[0].args[0], "attach-session");
  assert.equal(calls[1].args[0], "switch-client");
  const streams = [0, 1, 2].map((fd) => {
    const { dev, ino } = fstatSync(fd);
    return { dev, ino };
  });
  assert.deepEqual(calls[0].streams, streams);
  assert.deepEqual(calls[1].streams, streams);
});

test("Fabric metadata selects stable versions and encodes game versions", async (t) => {
  const fetchMock = mockFabricFetch(t);
  assert.deepEqual(await getMinecraftVersions(), metadata.game);
  assert.deepEqual(await getServerVersions("1.21 pre"), {
    loader: { version: "0.16", stable: true },
    installer: { version: "1.1", stable: true },
  });
  assert.ok(
    fetchMock.mock.calls.some((call) =>
      String(call.arguments[0]).endsWith("/loader/1.21%20pre"),
    ),
  );
  assert.match(
    serverJarUrl("1.21 pre", "0.16+build", "1.1"),
    /1\.21%20pre\/0\.16%2Bbuild\/1\.1\/server\/jar$/,
  );
  assert.equal(
    defaultServerJarName("26.3", "0.20.0", "1.1.2"),
    "fabric-server-mc.26.3-loader.0.20.0-launcher.1.1.2.jar",
  );
});

test("Fabric metadata surfaces HTTP, malformed response, and missing stable loader errors", async (t) => {
  const fetchMock = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response("", { status: 503 }),
  );
  await assert.rejects(getMinecraftVersions(), /503/);
  fetchMock.mock.mockImplementation(async () =>
    Response.json([{ version: "bad" }]),
  );
  await assert.rejects(getMinecraftVersions(), /Invalid Fabric Meta/);
  fetchMock.mock.mockImplementation(async (url) =>
    String(url).endsWith("/installer")
      ? Response.json(metadata.installer)
      : Response.json([{ loader: { version: "test", stable: false } }]),
  );
  await assert.rejects(getServerVersions("1.21"), /No stable Fabric Loader/);
});

test("compatibility reports matching releases, missing releases, and failed lookups independently", async () => {
  const local = config();
  local.installed = {
    works: { name: "Works", version: "old", file: "a.jar" },
    missing: { name: "Missing", version: "old", file: "b.jar" },
    failed: { name: "Failed", version: "old", file: "c.jar" },
  };
  const results = await checkCompatibility(
    local,
    "1.21",
    async (target, mod) => {
      assert.equal(target.mcLoader, "fabric");
      assert.equal(target.mcVersion, "1.21");
      if (mod === "failed") throw new Error("offline");
      if (mod === "missing")
        return [
          { loaders: ["fabric"], game_versions: ["1.20"], version_number: "1" },
        ];
      return [
        { loaders: ["fabric"], game_versions: ["1.21"], version_number: "2" },
      ];
    },
  );
  assert.deepEqual(
    results.map(({ status, version, error }) => ({ status, version, error })),
    [
      { status: "available", version: "2", error: undefined },
      { status: "unavailable", version: undefined, error: undefined },
      { status: "unknown", version: undefined, error: "offline" },
    ],
  );
  assert.equal(local.mcLoader, "forge");
  assert.equal(local.mcVersion, "1.20");
});

test("a mod without a compatible release is not reported as having an update", () => {
  const mods = [
    { mod: "missing", currentVersion: "1", latest: null, available: [] },
    {
      mod: "available",
      currentVersion: "1",
      latest: { version_number: "2" },
      available: [],
    },
  ];
  assert.deepEqual(
    checkForModUpdates(mods).map((mod) => mod.mod),
    ["available"],
  );
});

test("download refuses collisions and invalid JARs without modifying existing files", async (t) => {
  const directory = await temporaryDirectory(t);
  const fetchMock = mockFabricFetch(t);
  const path = join(directory, "server.jar");
  await writeFile(path, "old");
  await assert.rejects(
    downloadServerJar(
      "https://example.test/server/jar",
      directory,
      "server.jar",
    ),
    /EEXIST/,
  );
  assert.equal(await readFile(path, "utf8"), "old");
  fetchMock.mock.mockImplementation(async () => new Response("not a jar"));
  await assert.rejects(
    downloadServerJar("https://example.test/server/jar", directory, "new.jar"),
    /ZIP signature/,
  );
  fetchMock.mock.mockImplementation(
    async () => new Response(jar.subarray(0, 40)),
  );
  await assert.rejects(
    downloadServerJar("https://example.test/server/jar", directory, "new.jar"),
    /incomplete or invalid/,
  );
  assert.deepEqual(await readdir(directory), ["server.jar"]);
  await assert.rejects(
    downloadServerJar(
      "https://example.test/server/jar",
      directory,
      "../server.jar",
    ),
    /filename/,
  );
});

test("server update retains old JAR and records the configured server JAR", async (t) => {
  const directory = await temporaryDirectory(t);
  mockFabricFetch(t);
  const oldJar = join(directory, "fabric-server-launch.jar");
  const script = join(directory, "run.sh");
  await writeFile(oldJar, "old");
  await writeFile(script, "java -jar ./fabric-server-launch.jar nogui\n", {
    mode: 0o755,
  });
  const local = config();
  local.server = {
    java: "/usr/bin/java",
    jvmArgs: ["-Xmx2G"],
    jar: "fabric-server-launch.jar",
    serverArgs: ["nogui"],
  };
  const name = "fabric-server-mc.1.21-loader.0.16-launcher.1.1.jar";
  prompts.inject(["1.21", directory, name, true]);
  assert.equal(await updateFabricServer(local), true);
  assert.equal(await readFile(oldJar, "utf8"), "old");
  assert.equal(
    await readFile(script, "utf8"),
    "java -jar ./fabric-server-launch.jar nogui\n",
  );
  assert.equal(local.server.jar, join(directory, name));
  assert.equal(local.mcVersion, "1.21");
  assert.equal(local.mcLoader, "fabric");
});

test("server update cancellation leaves the config and files unchanged", async (t) => {
  const directory = await temporaryDirectory(t);
  mockFabricFetch(t);
  const local = config();
  local.server = {
    java: "/usr/bin/java",
    jvmArgs: ["-Xmx2G"],
    jar: "existing.jar",
    serverArgs: ["nogui"],
  };
  prompts.inject(["1.21", directory, "new.jar", false]);
  assert.equal(await updateFabricServer(local), false);
  assert.equal(local.server.jar, "existing.jar");
  const other = config();
  prompts.inject(["1.21", directory, "cancel.jar", false]);
  assert.equal(await updateFabricServer(other), false);
  assert.equal(other.mcVersion, "1.20");
  assert.ok(!(await readdir(directory)).includes("cancel.jar"));
});

test("supervisor restarts Java after console stop unless the manager stop flag is set", async (t) => {
  const directory = await temporaryDirectory(t);
  const fakeJavaScript = join(directory, "fake-java.mjs");
  const fakeJava = join(directory, "fake-java");
  await writeFile(
    fakeJavaScript,
    `
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => {
      if (chunk.includes("stop")) process.exit(0);
    });
  `,
  );
  await writeFile(
    fakeJava,
    `#!/bin/sh\nexec ${process.execPath} ${fakeJavaScript}\n`,
    { mode: 0o755 },
  );
  await writeFile(join(directory, "server.jar"), "fake");
  await writeFile(
    join(directory, "mod-config.json"),
    JSON.stringify({
      ...config(),
      server: {
        java: fakeJava,
        jvmArgs: [],
        jar: "server.jar",
        serverArgs: [],
      },
    }),
  );
  const child = spawn(
    process.execPath,
    [
      "--import",
      import.meta.resolve("tsx"),
      resolve("src/index.ts"),
      "supervise",
    ],
    {
      cwd: directory,
      env: { ...process.env, MC_DIR: directory },
      stdio: ["pipe", "ignore", "pipe"],
    },
  );
  t.after(() => child.kill("SIGTERM"));

  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    try {
      const state = JSON.parse(
        await readFile(join(directory, ".mod-manager", "state.json"), "utf8"),
      );
      if (state.status === "running") break;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 25));
      continue;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  await writeFile(join(directory, ".mod-manager", "stop-requested"), "");
  child.stdin.end("stop\n");
  const exitCode = await new Promise((resolveExit, reject) => {
    const timer = setTimeout(
      () => reject(new Error("Supervisor did not exit")),
      5_000,
    );
    child.once("error", reject);
    child.once("close", (code) => {
      clearTimeout(timer);
      resolveExit(code);
    });
  });
  assert.equal(exitCode, 0);
  assert.match(
    await readFile(join(directory, "logs", "manager.log"), "utf8"),
    /Stop requested; supervisor exiting/,
  );
});

test("supervisor stops after five rapid Java exits", async (t) => {
  const directory = await temporaryDirectory(t);
  const fakeJava = join(directory, "fake-java");
  await writeFile(fakeJava, `#!/bin/sh\nexit 1\n`, { mode: 0o755 });
  await writeFile(join(directory, "server.jar"), "fake");
  await writeFile(
    join(directory, "mod-config.json"),
    JSON.stringify({
      ...config(),
      server: {
        java: fakeJava,
        jvmArgs: [],
        jar: "server.jar",
        serverArgs: [],
      },
    }),
  );
  const result = spawnSync(
    process.execPath,
    [
      "--import",
      import.meta.resolve("tsx"),
      resolve("src/index.ts"),
      "supervise",
    ],
    {
      cwd: directory,
      env: { ...process.env, MC_DIR: directory },
      encoding: "utf8",
      timeout: 5_000,
    },
  );
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  const log = await readFile(join(directory, "logs", "manager.log"), "utf8");
  assert.match(
    log,
    /Boot-loop protection: Java exited 5 times within 2 minutes/,
  );
  assert.equal((log.match(/Starting Java/g) ?? []).length, 5);
});

test("cron block editing is idempotent and preserves other managers", () => {
  const binary = "/home/minecraft/server manager";
  const other = "'/home/other/server' start";
  const first = editManagedCrontab("MAILTO=admin@example.test\n", binary, {
    startOnBoot: true,
    warning: true,
    dailyRestart: true,
    restartTime: "00:00",
  });
  assert.match(first, /59 23 \* \* \* '\/home\/minecraft\/server manager' cmd/);
  assert.equal(
    editManagedCrontab(first, binary, {
      startOnBoot: true,
      warning: true,
      dailyRestart: true,
      restartTime: "00:00",
    }),
    first,
  );
  const withOther = first.replace(
    "# -MOD_MANAGER- end",
    `${other}\n# -MOD_MANAGER- end`,
  );
  const updated = editManagedCrontab(withOther, binary, {
    startOnBoot: false,
    warning: false,
    dailyRestart: false,
    restartTime: "04:30",
  });
  assert.match(updated, /'\/home\/other\/server' start/);
  assert.doesNotMatch(updated, /'\/home\/minecraft\/server manager'/);
});

test("cron block editing rejects malformed markers and unsafe paths", () => {
  const selection = {
    startOnBoot: false,
    warning: false,
    dailyRestart: false,
    restartTime: "04:30",
  };
  assert.throws(
    () => editManagedCrontab("# -MOD_MANAGER- start\n", "/server", selection),
    /markers/,
  );
  assert.throws(
    () => editManagedCrontab("", "/server%name", selection),
    /single quote/,
  );
});

test("CLI loads mod data lazily after the server version changes", async (t) => {
  const directory = await temporaryDirectory(t);
  const local = config();
  local.installed.example = {
    name: "Example",
    version: "one",
    file: "old.jar",
  };
  local.server = {
    java: "/usr/bin/java",
    jvmArgs: ["-Xmx2G"],
    jar: "old-server.jar",
    serverArgs: ["nogui"],
  };
  await writeFile(join(directory, "mod-config.json"), JSON.stringify(local));
  const preload = join(directory, "preload.mjs");
  const promptUrl = pathToFileURL(
    resolve("node_modules/prompts/index.js"),
  ).href;
  await writeFile(
    preload,
    `
    import prompts from ${JSON.stringify(promptUrl)};
    prompts.inject(["updateFabric", "1.21", ${JSON.stringify(directory)}, "new.jar", true, "updateMods", [], "checkCompatibility", "1.21", "exit"]);
    globalThis.fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("/game")) return Response.json(${JSON.stringify(metadata.game)});
      if (url.endsWith("/installer")) return Response.json(${JSON.stringify(metadata.installer)});
      if (url.endsWith("/server/jar")) return new Response(Buffer.from(${JSON.stringify(jar.toString("base64"))}, "base64"));
      if (url.includes("meta.fabricmc.net") && url.includes("/loader/")) return Response.json(${JSON.stringify(metadata.loader)});
      if (url.includes("api.modrinth.com")) return Response.json([
        { loaders: ["forge"], game_versions: ["1.20"], version_number: "one" },
        { loaders: ["fabric"], game_versions: ["1.21"], version_number: "two" }
      ]);
      throw new Error("Unexpected URL: " + url);
    };
  `,
  );
  const result = spawnSync(
    process.execPath,
    [
      "--import",
      import.meta.resolve("tsx"),
      "--import",
      pathToFileURL(preload).href,
      resolve("src/index.ts"),
    ],
    { cwd: directory, encoding: "utf8", timeout: 15000 },
  );
  assert.equal(
    result.status,
    0,
    `${result.stdout}\n${result.stderr}\n${result.error ?? ""}`,
  );
  assert.match(result.stdout, /1 of 1 mods have updates/);
  assert.match(result.stdout, /Example \(example\): available: two/);
  assert.match(result.stdout, /Available: 1; unavailable: 0; unknown: 0/);
  const saved = JSON.parse(
    await readFile(join(directory, "mod-config.json"), "utf8"),
  );
  assert.equal(saved.mcVersion, "1.21");
  assert.equal(saved.mcLoader, "fabric");
});
