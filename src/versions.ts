import prompts from "prompts";
import type { LocalConfig } from "./config";
import { fetchModrinth } from "./modrinth";

export interface VersionItem {
  id: string;
  game_versions: string[];
  loaders: string[];
  environment: "client_and_server" | "client_only";
  project_id: string;
  author_id: string;
  featured: boolean;
  name: string;
  version_number: string;
  changelog: string | null;
  changelog_url: string | null;
  date_published: string;
  downloads: number;
  version_type: "release" | string;
  status: "listed" | string;
  requested_status: string | null;
  files: {
    id: string;
    hashes: {
      sha1: string;
      sha512: string;
    };
    url: string;
    filename: string;
    primary: boolean;
    size: number;
    file_type: string | null;
  }[];
  dependencies: {
    version_id: string | null;
    project_id: string;
    file_name: string | null;
    dependency_type: "required" | "optional";
  }[];
}

/**
 * Get the list of versions for a specific mod.
 *
 * @param mod
 * @returns
 */
export async function getVersionList(
  localConfig: LocalConfig,
  mod: string,
): Promise<VersionItem[]> {
  const result = await fetchModrinth(
    `project/${mod}/version?include_changelog=false`,
  );

  return result.filter((version: VersionItem) =>
    version.loaders.includes(localConfig.mcLoader),
  );
}

/**
 * Filters the list of versions to only include those compatible with the local configuration.
 *
 * @param localConfig
 * @param versionList
 * @returns
 */
export function filterCompatibleVersions(
  localConfig: LocalConfig,
  versionList: VersionItem[],
): VersionItem[] {
  return versionList.filter(
    (version) =>
      version.loaders.includes(localConfig.mcLoader) &&
      version.game_versions.includes(localConfig.mcVersion),
  );
}

/**
 * Prompts the user to select a version from the provided list.
 *
 * @param localConfig
 * @param versionList
 * @returns
 */
export async function selectVersion(
  localConfig: LocalConfig,
  versionList: VersionItem[],
): Promise<VersionItem | null> {
  let showAll = false;

  const select = async () => {
    const list = showAll
      ? versionList
      : filterCompatibleVersions(localConfig, versionList);

    const selected = await prompts({
      type: "select",
      name: "version",
      message: "Select version",
      choices: [
        showAll
          ? {
              title: "Show compatible versions",
              value: "show_compatible",
            }
          : {
              title: "Show all versions",
              value: "show_all",
            },
        ...list.map((version) => ({
          title:
            `${version.version_number} (${new Date(version.date_published).toLocaleDateString()}) ${showAll ? version.game_versions.join(", ") : ""}`.trim(),
          value: version.id,
        })),
      ],
    });

    if (!selected.version) {
      return null;
    }
    if (selected.version === "show_all") {
      showAll = true;
      return await select();
    }
    if (selected.version === "show_compatible") {
      showAll = false;
      return await select();
    }

    return (
      versionList.find((version) => version.id === selected.version) || null
    );
  };

  return await select();
}
