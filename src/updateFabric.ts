import { link, mkdtemp, open, rmdir, stat, unlink } from "node:fs/promises";
import { basename, isAbsolute, join, resolve } from "node:path";
import prompts from "prompts";
import type { LocalConfig } from "./config";
import {
  getServerVersions,
  selectMinecraftVersion,
  serverJarUrl,
} from "./fabric";
import { downloadFile } from "./modrinth";
import { getServerDirectory } from "./paths";
import { resolveJavaExecutable } from "./server/config";

export function defaultServerJarName(
  game: string,
  loader: string,
  installer: string,
): string {
  const safe = (version: string) => version.replace(/[^a-zA-Z0-9._+-]/g, "-");
  return `fabric-server-mc.${safe(game)}-loader.${safe(loader)}-launcher.${safe(installer)}.jar`;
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
  const temporaryDirectory = await mkdtemp(
    join(directory, ".fabric-download-"),
  );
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
      const tailRead = await file.read(
        tail,
        0,
        tail.length,
        size - tail.length,
      );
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
      console.error(
        `Could not clean temporary download ${temporaryDirectory}:`,
        error,
      );
    }
  }
}

export async function updateFabricServer(
  config: LocalConfig,
): Promise<boolean> {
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
        initial: getServerDirectory(),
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
    const java =
      config.server?.java && isAbsolute(config.server.java)
        ? config.server.java
        : await resolveJavaExecutable();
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
    config.server = {
      java,
      jvmArgs: config.server?.jvmArgs ?? ["-Xmx2G"],
      jar:
        resolve(directory) === getServerDirectory()
          ? filename
          : resolve(directory, filename),
      serverArgs: config.server?.serverArgs ?? ["nogui"],
    };
    return true;
  } catch (error) {
    console.error(
      "Could not download Fabric server launcher:",
      error instanceof Error ? error.message : error,
    );
    return false;
  }
}
