import prompts from "prompts";

/**
 * Prompts the user to select mods from a given list.
 *
 * @param modList
 * @returns
 */
export async function selectMods(
  modList: { title: string; value: string; selected?: boolean }[],
): Promise<string[]> {
  if (modList.length === 0) {
    return [];
  }

  const result = await prompts({
    type: "multiselect",
    name: "mods",
    message: "Select mods",
    choices: modList,
  });

  return result.mods || [];
}
