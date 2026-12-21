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

  server?: ServerConfig;
}

export interface ServerConfig {
  java: string;
  jvmArgs: string[];
  jar: string;
  serverArgs: string[];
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
  let contents: string;
  try {
    contents = await readFile(configPath, "utf-8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { ...defaultConfig, installed: {} };
    }
    throw error;
  }

  const parsed: unknown = JSON.parse(contents);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("mod-config.json must contain a JSON object.");
  }
  const config = parsed as Partial<LocalConfig>;
  return {
    ...defaultConfig,
    ...config,
    installed:
      config.installed && typeof config.installed === "object"
        ? config.installed
        : {},
  };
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
