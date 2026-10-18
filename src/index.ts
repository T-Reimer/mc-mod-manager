import prompts from "prompts";
import { readLocalConfig, writeLocalConfig, type LocalConfig } from "./config";
import { deleteMods } from "./deleteMods";
import { installNewMod } from "./installNewMod";
import { firstTimeSetup, settings } from "./settings";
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
  const modVersions = await getAllModVersions(localConfig);
  const modUpdates = checkForModUpdates(modVersions);

  console.log(
    `${modUpdates.length} of ${modVersions.length} mods have updates`,
  );
  console.log("");

  // Load the main menu
  while (await mainMenu(localConfig, modVersions)) {}
};

main();

async function mainMenu(
  localConfig: LocalConfig,
  modVersions: ModUpdateInfo[],
): Promise<boolean> {
  const next = await prompts({
    type: "select",
    name: "menuOption",
    message: "Select an option:",
    choices: [
      { title: "Update Mods", value: "updateMods" },
      { title: "Install Mod", value: "installMod" },
      { title: "Change Mod Version", value: "changeVersion" },
      { title: "Delete Mods", value: "deleteMods" },
      { title: "Settings", value: "settings" },
      { title: "Exit", value: "exit" },
    ],
  });

  let updated = false;

  switch (next.menuOption) {
    case "updateMods":
      // handle update mods
      updated = await updateMods(localConfig, modVersions);
      break;

    case "installMod":
      // handle install mod
      updated = await installNewMod(localConfig);
      break;

    case "changeVersion":
      // handle change mod version
      updated = await changeVersion(localConfig, modVersions);
      break;

    case "deleteMods":
      // handle delete mods
      updated = await deleteMods(localConfig);
      break;

    case "settings":
      // handle settings
      updated = await settings(localConfig);
      break;

    case "exit":
      // handle exit
      console.log("Exiting...");
      return false;
  }

  if (updated) {
    await writeLocalConfig(localConfig);
  }

  return true;
}
