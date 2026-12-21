import prompts from "prompts";
import type { LocalConfig } from "./config";
import { chooseServerJar } from "./server/config";

async function updateModDirectory(config: LocalConfig): Promise<boolean> {
  // get the mod directory from the user
  const modDirectory = await prompts({
    type: "text",
    name: "modDirectory",
    message: "Enter the directory where your mods are stored:",
    initial: config.modDirectory || "./mods",
  });

  if (
    modDirectory.modDirectory &&
    modDirectory.modDirectory !== config.modDirectory
  ) {
    config.modDirectory = modDirectory.modDirectory;
    return true;
  }

  return false;
}

async function updateMcVersion(config: LocalConfig): Promise<boolean> {
  const version = await prompts({
    type: "text",
    name: "mcVersion",
    message: "Enter the Minecraft version you are using:",
    initial: config.mcVersion || "26.2",
  });

  if (version.mcVersion && version.mcVersion !== config.mcVersion) {
    config.mcVersion = version.mcVersion;
    return true;
  }

  return false;
}

async function updateMcLoader(config: LocalConfig): Promise<boolean> {
  const mcLoader = await prompts({
    type: "text",
    name: "mcLoader",
    message: "Enter the mod loader you are using (e.g., 'fabric', 'forge'):",
    initial: config.mcLoader || "fabric",
  });
  if (mcLoader.mcLoader && mcLoader.mcLoader !== config.mcLoader) {
    config.mcLoader = mcLoader.mcLoader;
    return true;
  }

  return false;
}

/**
 * Performs the first-time setup for the Minecraft Mod Manager, prompting the user for necessary configuration options if they are not already set.
 *
 * @param config
 * @param check if true, will prompt existing values again
 * @returns
 */
export async function firstTimeSetup(config: LocalConfig): Promise<boolean> {
  let updated: boolean[] = [];

  if (!config.modDirectory) {
    // get the mod directory from the user
    updated.push(await updateModDirectory(config));
  }

  if (!config.mcVersion) {
    updated.push(await updateMcVersion(config));
  }

  if (!config.mcLoader) {
    updated.push(await updateMcLoader(config));
  }

  if (!config.server?.jar) {
    updated.push(await chooseServerJar(config));
  }

  return updated.some((u) => u);
}

/**
 * Opens the settings menu for the Minecraft Mod Manager
 *
 * @param config
 * @returns
 */
export async function settings(config: LocalConfig): Promise<boolean> {
  let updated: boolean[] = [];

  updated.push(await updateModDirectory(config));
  updated.push(await updateMcVersion(config));
  updated.push(await updateMcLoader(config));

  return updated.some((u) => u);
}
