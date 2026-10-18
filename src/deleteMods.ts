import { rm } from "node:fs/promises";
import { join } from "node:path";
import prompts from "prompts";
import type { LocalConfig } from "./config";
import { selectMods } from "./select";

export async function deleteMods(localConfig: LocalConfig): Promise<boolean> {
  // select the mods to delete
  const del = await selectMods(
    Object.keys(localConfig.installed).map((key) => {
      const mod = localConfig.installed[key]!;

      return {
        title: mod.name,
        value: key,
      };
    }),
  );

  if (del.length === 0) {
    console.log("No mods selected.");
    return false;
  }

  let updated = false;

  for (const key of del) {
    const confirm = await prompts({
      type: "confirm",
      name: "value",
      message: `Are you sure you want to delete ${localConfig.installed[key]!.name}?`,
      initial: false,
    });

    if (confirm.value) {
      updated = true;
      await rm(
        join(localConfig.modDirectory, localConfig.installed[key]!.file),
      );
      delete localConfig.installed[key];
    }
  }

  return updated;
}
