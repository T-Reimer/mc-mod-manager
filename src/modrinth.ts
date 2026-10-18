import { createWriteStream } from "node:fs";
import { mkdir, unlink } from "node:fs/promises";
import { dirname } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const baseUrl = "https://api.modrinth.com/v2";

/**
 * Creates a full URL for the given Modrinth API endpoint.
 *
 * @param endpoint
 * @returns
 */
export async function createUrl(endpoint: string): Promise<string> {
  return `${baseUrl}/${endpoint}`;
}

/**
 * Fetches data from the Modrinth API for the given endpoint.
 *
 * @param endpoint
 * @returns
 */
export async function fetchModrinth(endpoint: string): Promise<any> {
  const url = await createUrl(endpoint);

  console.log(url);

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(
      `Failed to fetch from Modrinth API: ${response.statusText}`,
    );
  }
  return response.json();
}

/**
 * Downloads a file from the specified URL to the given file path.
 *
 * @param url
 * @param filePath
 */
export async function downloadFile(
  url: string,
  filePath: string,
): Promise<void> {
  const res = await fetch(url);
  if (!res.ok || !res.body) {
    throw new Error(`Download failed: ${res.status} ${res.statusText}`);
  }

  await mkdir(dirname(filePath), { recursive: true });

  try {
    await pipeline(Readable.fromWeb(res.body), createWriteStream(filePath));
  } catch (err) {
    await unlink(filePath).catch(() => {}); // remove partial file
    throw err;
  }
}
