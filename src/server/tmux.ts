import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import {
  getServerDirectory,
  getSessionName,
  getSupervisorCommand,
} from "../paths";

const execute = promisify(execFile);

export async function runTmux(args: string[]): Promise<string> {
  const { stdout } = await execute("tmux", args, {
    cwd: getServerDirectory(),
    encoding: "utf8",
  });
  return stdout;
}

export async function hasTmuxSession(): Promise<boolean> {
  try {
    await runTmux(["has-session", "-t", `=${getSessionName()}`]);
    return true;
  } catch (error) {
    const code = (error as { code?: string | number }).code;
    if (code === 1) return false;
    throw error;
  }
}

export async function createTmuxSession(): Promise<void> {
  await runTmux([
    "start-server",
    ";",
    "set-option",
    "-g",
    "history-limit",
    "50000",
    ";",
    "new-session",
    "-d",
    "-s",
    getSessionName(),
    "-c",
    getServerDirectory(),
    getSupervisorCommand(),
  ]);
  const target = `=${getSessionName()}:`;
  const options: string[][] = [
    ["set-option", "-t", target, "mouse", "on"],
    ["set-option", "-t", target, "status", "on"],
    ["set-option", "-t", target, "status-position", "top"],
    ["set-option", "-t", target, "status-style", "bg=yellow,fg=black"],
    ["set-option", "-t", target, "status-left-length", "120"],
    [
      "set-option",
      "-t",
      target,
      "status-left",
      " Detach: Ctrl-b then d  |  Scroll: mouse wheel, q to return  |  Ctrl-C RESTARTS server ",
    ],
    ["set-option", "-t", target, "status-right", ""],
    ["set-option", "-w", "-t", target, "window-status-format", ""],
    ["set-option", "-w", "-t", target, "window-status-current-format", ""],
  ];
  for (const option of options) await runTmux(option);
}

export async function sendConsoleCommand(command: string): Promise<void> {
  const target = `=${getSessionName()}:`;
  await runTmux(["send-keys", "-t", target, "-l", "--", command]);
  await runTmux(["send-keys", "-t", target, "Enter"]);
}

export async function attachTmuxSession(): Promise<void> {
  const command = process.env.TMUX ? "switch-client" : "attach-session";
  await new Promise<void>((resolve, reject) => {
    const child = spawn("tmux", [command, "-t", `=${getSessionName()}`], {
      cwd: getServerDirectory(),
      stdio: "inherit",
    });
    child.once("error", reject);
    child.once("close", (code, signal) => {
      if (code === 0) resolve();
      else {
        reject(
          new Error(
            `tmux ${command} failed (${signal ? `signal ${signal}` : `exit ${code}`}).`,
          ),
        );
      }
    });
  });
}

export async function killTmuxSession(): Promise<void> {
  await runTmux(["kill-session", "-t", `=${getSessionName()}`]);
}
