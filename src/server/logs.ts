import { open, stat } from "node:fs/promises";
import { join } from "node:path";
import { getServerDirectory } from "../paths";

function logPath(): string {
  return join(getServerDirectory(), "logs", "latest.log");
}

async function readTail(path: string, lines: number): Promise<string> {
  if (lines === 0) return "";
  const file = await open(path, "r");
  try {
    const { size } = await file.stat();
    const chunks: Buffer[] = [];
    let position = size;
    let lineCount = 0;
    while (position > 0 && lineCount <= lines) {
      const length = Math.min(64 * 1024, position);
      position -= length;
      const chunk = Buffer.alloc(length);
      const { bytesRead } = await file.read(chunk, 0, length, position);
      chunks.unshift(chunk.subarray(0, bytesRead));
      lineCount +=
        chunk.subarray(0, bytesRead).toString("utf8").split("\n").length - 1;
    }
    const text = Buffer.concat(chunks).toString("utf8");
    const entries = text.split("\n");
    if (entries.at(-1) === "") entries.pop();
    return entries.slice(-lines).join("\n");
  } finally {
    await file.close();
  }
}

export async function showServerLogs(
  lines = 100,
  follow = false,
): Promise<void> {
  if (!Number.isInteger(lines) || lines < 0) {
    throw new Error("The log line count must be a non-negative integer.");
  }
  const path = logPath();
  const initial = await readTail(path, lines);
  if (initial) console.log(initial);
  if (!follow) return;

  let metadata = await stat(path);
  let offset = metadata.size;
  while (true) {
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    try {
      const current = await stat(path);
      if (
        current.ino !== metadata.ino ||
        current.dev !== metadata.dev ||
        current.size < offset
      ) {
        metadata = current;
        offset = 0;
      } else {
        metadata = current;
      }
      if (metadata.size <= offset) continue;

      const file = await open(path, "r");
      try {
        const length = metadata.size - offset;
        const buffer = Buffer.alloc(length);
        const { bytesRead } = await file.read(buffer, 0, length, offset);
        if (bytesRead > 0) process.stdout.write(buffer.subarray(0, bytesRead));
        offset += bytesRead;
      } finally {
        await file.close();
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
}
