import prompts from "prompts";
import type { LocalConfig } from "./config";
import { downloadMod } from "./downloadMod";
import { getVersionList, selectVersion } from "./versions";

/**
 * Installs a new mod by prompting the user for the mod ID and selecting a compatible version.
 *
 * returns true if new mod was successfully installed, false otherwise.
 *
 * @param localConfig
 * @returns
 */
export async function installNewMod(localConfig: LocalConfig) {
  const mod = await prompts({
    type: "text",
    name: "mod",
    message: "Enter mod id (found in url):",
  });

  if (!mod.mod) {
    console.log("Aborting install.");
    return false;
  }

  try {
    // get the list of versions
    const versions = await getVersionList(localConfig, mod.mod);
    const version = await selectVersion(localConfig, versions);

    if (!version) {
      console.log("Aborting install.");
      return false;
    }

    // install the selected version of the mod
    const updated = await downloadMod(localConfig, mod.mod, version);

    return updated;
  } catch (err) {
    console.error(`Failed to install mod: ${mod.mod}`);
    if (err instanceof Error) {
      console.error(`${err.name}: ${err.message}`);
    } else {
      console.error(err);
    }
  }

  return false;
}
