import prompts from "prompts";

const baseUrl = "https://meta.fabricmc.net/v2/versions";

export interface FabricVersion {
  version: string;
  stable: boolean;
}

function isFabricVersion(value: unknown): value is FabricVersion {
  if (!value || typeof value !== "object") return false;
  return (
    "version" in value &&
    typeof value.version === "string" &&
    value.version.length > 0 &&
    "stable" in value &&
    typeof value.stable === "boolean"
  );
}

async function fetchVersions(endpoint: string): Promise<unknown[]> {
  const response = await fetch(`${baseUrl}/${endpoint}`);
  if (!response.ok) {
    throw new Error(`Fabric Meta request failed: ${response.status} ${response.statusText}`);
  }
  const result: unknown = await response.json();
  if (!Array.isArray(result)) {
    throw new Error(`Invalid Fabric Meta response for ${endpoint}`);
  }
  return result;
}

function validateVersions(values: unknown[], endpoint: string): FabricVersion[] {
  if (!values.every(isFabricVersion)) {
    throw new Error(`Invalid Fabric Meta version list for ${endpoint}`);
  }
  return values;
}

export async function getMinecraftVersions(): Promise<FabricVersion[]> {
  return validateVersions(await fetchVersions("game"), "game");
}

export async function getServerVersions(gameVersion: string): Promise<{
  loader: FabricVersion;
  installer: FabricVersion;
}> {
  const endpoint = `loader/${encodeURIComponent(gameVersion)}`;
  const [loaderEntries, installerEntries] = await Promise.all([
    fetchVersions(endpoint),
    fetchVersions("installer"),
  ]);
  const loaders = loaderEntries.map((entry) => {
    if (!entry || typeof entry !== "object" || !("loader" in entry)) {
      throw new Error(`Invalid Fabric Meta version list for ${endpoint}`);
    }
    return entry.loader;
  });
  const loader = validateVersions(loaders, endpoint).find((item) => item.stable);
  const installer = validateVersions(installerEntries, "installer").find(
    (item) => item.stable,
  );
  if (!loader) throw new Error(`No stable Fabric Loader available for ${gameVersion}`);
  if (!installer) throw new Error("No stable Fabric installer available");
  return { loader, installer };
}

export async function selectMinecraftVersion(): Promise<string | null> {
  const versions = await getMinecraftVersions();
  if (versions.length === 0) throw new Error("No Minecraft versions returned by Fabric Meta");
  const selected = await prompts({
    type: "autocomplete",
    name: "version",
    message: "Select a Minecraft version:",
    choices: versions.map((item) => ({
      title: `${item.version}${item.stable ? " (release)" : " (snapshot/pre-release)"}`,
      value: item.version,
    })),
  });
  return typeof selected.version === "string" ? selected.version : null;
}

export function serverJarUrl(game: string, loader: string, installer: string): string {
  return `${baseUrl}/loader/${encodeURIComponent(game)}/${encodeURIComponent(loader)}/${encodeURIComponent(installer)}/server/jar`;
}
