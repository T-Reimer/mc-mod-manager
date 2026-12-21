import { constants } from "node:fs";
import {
  access,
  mkdir,
  readFile,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { readLocalConfig } from "../config";
import { getServerDirectory } from "../paths";
import { requireServerConfig } from "./config";
import {
  attachTmuxSession,
  createTmuxSession,
  hasTmuxSession,
  killTmuxSession,
  sendConsoleCommand,
} from "./tmux";

interface ServerState {
  status: "starting" | "running" | "restarting" | "stopped";
  javaPid: number | null;
}

function statePath(): string {
  return join(getServerDirectory(), ".mod-manager", "state.json");
}

async function writeStopFlag(): Promise<void> {
  const directory = join(getServerDirectory(), ".mod-manager");
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, "stop-requested"), "");
}

async function clearStopFlag(): Promise<void> {
  try {
    await unlink(join(getServerDirectory(), ".mod-manager", "stop-requested"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

async function javaIsRunning(): Promise<boolean> {
  let state: ServerState;
  try {
    state = JSON.parse(await readFile(statePath(), "utf8")) as ServerState;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
  if (
    state.status !== "running" ||
    !Number.isInteger(state.javaPid) ||
    state.javaPid === null
  ) {
    return false;
  }
  try {
    process.kill(state.javaPid, 0);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") return false;
    if ((error as NodeJS.ErrnoException).code === "EPERM") return true;
    throw error;
  }
}

async function validateServer(): Promise<void> {
  const { settings, jarPath } = requireServerConfig(await readLocalConfig());
  const jarStat = await stat(jarPath).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new Error(`Configured server JAR does not exist: ${jarPath}`);
    }
    throw error;
  });
  if (!jarStat.isFile()) {
    throw new Error(`Configured server JAR is not a file: ${jarPath}`);
  }
  await access(settings.java, constants.X_OK);
}

export async function startServer(): Promise<void> {
  if (await hasTmuxSession()) {
    console.log("Minecraft server is already running.");
    return;
  }

  await validateServer();
  if (await hasTmuxSession()) {
    console.log("Minecraft server is already running.");
    return;
  }

  await clearStopFlag();
  if (await hasTmuxSession()) {
    console.log("Minecraft server is already running.");
    return;
  }
  try {
    await createTmuxSession();
  } catch (error) {
    if (await hasTmuxSession()) {
      console.log("Minecraft server is already running.");
      return;
    }
    throw error;
  }

  await new Promise((resolve) => setTimeout(resolve, 2_000));
  if (!(await hasTmuxSession())) {
    throw new Error("The server supervisor exited shortly after startup.");
  }
  console.log("Minecraft server started.");
}

export async function stopServer(force = false): Promise<void> {
  if (!(await hasTmuxSession())) {
    console.log("Minecraft server is stopped.");
    return;
  }
  await writeStopFlag();
  if (await javaIsRunning()) {
    try {
      await sendConsoleCommand("stop");
    } catch (error) {
      if (await hasTmuxSession()) throw error;
      console.log("Minecraft server stopped.");
      return;
    }
  }

  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    if (!(await hasTmuxSession())) {
      console.log("Minecraft server stopped.");
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }

  if (!force) {
    throw new Error(
      "Server did not stop within 120 seconds. Use stop --force to kill the tmux session.",
    );
  }
  await killTmuxSession();
  console.log("Minecraft server session killed after the stop timeout.");
}

export async function restartServer(ifRunning = false): Promise<void> {
  const running = await hasTmuxSession();
  if (ifRunning && !running) return;
  await validateServer();
  if (running) await stopServer();
  await startServer();
}

export async function serverStatus(): Promise<number> {
  const running = await hasTmuxSession();
  console.log(running ? "running" : "stopped");
  return running ? 0 : 3;
}

export async function attachServer(): Promise<void> {
  if (!(await hasTmuxSession()))
    throw new Error("Minecraft server is stopped.");
  await attachTmuxSession();
}

export async function sendServerCommand(
  command: string,
  ifRunning = false,
): Promise<void> {
  if (!(await hasTmuxSession())) {
    if (ifRunning) return;
    throw new Error("Minecraft server is stopped.");
  }
  if (!(await javaIsRunning())) {
    if (ifRunning) return;
    throw new Error("Minecraft Java process is not running.");
  }
  await sendConsoleCommand(command);
}
