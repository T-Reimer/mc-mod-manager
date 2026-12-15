import type { LocalConfig } from "./config";
import { selectMinecraftVersion } from "./fabric";
import {
  filterCompatibleVersions,
  getVersionList,
  type VersionItem,
} from "./versions";

export interface CompatibilityResult {
  mod: string;
  name: string;
  status: "available" | "unavailable" | "unknown";
  version?: string;
  error?: string;
}

export async function checkCompatibility(
  config: LocalConfig,
  gameVersion: string,
  getVersions: (
    config: LocalConfig,
    mod: string,
  ) => Promise<VersionItem[]> = getVersionList,
): Promise<CompatibilityResult[]> {
  const target = { ...config, mcVersion: gameVersion, mcLoader: "fabric" };
  const results: CompatibilityResult[] = [];
  for (const [mod, installed] of Object.entries(config.installed)) {
    try {
      const versions = await getVersions(target, mod);
      const match = filterCompatibleVersions(target, versions)[0];
      results.push({
        mod,
        name: installed.name,
        status: match ? "available" : "unavailable",
        ...(match ? { version: match.version_number } : {}),
      });
    } catch (error) {
      results.push({
        mod,
        name: installed.name,
        status: "unknown",
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return results;
}

export async function reportCompatibility(config: LocalConfig): Promise<void> {
  try {
    const gameVersion = await selectMinecraftVersion();
    if (!gameVersion) {
      console.log("Compatibility check cancelled.");
      return;
    }
    const results = await checkCompatibility(config, gameVersion);
    console.log(`\nFabric mod availability for Minecraft ${gameVersion}:`);
    if (results.length === 0) console.log("No manager-tracked mods.");
    for (const result of results) {
      const detail =
        result.status === "available"
          ? `available: ${result.version}`
          : result.status === "unknown"
            ? `unknown: ${result.error}`
            : "no matching version found";
      console.log(`- ${result.name} (${result.mod}): ${detail}`);
    }
    const count = (status: CompatibilityResult["status"]) =>
      results.filter((result) => result.status === status).length;
    console.log(
      `Available: ${count("available")}; unavailable: ${count("unavailable")}; unknown: ${count("unknown")}.`,
    );
    console.log(
      "Only manager-tracked mods are checked. Modrinth metadata does not verify installed versions, untracked JARs, specific Loader versions, dependencies, or runtime compatibility.",
    );
  } catch (error) {
    console.error(
      "Could not check compatibility:",
      error instanceof Error ? error.message : error,
    );
  }
}
