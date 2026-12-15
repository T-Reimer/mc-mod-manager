import type { LocalConfig } from "./config";
import { downloadMod } from "./downloadMod";
import { selectMods } from "./select";
import {
  filterCompatibleVersions,
  getVersionList,
  selectVersion,
  type VersionItem,
} from "./versions";

export interface ModUpdateInfo {
  mod: string;
  currentVersion: string;
  latest: VersionItem | null;
  available: VersionItem[];
}

/**
 * Get all mod versions for the installed mods
 *
 * @param localConfig
 * @returns
 */
export async function getAllModVersions(
  localConfig: LocalConfig,
): Promise<ModUpdateInfo[]> {
  const versions: ModUpdateInfo[] = [];

  for (const mod in localConfig.installed) {
    const currentVersion = localConfig.installed[mod]?.version;
    const availableVersions = await getVersionList(localConfig, mod);

    const compatible = filterCompatibleVersions(localConfig, availableVersions);
    const latest = compatible[0] || null;

    versions.push({
      mod,
      currentVersion: currentVersion || "",
      latest,
      available: availableVersions,
    });
  }

  return versions;
}

/**
 * Checks for updates to the installed mods and returns a list of mods that have newer versions available.
 *
 * @param localConfig
 * @returns
 */
export function checkForModUpdates(
  modVersions: ModUpdateInfo[],
): ModUpdateInfo[] {
  const updates: ModUpdateInfo[] = [];

  for (const modInfo of modVersions) {
    if (
      modInfo.latest &&
      modInfo.currentVersion !== modInfo.latest.version_number
    ) {
      updates.push(modInfo);
    }
  }

  return updates;
}

/**
 * Updates the list of installed mods with their latest available versions.
 *
 * @param localConfig
 * @param modUpdates
 */
export async function updateMods(
  localConfig: LocalConfig,
  modUpdates: ModUpdateInfo[],
): Promise<boolean> {
  const selectedMods = await selectMods(
    modUpdates.map((mod) => ({
      title: `${mod.mod} v${mod.currentVersion} (latest: ${mod.latest?.version_number ?? "none available"})`,
      value: mod.mod,
      selected: !!mod.latest && mod.currentVersion !== mod.latest.version_number,
    })),
  );

  if (selectedMods.length === 0) {
    console.log("No mods selected.");
    return false;
  }

  let changed = false;

  console.log("");
  for (const item of selectedMods) {
    // perform the update logic here
    const modUpdateInfo = modUpdates.find((mod) => mod.mod === item);
    if (!modUpdateInfo || !modUpdateInfo.latest) {
      continue;
    }

    await downloadMod(localConfig, item, modUpdateInfo.latest);
    changed = true;
  }
  console.log("");
  return changed;
}

/**
 * Change selected mods versions to a specific version
 *
 * @param localConfig
 * @param modVersions
 */
export async function changeVersion(
  localConfig: LocalConfig,
  modVersions: ModUpdateInfo[],
): Promise<boolean> {
  const mods = await selectMods(
    modVersions.map((mod) => ({
      title: `${mod.mod} v${mod.currentVersion} (latest: ${mod.latest?.version_number ?? "none available"})`,
      value: mod.mod,
    })),
  );

  if (mods.length === 0) {
    console.log("No mods selected.");
    return false;
  }

  let changes = false;

  for (const mod of mods) {
    const modInfo = modVersions.find((m) => m.mod === mod);
    if (!modInfo) {
      continue;
    }

    const availableVersions = modInfo.available;
    const selectedVersion = await selectVersion(localConfig, availableVersions);
    if (selectedVersion) {
      if (await downloadMod(localConfig, mod, selectedVersion)) {
        changes = true;
      }
    }
  }

  return changes;
}
