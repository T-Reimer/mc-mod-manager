import { parseArgs } from "node:util";
import prompts from "prompts";
import { reportCompatibility } from "./compatibility";
import { readLocalConfig, writeLocalConfig, type LocalConfig } from "./config";
import { deleteMods } from "./deleteMods";
import { installNewMod } from "./installNewMod";
import { getManagerBinaryPath, initializeServerDirectory } from "./paths";
import {
  attachServer,
  restartServer,
  sendServerCommand,
  serverStatus,
  startServer,
  stopServer,
} from "./server/control";
import { installCronJobs } from "./server/cron";
import { showServerLogs } from "./server/logs";
import { supervise } from "./server/supervise";
import { firstTimeSetup, settings } from "./settings";
import { updateFabricServer } from "./updateFabric";
import {
  changeVersion,
  checkForModUpdates,
  getAllModVersions,
  updateMods,
  type ModUpdateInfo,
} from "./updateMods";

const main = async (): Promise<void> => {
  try {
    initializeServerDirectory();
    const args = parseArgs({
      args: process.argv.slice(2),
      options: {
        force: { type: "boolean" },
        "if-running": { type: "boolean" },
        n: { type: "string" },
        f: { type: "boolean" },
      },
      allowPositionals: true,
    });
    const [command, ...positionals] = args.positionals;
    if (!command) {
      if (Object.keys(args.values).length > 0) {
        throw new Error("Options must follow a command.");
      }
      await runMenu();
      return;
    }

    switch (command) {
      case "start":
        ensureNoPositionals(command, positionals);
        ensureAllowedOptions(command, args.values, []);
        await startServer();
        return;
      case "stop":
        ensureNoPositionals(command, positionals);
        ensureAllowedOptions(command, args.values, ["force"]);
        await stopServer(args.values.force === true);
        return;
      case "restart":
        ensureNoPositionals(command, positionals);
        ensureAllowedOptions(command, args.values, ["if-running"]);
        await restartServer(args.values["if-running"] === true);
        return;
      case "status":
        ensureNoPositionals(command, positionals);
        ensureAllowedOptions(command, args.values, []);
        process.exitCode = await serverStatus();
        return;
      case "attach":
        ensureNoPositionals(command, positionals);
        ensureAllowedOptions(command, args.values, []);
        await attachServer();
        return;
      case "cmd":
        ensureAllowedOptions(command, args.values, ["if-running"]);
        if (positionals.length === 0)
          throw new Error("cmd requires a console command.");
        await sendServerCommand(
          positionals.join(" "),
          args.values["if-running"] === true,
        );
        return;
      case "logs": {
        ensureNoPositionals(command, positionals);
        ensureAllowedOptions(command, args.values, ["n", "f"]);
        const lines = args.values.n === undefined ? 100 : Number(args.values.n);
        if (!Number.isInteger(lines) || lines < 0) {
          throw new Error("logs -n must be a non-negative integer.");
        }
        await showServerLogs(lines, args.values.f === true);
        return;
      }
      case "cron":
        ensureNoPositionals(command, positionals);
        ensureAllowedOptions(command, args.values, []);
        await installCronJobs(getManagerBinaryPath());
        return;
      case "supervise":
        ensureNoPositionals(command, positionals);
        ensureAllowedOptions(command, args.values, []);
        await supervise();
        return;
      default:
        throw new Error(`Unknown command: ${command}`);
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
};

function ensureNoPositionals(command: string, positionals: string[]): void {
  if (positionals.length > 0)
    throw new Error(`${command} does not accept arguments.`);
}

function ensureAllowedOptions(
  command: string,
  values: Record<string, string | boolean>,
  allowed: string[],
): void {
  for (const option of Object.keys(values)) {
    if (!allowed.includes(option)) {
      throw new Error(`--${option} is not valid for ${command}.`);
    }
  }
}

const runMenu = async (): Promise<void> => {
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
  let modVersions: ModUpdateInfo[] | null = null;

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
      modVersions = null;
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
      { title: "Start Server", value: "startServer" },
      { title: "Stop Server", value: "stopServer" },
      { title: "Restart Server", value: "restartServer" },
      { title: "Attach to Server", value: "attachServer" },
      { title: "Server Status", value: "serverStatus" },
      { title: "Show Server Logs", value: "serverLogs" },
      { title: "Send Server Command", value: "serverCommand" },
      { title: "Install Cron Jobs", value: "cron" },
      { title: "Exit", value: "exit" },
    ],
  });
  if (typeof next.menuOption !== "string") {
    return { continue: false, updated: false };
  }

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

    case "startServer":
      await startServer();
      break;

    case "stopServer":
      await stopServer();
      break;

    case "restartServer":
      await restartServer();
      break;

    case "attachServer":
      await attachServer();
      break;

    case "serverStatus":
      await serverStatus();
      break;

    case "serverLogs":
      await showServerLogs();
      break;

    case "serverCommand": {
      const command = await prompts({
        type: "text",
        name: "value",
        message: "Minecraft console command:",
      });
      if (typeof command.value === "string" && command.value.length > 0) {
        await sendServerCommand(command.value);
      }
      break;
    }

    case "cron":
      await installCronJobs(getManagerBinaryPath());
      break;

    case "exit":
      // handle exit
      console.log("Exiting...");
      return { continue: false, updated: false };
  }

  return { continue: true, updated };
}
