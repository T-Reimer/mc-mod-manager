import { execFile, spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import prompts from "prompts";
import { getServerDirectory } from "../paths";

const startMarker = "# -MOD_MANAGER- start";
const endMarker = "# -MOD_MANAGER- end";

export interface CronSelection {
  startOnBoot: boolean;
  warning: boolean;
  dailyRestart: boolean;
  restartTime: string;
}

function quoteBinary(binary: string): string {
  if (binary.includes("'") || /[%\r\n]/.test(binary)) {
    throw new Error(
      "The manager path cannot contain a single quote, '%', or newline.",
    );
  }
  return `'${binary}'`;
}

function cronPrefix(line: string): string | null {
  if (line.startsWith("@reboot ")) return "@reboot ";
  const match = /^(\S+\s+\S+\s+\S+\s+\S+\s+\S+) /.exec(line);
  return match?.[1] ? `${match[1]} ` : null;
}

function isOwnedLine(line: string, binary: string): boolean {
  const prefix = cronPrefix(line);
  return prefix !== null && line.startsWith(`${prefix}'${binary}' `);
}

function getExistingJobs(
  lines: string[],
  binary: string,
): {
  startOnBoot: boolean;
  warning: boolean;
  dailyRestart: boolean;
  restartTime: string;
} {
  const executable = `'${binary}'`;
  const restart = lines.find((line) =>
    line.endsWith(`${executable} restart --if-running`),
  );
  const warning = lines.some((line) =>
    line.endsWith(
      `${executable} cmd --if-running 'say Server restarting in 1 minute'`,
    ),
  );
  const match = restart ? /^(\d{1,2}) (\d{1,2}) \* \* \* /.exec(restart) : null;
  const minute = match?.[1] ?? "30";
  const hour = match?.[2] ?? "4";
  return {
    startOnBoot: lines.some((line) => line === `@reboot ${executable} start`),
    warning,
    dailyRestart: !!restart,
    restartTime: `${hour.padStart(2, "0")}:${minute.padStart(2, "0")}`,
  };
}

function validateTime(value: string): { hour: number; minute: number } {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  if (!match) throw new Error("Restart time must be in 24-hour HH:MM format.");
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

export function editManagedCrontab(
  existing: string,
  binary: string,
  selection: CronSelection,
): string {
  const executable = quoteBinary(binary);
  const lines = existing.replace(/\r\n/g, "\n").split("\n");
  if (lines.at(-1) === "") lines.pop();
  const starts = lines.flatMap((line, index) =>
    line === startMarker ? [index] : [],
  );
  const ends = lines.flatMap((line, index) =>
    line === endMarker ? [index] : [],
  );
  if (
    starts.length > 1 ||
    ends.length > 1 ||
    starts.length !== ends.length ||
    (starts.length === 1 && starts[0]! >= ends[0]!)
  ) {
    throw new Error("Managed crontab markers are duplicated or unpaired.");
  }

  const managedLines: string[] = [];
  if (selection.startOnBoot) managedLines.push(`@reboot ${executable} start`);
  const restartEnabled = selection.dailyRestart || selection.warning;
  if (restartEnabled) {
    const { hour, minute } = validateTime(selection.restartTime);
    if (selection.warning) {
      const warningMinutes = (hour * 60 + minute + 1439) % 1440;
      managedLines.push(
        `${warningMinutes % 60} ${Math.floor(warningMinutes / 60)} * * * ${executable} cmd --if-running 'say Server restarting in 1 minute'`,
      );
    }
    if (selection.dailyRestart || selection.warning) {
      managedLines.push(
        `${minute} ${hour} * * * ${executable} restart --if-running`,
      );
    }
  }

  if (starts.length === 0) {
    if (managedLines.length === 0) return existing;
    return [
      ...lines,
      ...(lines.length > 0 ? [""] : []),
      startMarker,
      ...managedLines,
      endMarker,
      "",
    ].join("\n");
  }

  const start = starts[0]!;
  const end = ends[0]!;
  const retained = lines
    .slice(start + 1, end)
    .filter((line) => !isOwnedLine(line, binary));
  if (retained.some((line) => line.trim() !== "") || managedLines.length > 0) {
    return [
      ...lines.slice(0, start),
      startMarker,
      ...retained,
      ...managedLines,
      endMarker,
      ...lines.slice(end + 1),
      "",
    ].join("\n");
  }
  return [...lines.slice(0, start), ...lines.slice(end + 1), ""].join("\n");
}

async function readCrontab(): Promise<string> {
  try {
    const { stdout } = await new Promise<{ stdout: string }>(
      (resolve, reject) => {
        execFile(
          "crontab",
          ["-l"],
          { encoding: "utf8" },
          (error, stdout, stderr) => {
            if (error) {
              Object.assign(error, { stderr });
              reject(error);
            } else {
              resolve({ stdout });
            }
          },
        );
      },
    );
    return stdout;
  } catch (error) {
    const stderr =
      (error as NodeJS.ErrnoException & { stderr?: string }).stderr ?? "";
    if (/no crontab for/i.test(stderr)) return "";
    throw new Error(`Could not read crontab: ${stderr || String(error)}`);
  }
}

async function writeCrontab(contents: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn("crontab", ["-"], {
      stdio: ["pipe", "ignore", "pipe"],
    });
    let stderr = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else
        reject(
          new Error(`Could not install crontab: ${stderr || `exit ${code}`}`),
        );
    });
    child.stdin.end(contents);
  });
}

