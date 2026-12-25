import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import plugin from "../server";

export type SeedSettings = Record<string, string | boolean>;
const KEY_FILES: Record<string, string> = { openaiApiKey: "openai-api-key", geminiApiKey: "gemini-api-key" };

/** Load the plugin on a host where these settings and API keys were already saved. */
export async function loadPlugin(bb: BbPluginApi, settings: SeedSettings = {}) {
  const plain: SeedSettings = {};
  for (const [name, value] of Object.entries(settings)) {
    const file = KEY_FILES[name];
    if (file) writeFileSync(join(bb.storage.experimental_directory(), file), String(value), { mode: 0o600 });
    else plain[name] = value;
  }
  if (Object.keys(plain).length) await bb.storage.kv.set("voiceSettings", plain);
  await plugin(bb);
}
