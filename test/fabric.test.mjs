import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import prompts from "prompts";
import { checkCompatibility } from "../src/compatibility.ts";
import { getMinecraftVersions, getServerVersions, serverJarUrl } from "../src/fabric.ts";
import { defaultServerJarName, downloadServerJar, updateFabricServer, updateScriptContents } from "../src/updateFabric.ts";
import { checkForModUpdates } from "../src/updateMods.ts";

const jar = Buffer.from("UEsDBBQAAAAAAGuojl1631ogFgAAABYAAAAUAAAATUVUQS1JTkYvTUFOSUZFU1QuTUZNYW5pZmVzdC1WZXJzaW9uOiAxLjAKUEsBAhQDFAAAAAAAa6iOXXrfWiAWAAAAFgAAABQAAAAAAAAAAAAAAIABAAAAAE1FVEEtSU5GL01BTklGRVNULk1GUEsFBgAAAAABAAEAQgAAAEgAAAAAAA==", "base64");

const config = () => ({
  modDirectory: "./mods",
  mcVersion: "1.20",
  mcLoader: "forge",
  installed: {},
});

const metadata = {
  game: [{ version: "1.21", stable: true }],
  loader: [{ loader: { version: "0.17-test", stable: false } }, { loader: { version: "0.16", stable: true } }],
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

test("Fabric metadata selects stable versions and encodes game versions", async (t) => {
  const fetchMock = mockFabricFetch(t);
  assert.deepEqual(await getMinecraftVersions(), metadata.game);
  assert.deepEqual(await getServerVersions("1.21 pre"), {
    loader: { version: "0.16", stable: true },
    installer: { version: "1.1", stable: true },
  });
  assert.ok(fetchMock.mock.calls.some((call) => String(call.arguments[0]).endsWith("/loader/1.21%20pre")));
  assert.match(serverJarUrl("1.21 pre", "0.16+build", "1.1"), /1\.21%20pre\/0\.16%2Bbuild\/1\.1\/server\/jar$/);
  assert.equal(defaultServerJarName("26.3", "0.20.0", "1.1.2"), "fabric-server-mc.26.3-loader.0.20.0-launcher.1.1.2.jar");
});

test("Fabric metadata surfaces HTTP, malformed response, and missing stable loader errors", async (t) => {
  const fetchMock = t.mock.method(globalThis, "fetch", async () => new Response("", { status: 503 }));
  await assert.rejects(getMinecraftVersions(), /503/);
  fetchMock.mock.mockImplementation(async () => Response.json([{ version: "bad" }]));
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
  const results = await checkCompatibility(local, "1.21", async (target, mod) => {
    assert.equal(target.mcLoader, "fabric");
    assert.equal(target.mcVersion, "1.21");
    if (mod === "failed") throw new Error("offline");
    if (mod === "missing") return [{ loaders: ["fabric"], game_versions: ["1.20"], version_number: "1" }];
    return [{ loaders: ["fabric"], game_versions: ["1.21"], version_number: "2" }];
  });
  assert.deepEqual(results.map(({ status, version, error }) => ({ status, version, error })), [
    { status: "available", version: "2", error: undefined },
    { status: "unavailable", version: undefined, error: undefined },
    { status: "unknown", version: undefined, error: "offline" },
  ]);
  assert.equal(local.mcLoader, "forge");
  assert.equal(local.mcVersion, "1.20");
});

test("a mod without a compatible release is not reported as having an update", () => {
  const mods = [
    { mod: "missing", currentVersion: "1", latest: null, available: [] },
    { mod: "available", currentVersion: "1", latest: { version_number: "2" }, available: [] },
  ];
  assert.deepEqual(checkForModUpdates(mods).map((mod) => mod.mod), ["available"]);
});

test("script changes only literal Fabric launcher arguments in the server directory", () => {
  const script = [
    "# java -jar fabric-server-launch.jar",
    "java -Xmx2G -jar ./fabric-server-launch.jar nogui",
    "exec java -jar '/srv/server/fabric-server-mc.1-loader.2-launcher.3.jar'",
    "java -jar /other/fabric-server-launch.jar",
    'java -jar "$LAUNCHER"',
    'java -jar fabric-server-launch.jar"$SUFFIX"',
    "java -jar fabric-server-launch.jar$(echo suffix)",
    "echo fabric-server-launch.jar",
  ].join("\n");
  const result = updateScriptContents(script, "fabric-server-new.jar", "/srv/server");
  assert.deepEqual(result.changes, [
    "./fabric-server-launch.jar -> ./fabric-server-new.jar",
    "/srv/server/fabric-server-mc.1-loader.2-launcher.3.jar -> /srv/server/fabric-server-new.jar",
  ]);
  assert.equal(result.contents, script.replace("./fabric-server-launch.jar nogui", "./fabric-server-new.jar nogui")
    .replace("/srv/server/fabric-server-mc.1-loader.2-launcher.3.jar", "/srv/server/fabric-server-new.jar"));
});

test("download refuses collisions and invalid JARs without modifying existing files", async (t) => {
  const directory = await temporaryDirectory(t);
  const fetchMock = mockFabricFetch(t);
  const path = join(directory, "server.jar");
  await writeFile(path, "old");
  await assert.rejects(downloadServerJar("https://example.test/server/jar", directory, "server.jar"), /EEXIST/);
  assert.equal(await readFile(path, "utf8"), "old");
  fetchMock.mock.mockImplementation(async () => new Response("not a jar"));
  await assert.rejects(downloadServerJar("https://example.test/server/jar", directory, "new.jar"), /ZIP signature/);
  fetchMock.mock.mockImplementation(async () => new Response(jar.subarray(0, 40)));
  await assert.rejects(downloadServerJar("https://example.test/server/jar", directory, "new.jar"), /incomplete or invalid/);
  assert.deepEqual(await readdir(directory), ["server.jar"]);
  await assert.rejects(downloadServerJar("https://example.test/server/jar", directory, "../server.jar"), /filename/);
});

test("server update retains old JAR and updates run.sh only after confirmation", async (t) => {
  const directory = await temporaryDirectory(t);
  mockFabricFetch(t);
  const oldJar = join(directory, "fabric-server-launch.jar");
  const script = join(directory, "run.sh");
  await writeFile(oldJar, "old");
  await writeFile(script, "java -jar ./fabric-server-launch.jar nogui\n", { mode: 0o755 });
  const before = (await stat(script)).mode & 0o777;
  const local = config();
  const name = "fabric-server-mc.1.21-loader.0.16-launcher.1.1.jar";
  prompts.inject(["1.21", directory, name, true, true]);
  assert.equal(await updateFabricServer(local), true);
  assert.equal(await readFile(oldJar, "utf8"), "old");
  assert.equal(await readFile(script, "utf8"), `java -jar ./${name} nogui\n`);
  assert.equal((await stat(script)).mode & 0o777, before);
  assert.equal(local.mcVersion, "1.21");
  assert.equal(local.mcLoader, "fabric");
});

test("server update leaves the script unchanged when declined and cancellation changes nothing", async (t) => {
  const directory = await temporaryDirectory(t);
  mockFabricFetch(t);
  const script = join(directory, "run.sh");
  await writeFile(script, "java -jar fabric-server-launch.jar\n");
  const local = config();
  prompts.inject(["1.21", directory, "new.jar", true, false]);
  assert.equal(await updateFabricServer(local), true);
  assert.equal(await readFile(script, "utf8"), "java -jar fabric-server-launch.jar\n");
  const other = config();
  prompts.inject(["1.21", directory, "cancel.jar", false]);
  assert.equal(await updateFabricServer(other), false);
  assert.equal(other.mcVersion, "1.20");
  assert.ok(!(await readdir(directory)).includes("cancel.jar"));
});

test("CLI persists the server version and refreshes mod data for the new version", async (t) => {
  const directory = await temporaryDirectory(t);
  const local = config();
  local.installed.example = { name: "Example", version: "one", file: "old.jar" };
  await writeFile(join(directory, "mod-config.json"), JSON.stringify(local));
  const preload = join(directory, "preload.mjs");
  const promptUrl = pathToFileURL(resolve("node_modules/prompts/index.js")).href;
  await writeFile(preload, `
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
  `);
  const result = spawnSync(process.execPath, [
    "--import", import.meta.resolve("tsx"), "--import", pathToFileURL(preload).href,
    resolve("src/index.ts"),
  ], { cwd: directory, encoding: "utf8", timeout: 15000 });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}\n${result.error ?? ""}`);
  assert.match(result.stdout, /0 of 1 mods have updates/);
  assert.match(result.stdout, /1 of 1 mods have updates/);
  assert.match(result.stdout, /Example \(example\): available: two/);
  assert.match(result.stdout, /Available: 1; unavailable: 0; unknown: 0/);
  const saved = JSON.parse(await readFile(join(directory, "mod-config.json"), "utf8"));
  assert.equal(saved.mcVersion, "1.21");
  assert.equal(saved.mcLoader, "fabric");
});