export async function installCronJobs(binaryPath: string): Promise<void> {
  quoteBinary(binaryPath);
  const current = await readCrontab();
  const lines = current.replace(/\r\n/g, "\n").split("\n");
  const starts = lines.flatMap((line, index) =>
    line === startMarker ? [index] : [],
  );
  const ends = lines.flatMap((line, index) =>
    line === endMarker ? [index] : [],
  );
  if (
    starts.length > 1 ||
    ends.length > 1 ||
    starts.length !== ends.length ||
    (starts.length === 1 && starts[0]! >= ends[0]!)
  ) {
    throw new Error("Managed crontab markers are duplicated or unpaired.");
  }
  const existingLines =
    starts.length === 1 ? lines.slice(starts[0]! + 1, ends[0]!) : [];
  const existing = getExistingJobs(existingLines, binaryPath);
  const selection = await prompts({
    type: "multiselect",
    name: "jobs",
    message: "Select cron jobs to install:",
    choices: [
      {
        title: "Start on host reboot",
        value: "startOnBoot",
        selected: existing.startOnBoot,
      },
      {
        title: "Restart warning, 1 minute before daily restart",
        value: "warning",
        selected: existing.warning,
      },
      {
        title: "Daily restart",
        value: "dailyRestart",
        selected: existing.dailyRestart,
      },
    ],
    instructions: false,
  });
  if (!Array.isArray(selection.jobs)) return;
  const selected = new Set<string>(selection.jobs);
  const dailyRestart = selected.has("dailyRestart") || selected.has("warning");
  let restartTime = existing.restartTime;
  if (dailyRestart) {
    const answer = await prompts({
      type: "text",
      name: "time",
      message: "Daily restart time (HH:MM):",
      initial: existing.restartTime,
    });
    if (typeof answer.time !== "string") return;
    validateTime(answer.time);
    restartTime = answer.time;
  }

  const updated = editManagedCrontab(current, binaryPath, {
    startOnBoot: selected.has("startOnBoot"),
    warning: selected.has("warning") && dailyRestart,
    dailyRestart: selected.has("dailyRestart"),
    restartTime,
  });
  if (updated === current) return;

  const backupDirectory = join(getServerDirectory(), ".mod-manager");
  await mkdir(backupDirectory, { recursive: true });
  await writeFile(join(backupDirectory, "crontab.bak"), current);
  await writeCrontab(updated);
  console.log("Cron jobs updated.");
}
