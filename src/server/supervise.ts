import { spawn, type ChildProcess } from "node:child_process";
import { access, appendFile, mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { readLocalConfig } from "../config";
import { getServerDirectory } from "../paths";
import { requireServerConfig } from "./config";

interface ServerState {
  status: "starting" | "running" | "restarting" | "stopped";
  javaPid: number | null;
  updatedAt: string;
}

function managerDirectory(): string {
  return join(getServerDirectory(), ".mod-manager");
}

function stopFlagPath(): string {
  return join(managerDirectory(), "stop-requested");
}

async function stopRequested(): Promise<boolean> {
  try {
    await access(stopFlagPath());
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

async function log(message: string): Promise<void> {
  const directory = managerDirectory();
  await mkdir(directory, { recursive: true });
  await mkdir(join(getServerDirectory(), "logs"), { recursive: true });
  await appendFile(
    join(getServerDirectory(), "logs", "manager.log"),
    `${new Date().toISOString()} ${message}\n`,
  );
}

async function writeState(
  status: ServerState["status"],
  javaPid: number | null,
): Promise<void> {
  const directory = managerDirectory();
  await mkdir(directory, { recursive: true });
  const state: ServerState = {
    status,
    javaPid,
    updatedAt: new Date().toISOString(),
  };
  const temporary = join(directory, `state.json.${process.pid}.tmp`);
  await writeFile(temporary, JSON.stringify(state, null, 2));
  await rename(temporary, join(directory, "state.json"));
}

interface JavaExit {
  code: number | null;
  signal: NodeJS.Signals | null;
  error?: Error;
}

function runJava(
  java: string,
  args: string[],
  onSpawn: (child: ChildProcess) => void,
): Promise<JavaExit> {
  return new Promise((resolveExit, rejectExit) => {
    const child = spawn(java, args, { stdio: "inherit" });
    let launchError: Error | undefined;
    let stateWriteError: unknown;
    let stateWrite = Promise.resolve();
    const onInterrupt = () => {
      void log("Ctrl-C received; Java will restart after it exits.").catch(
        (error: unknown) =>
          console.error("Could not write manager log:", error),
      );
    };
    process.on("SIGINT", onInterrupt);
    child.on("error", (error) => {
      launchError = error;
    });
    child.on("spawn", () => {
      onSpawn(child);
      stateWrite = writeState("running", child.pid ?? null).catch(
        (error: unknown) => {
          stateWriteError = error;
          child.kill("SIGTERM");
        },
      );
    });
    child.on("close", async (code, signal) => {
      process.off("SIGINT", onInterrupt);
      try {
        await stateWrite;
        if (stateWriteError) throw stateWriteError;
        resolveExit({ code, signal, error: launchError });
      } catch (error) {
        rejectExit(error);
      }
    });
  });
}

export async function supervise(): Promise<void> {
  const { settings, jarPath } = requireServerConfig(await readLocalConfig());
  await mkdir(join(getServerDirectory(), "logs"), { recursive: true });
  await writeState("starting", null);
  const exits: number[] = [];
  let activeChild: ChildProcess | undefined;
  let stopping = false;
  const requestStop = () => {
    if (stopping) return;
    stopping = true;
    void (async () => {
      await writeFile(stopFlagPath(), "");
      await log("Stop signal received; shutting down Java.");
      activeChild?.kill("SIGTERM");
    })().catch((error: unknown) => {
      console.error("Could not record the stop request:", error);
    });
  };
  process.on("SIGTERM", requestStop);
  process.on("SIGHUP", requestStop);

  try {
    while (true) {
      if (stopping || (await stopRequested())) {
        await writeState("stopped", null);
        await log("Stop requested; supervisor exiting.");
        return;
      }

      await log(`Starting Java: ${settings.java} -jar ${settings.jar}`);
      const result = await runJava(
        settings.java,
        [...settings.jvmArgs, "-jar", jarPath, ...settings.serverArgs],
        (child) => {
          activeChild = child;
          if (stopping) child.kill("SIGTERM");
        },
      );
      activeChild = undefined;
      await writeState("restarting", null);
      await log(
        `Java exited (code=${result.code}, signal=${result.signal}${result.error ? `, error=${result.error.message}` : ""}).`,
      );

      if (stopping || (await stopRequested())) {
        await writeState("stopped", null);
        await log("Stop requested; supervisor exiting.");
        return;
      }

      const now = Date.now();
      exits.push(now);
      while (exits.length > 0 && now - exits[0]! > 120_000) exits.shift();
      if (exits.length >= 5) {
        await writeState("stopped", null);
        await log(
          "Boot-loop protection: Java exited 5 times within 2 minutes.",
        );
        return;
      }
    }
  } finally {
    process.off("SIGTERM", requestStop);
    process.off("SIGHUP", requestStop);
  }
}
