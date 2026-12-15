import prompts from "prompts";
import { reportCompatibility } from "./compatibility";
import { readLocalConfig, writeLocalConfig, type LocalConfig } from "./config";
import { deleteMods } from "./deleteMods";
import { installNewMod } from "./installNewMod";
import { firstTimeSetup, settings } from "./settings";
import { updateFabricServer } from "./updateFabric";
import {
  changeVersion,
  checkForModUpdates,
  getAllModVersions,
  updateMods,
  type ModUpdateInfo,
} from "./updateMods";

const main = async () => {
  console.log("Minecraft Mod Manager");
  console.log("- - - - - - - - - - - - -");

  // load the local configuration
  const localConfig = await readLocalConfig();
  // perform first time setup
  const setupUpdated = await firstTimeSetup(localConfig);

  if (setupUpdated) {
    await writeLocalConfig(localConfig);
  }

  // check for updates to installed mods
  let modVersions = await refreshModVersions(localConfig);

  // Load the main menu
  while (true) {
    const result = await mainMenu(localConfig, modVersions);
    if (!result.continue) break;
    if (result.updated) {
      try {
        await writeLocalConfig(localConfig);
      } catch (error) {
        console.error(
          "Could not save configuration. Changes to files may already have succeeded; update mod-config.json manually:",
          error instanceof Error ? error.message : error,
        );
      }
      modVersions = await refreshModVersions(localConfig);
    }
  }
};

main();

async function refreshModVersions(
  config: LocalConfig,
): Promise<ModUpdateInfo[] | null> {
  try {
    const versions = await getAllModVersions(config);
    console.log(
      `${checkForModUpdates(versions).length} of ${versions.length} mods have updates\n`,
    );
    return versions;
  } catch (error) {
    console.error(
      "Could not load mod versions:",
      error instanceof Error ? error.message : error,
    );
    return null;
  }
}

async function mainMenu(
  localConfig: LocalConfig,
  modVersions: ModUpdateInfo[] | null,
): Promise<{ continue: boolean; updated: boolean }> {
  const next = await prompts({
    type: "select",
    name: "menuOption",
    message: "Select an option:",
    choices: [
      { title: "Update Mods", value: "updateMods" },
      { title: "Install Mod", value: "installMod" },
      { title: "Change Mod Version", value: "changeVersion" },
      { title: "Delete Mods", value: "deleteMods" },
      { title: "Update Fabric Server", value: "updateFabric" },
      { title: "Check Mod Compatibility", value: "checkCompatibility" },
      { title: "Settings", value: "settings" },
      { title: "Exit", value: "exit" },
    ],
  });

  let updated = false;

  switch (next.menuOption) {
    case "updateMods":
      // handle update mods
      if (!modVersions) {
        console.error(
          "Mod versions are unavailable; reload them before updating mods.",
        );
        modVersions = await refreshModVersions(localConfig);
        if (!modVersions) break;
      }
      updated = await updateMods(localConfig, modVersions);
      break;

    case "installMod":
      // handle install mod
      updated = await installNewMod(localConfig);
      break;

    case "changeVersion":
      // handle change mod version
      if (!modVersions) {
        console.error(
          "Mod versions are unavailable; reload them before changing versions.",
        );
        modVersions = await refreshModVersions(localConfig);
        if (!modVersions) break;
      }
      updated = await changeVersion(localConfig, modVersions);
      break;

    case "deleteMods":
      // handle delete mods
      updated = await deleteMods(localConfig);
      break;

    case "updateFabric":
      updated = await updateFabricServer(localConfig);
      break;

    case "checkCompatibility":
      await reportCompatibility(localConfig);
      break;

    case "settings":
      // handle settings
      updated = await settings(localConfig);
      break;

    case "exit":
      // handle exit
      console.log("Exiting...");
      return { continue: false, updated: false };
  }

  return { continue: true, updated };
}
