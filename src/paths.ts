import { basename, dirname, resolve } from "node:path";
import { isSea } from "node:sea";

const invokedScript = process.argv[1] ? resolve(process.argv[1]) : "";

export function getServerDirectory(): string {
  return isSea()
    ? dirname(process.execPath)
    : resolve(process.env.MC_DIR || process.cwd());
}

export function initializeServerDirectory(): string {
  const directory = getServerDirectory();
  process.chdir(directory);
  return directory;
}

export function getSessionName(directory = getServerDirectory()): string {
  return basename(directory).replace(/[.:]/g, "_");
}

export function getManagerBinaryPath(): string {
  const binary = isSea() ? process.execPath : invokedScript;
  if (!binary)
    throw new Error("Could not determine the manager executable path.");
  return binary;
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

export function getSupervisorCommand(): string {
  const binary = getManagerBinaryPath();
  if (isSea()) return `${shellQuote(binary)} supervise`;

  const runtimeArgs = binary.endsWith(".ts")
    ? [
        "--import",
        resolve(dirname(binary), "../node_modules/tsx/dist/loader.mjs"),
      ]
    : [];
  return [
    shellQuote(process.execPath),
    ...runtimeArgs.map(shellQuote),
    shellQuote(binary),
    "supervise",
  ].join(" ");
}
