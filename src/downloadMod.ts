import { existsSync } from "node:fs";
import { rename, rm } from "node:fs/promises";
import { join } from "node:path";
import type { LocalConfig } from "./config";
import { downloadFile } from "./modrinth";
import type { VersionItem } from "./versions";

/**
 * Download the specified mod at the given version
 *
 * @param mod
 * @param version
 */
export async function downloadMod(
  localConfig: LocalConfig,
  mod: string,
  version: VersionItem,
): Promise<boolean> {
  // perform the download logic here
  console.log("Downloading:", version.name);

  const primaryFile = version.files.find((f) => f.primary) || version.files[0];
  if (!primaryFile) {
    throw new Error("No files available for download");
  }

  const previousFile = localConfig.installed[mod]?.file;
  const previousFilePath = previousFile
    ? join(localConfig.modDirectory, previousFile)
    : "";

  const destPath = join(localConfig.modDirectory, primaryFile.filename);
  const tmpDestPath = `${destPath}.tmp`;

  // download the file
  await downloadFile(primaryFile.url, tmpDestPath);

  if (previousFile && previousFilePath && existsSync(previousFilePath)) {
    // remove the previous file
    rm(join(localConfig.modDirectory, previousFile));
  }

  // move the temporary file to the final destination
  await rename(tmpDestPath, destPath);

  localConfig.installed[mod] = {
    ...(localConfig.installed[mod] || {}),
    version: version.version_number,
    file: primaryFile.filename,
    name: version.name,
  };

  return true;
}
