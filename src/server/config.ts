import { constants } from "node:fs";
import { access, readdir, stat } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import prompts from "prompts";
import type { LocalConfig, ServerConfig } from "../config";
import { getServerDirectory } from "../paths";

export async function resolveJavaExecutable(): Promise<string> {
  const pathEntries = (process.env.PATH || "").split(":");
  for (const directory of pathEntries) {
    if (!directory) continue;
    const candidate = join(directory, "java");
    try {
      await access(candidate, constants.X_OK);
      return resolve(candidate);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOENT" && code !== "EACCES" && code !== "ENOTDIR") {
        throw error;
      }
    }
  }
  throw new Error(
    "Java was not found on PATH. Install Java or configure server.java.",
  );
}

export async function chooseServerJar(config: LocalConfig): Promise<boolean> {
  const directory = getServerDirectory();
  const entries = await readdir(directory, { withFileTypes: true });
  const jars = await Promise.all(
    entries
      .filter((entry) => entry.isFile() && entry.name.endsWith(".jar"))
      .map(async (entry) => ({
        name: entry.name,
        modified: (await stat(join(directory, entry.name))).mtimeMs,
      })),
  );
  jars.sort((left, right) => right.modified - left.modified);
  if (jars.length === 0) {
    console.log(
      "No server JAR was found. Choose Update Fabric Server in the menu or place the server JAR beside mod_manager, then run it again.",
    );
    return false;
  }

  const selection = await prompts({
    type: "select",
    name: "jar",
    message: "Which JAR should be used to run the Minecraft server?",
    choices: jars.map(({ name }) => ({ title: name, value: name })),
  });
  if (typeof selection.jar !== "string") {
    console.log(
      "No server JAR selected. Choose Update Fabric Server in the menu to install one.",
    );
    return false;
  }

  const java = await resolveJavaExecutable();
  config.server = {
    java,
    jvmArgs: ["-Xmx2G"],
    jar: selection.jar,
    serverArgs: ["nogui"],
  };
  return true;
}

export function requireServerConfig(config: LocalConfig): {
  settings: ServerConfig;
  jarPath: string;
} {
  const settings = config.server;
  if (
    !settings ||
    typeof settings.java !== "string" ||
    !isAbsolute(settings.java) ||
    !Array.isArray(settings.jvmArgs) ||
    !settings.jvmArgs.every((argument) => typeof argument === "string") ||
    typeof settings.jar !== "string" ||
    !settings.jar ||
    !Array.isArray(settings.serverArgs) ||
    !settings.serverArgs.every((argument) => typeof argument === "string")
  ) {
    throw new Error(
      "Server is not configured. Run mod_manager and choose a server JAR first; server.java must be an absolute path.",
    );
  }
  const jarPath = resolve(getServerDirectory(), settings.jar);
  if (!jarPath.endsWith(".jar")) {
    throw new Error("Configured server.jar must name a .jar file.");
  }
  return { settings, jarPath };
}
