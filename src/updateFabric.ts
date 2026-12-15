import { randomUUID } from "node:crypto";
import {
  chmod,
  link,
  lstat,
  mkdtemp,
  open,
  readFile,
  rename,
  rmdir,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import prompts from "prompts";
import type { LocalConfig } from "./config";
import {
  getServerVersions,
  selectMinecraftVersion,
  serverJarUrl,
} from "./fabric";
import { downloadFile } from "./modrinth";

const launcherName = /^fabric-server(?:-[a-zA-Z0-9._+-]+)?\.jar$/;

export function defaultServerJarName(
  game: string,
  loader: string,
  installer: string,
): string {
  const safe = (version: string) => version.replace(/[^a-zA-Z0-9._+-]/g, "-");
  return `fabric-server-mc.${safe(game)}-loader.${safe(loader)}-launcher.${safe(installer)}.jar`;
}

export function updateScriptContents(
  script: string,
  newName: string,
  directory: string,
): { contents: string; changes: string[] } {
  const changes: string[] = [];
  const contents = script.replace(/^.*$/gm, (line) => {
    // Restrict changes to literal -jar arguments in straightforward Java commands.
    const match =
      /^(\s*(?:exec\s+)?(?:[^\s"'`$;&|]+\/)?java\b[^#;&|\r\n]*?\s-jar\s+)("([^"$`\r\n]+)"|'([^'\r\n]+)'|([^\s"'`$;&|<>#]+))(?=\s|$|[;&|<>])/.exec(
        line,
      );
    if (!match) return line;
    const path = match[3] ?? match[4] ?? match[5];
    if (!path) return line;
    const oldName = basename(path);
    if (!launcherName.test(oldName) || oldName === newName) return line;
    const prefix = path.slice(0, -oldName.length);
    if (prefix !== "" && prefix !== "./" && path !== join(directory, oldName)) {
      return line;
    }
    const replacement = `${prefix}${newName}`;
    changes.push(`${path} -> ${replacement}`);
    const offset = match[1]!.length;
    const argument = match[2]!;
    const quote = argument[0] === '"' || argument[0] === "'" ? argument[0] : "";
    return (
      line.slice(0, offset) +
      quote +
      replacement +
      quote +
      line.slice(offset + argument.length)
    );
  });
  return { contents, changes };
}

async function removeIfExists(path: string): Promise<void> {
  try {
    await unlink(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

export async function downloadServerJar(
  url: string,
  directory: string,
  name: string,
): Promise<void> {
  if (basename(name) !== name || !/^[a-zA-Z0-9._+-]+\.jar$/.test(name)) {
    throw new Error(
      "The launcher filename must be a .jar filename using only letters, numbers, '.', '_', '+', and '-'.",
    );
  }
  if (!(await stat(directory)).isDirectory()) {
    throw new Error("Server directory is not a directory.");
  }
  const temporaryDirectory = await mkdtemp(join(directory, ".fabric-download-"));
  const temporaryFile = join(temporaryDirectory, "launcher.jar");
  try {
    await downloadFile(url, temporaryFile);
    const file = await open(temporaryFile, "r");
    try {
      const signature = Buffer.alloc(4);
      const { bytesRead } = await file.read(signature, 0, signature.length, 0);
      if (
        bytesRead !== 4 ||
        !signature.equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))
      ) {
        throw new Error(
          "Downloaded launcher is not a valid JAR (ZIP signature missing).",
        );
      }
      const { size } = await file.stat();
      const tail = Buffer.alloc(Math.min(size, 65_557));
      const tailRead = await file.read(tail, 0, tail.length, size - tail.length);
      let end = -1;
      for (let i = tailRead.bytesRead - 22; i >= 0; i--) {
        if (
          tail.readUInt32LE(i) === 0x06054b50 &&
          i + 22 + tail.readUInt16LE(i + 20) === tailRead.bytesRead
        ) {
          end = i;
          break;
        }
      }
      if (
        end < 0 ||
        tail.readUInt16LE(end + 10) === 0 ||
        tail.readUInt32LE(end + 12) + tail.readUInt32LE(end + 16) >
          size - tail.length + end
      ) {
        throw new Error("Downloaded launcher is an incomplete or invalid JAR.");
      }
    } finally {
      await file.close();
    }
    // A hard link publishes the completed file without overwriting an existing JAR.
    await link(temporaryFile, join(directory, name));
  } finally {
    try {
      await removeIfExists(temporaryFile);
      await rmdir(temporaryDirectory);
    } catch (error) {
      console.error(`Could not clean temporary download ${temporaryDirectory}:`, error);
    }
  }
}

async function updateRunScript(
  directory: string,
  jarName: string,
): Promise<void> {
  const path = join(directory, "run.sh");
  let metadata;
  try {
    metadata = await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      console.log("No run.sh found; update your startup command manually.");
      return;
    }
    throw error;
  }
  if (!metadata.isFile()) {
    console.log("run.sh is not a regular file; update your startup command manually.");
    return;
  }
  const original = await readFile(path, "utf8");
  const { contents, changes } = updateScriptContents(original, jarName, directory);
  if (changes.length === 0) {
    console.log(
      "No previous Fabric launcher reference was safely identified in run.sh; check your startup command manually.",
    );
    return;
  }
  console.log("Proposed run.sh changes:");
  for (const change of changes) console.log(`  ${change}`);
  const confirm = await prompts({
    type: "confirm",
    name: "value",
    message: "Update run.sh to use the new launcher?",
    initial: false,
  });
  if (confirm.value !== true) {
    console.log("run.sh unchanged; update your startup command manually.");
    return;
  }
  const temporaryFile = join(directory, `.run.sh.${randomUUID()}.tmp`);
  try {
    await writeFile(temporaryFile, contents, {
      flag: "wx",
      mode: metadata.mode & 0o777,
    });
    await chmod(temporaryFile, metadata.mode & 0o777);
    if (await readFile(path, "utf8") !== original) {
      throw new Error("run.sh changed since it was read; no changes were applied");
    }
    await rename(temporaryFile, path);
    console.log("Updated run.sh.");
  } finally {
    await removeIfExists(temporaryFile);
  }
}

export async function updateFabricServer(config: LocalConfig): Promise<boolean> {
  try {
    const game = await selectMinecraftVersion();
    if (!game) {
      console.log("Fabric server update cancelled.");
      return false;
    }
    const { loader, installer } = await getServerVersions(game);
    const selection = await prompts([
      {
        type: "text",
        name: "directory",
        message: "Server directory:",
        initial: ".",
      },
      {
        type: "text",
        name: "filename",
        message: "New launcher filename:",
        initial: defaultServerJarName(game, loader.version, installer.version),
      },
    ]);
    if (!selection.directory || !selection.filename) {
      console.log("Fabric server update cancelled.");
      return false;
    }
    const directory = resolve(selection.directory);
    const filename: string = selection.filename;
    console.log(
      `Minecraft ${game}; Fabric Loader ${loader.version}; installer ${installer.version}.`,
    );
    const confirm = await prompts({
      type: "confirm",
      name: "value",
      message: `Stop the server before continuing. Download ${filename} into ${directory}?`,
      initial: false,
    });
    if (confirm.value !== true) {
      console.log("Fabric server update cancelled.");
      return false;
    }
    await downloadServerJar(
      serverJarUrl(game, loader.version, installer.version),
      directory,
      filename,
    );
    console.log(
      `Downloaded ${join(directory, filename)}. Existing JARs were retained.`,
    );
    config.mcVersion = game;
    config.mcLoader = "fabric";
    try {
      await updateRunScript(directory, filename);
    } catch (error) {
      console.error(
        "Could not update run.sh; update your startup command manually:",
        error instanceof Error ? error.message : error,
      );
    }
    return true;
  } catch (error) {
    console.error(
      "Could not download Fabric server launcher:",
      error instanceof Error ? error.message : error,
    );
    return false;
  }
}
