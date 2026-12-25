import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { BbPluginApi } from "@get-bb/plugin-sdk";

export const KEY_NAMES = { openaiApiKey: "OpenAI", geminiApiKey: "Gemini" } as const;
export type KeyName = keyof typeof KEY_NAMES;
const files = { openaiApiKey: "openai-api-key", geminiApiKey: "gemini-api-key" };

function missing(error: unknown) {
  return error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "ENOTDIR");
}

/** Each key is a 0600 file in the plugin's own directory on the bb host. */
export function keyStore(bb: BbPluginApi, changed: () => void) {
  const directory = () => bb.storage.experimental_directory();
  const path = (name: KeyName) => join(directory(), files[name]);

  async function read(name: KeyName): Promise<string> {
    try {
      return (await readFile(path(name), "utf8")).trim();
    } catch (error) {
      if (!missing(error)) throw error;
      return "";
    }
  }

  /** Save a key, or remove it for null or an empty one. Answers whether one is set. */
  async function set(name: KeyName, value: string | null): Promise<boolean> {
    const key = value?.trim();
    const file = path(name);
    if (key) {
      await mkdir(directory(), { recursive: true, mode: 0o700 });
      // Tighten a pre-existing file before replacing its contents.
      await chmod(file, 0o600).catch((error: unknown) => { if (!missing(error)) throw error; });
      await writeFile(file, key, { mode: 0o600 });
    } else {
      await rm(file).catch((error: unknown) => { if (!missing(error)) throw error; });
    }
    changed();
    return Boolean(key);
  }

  return { read, set } as const;
}
