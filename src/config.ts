import { readFile, writeFile } from "node:fs/promises";

const configPath = "./mod-config.json";

export interface LocalConfig {
  /**
   * The directory where mods are stored locally.
   */
  modDirectory: string;

  /**
   * The version of Minecraft being used.
   */
  mcVersion: string;

  /**
   * The mod loader being used (e.g., "fabric", "forge").
   */
  mcLoader: string;

  installed: Record<
    string,
    {
      name: string;
      version: string;
      file: string;
    }
  >;
}

const defaultConfig: LocalConfig = {
  modDirectory: "",
  mcVersion: "",
  mcLoader: "",
  installed: {},
};

/**
 * Reads the local mod configuration from the `mod-config.json` file.
 *
 * @returns
 */
export async function readLocalConfig(): Promise<LocalConfig> {
  try {
    const contents = await readFile(configPath, "utf-8");
    const config = JSON.parse(contents);
    return config;
  } catch {
    return defaultConfig;
  }
}

/**
 * Writes the local mod configuration to the `mod-config.json` file.
 *
 * @param config
 */
export async function writeLocalConfig(config: LocalConfig): Promise<void> {
  const contents = JSON.stringify(config, null, 4);
  await writeFile(configPath, contents, "utf-8");
}
