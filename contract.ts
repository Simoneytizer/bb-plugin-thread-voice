import { defineRpcContract } from "@get-bb/plugin-sdk";
import { GEMINI_VOICES } from "./voice-options";
import { z } from "zod";

export const VoiceModelOptionSchema = z.object({
  id: z.string(),
  name: z.string(),
  vendor: z.string(),
  groupLabel: z.string().optional(),
  api: z.string().optional(),
  reasoning: z
    .object({ supported: z.boolean(), canDisable: z.boolean().optional(), efforts: z.array(z.string()) })
    .optional(),
});
export type VoiceModelOption = z.infer<typeof VoiceModelOptionSchema>;

export const VoiceModelSelectionSchema = z.object({
  realtimeModel: z.string(),
  geminiModel: z.string().optional(),
  transcribeModel: z.string(),
  delegationModel: z.string(),
});
export type VoiceModelSelection = z.infer<typeof VoiceModelSelectionSchema>;

export const VOICES = ["marin", "cedar", "alloy", "ash", "ballad", "coral", "echo", "sage", "shimmer", "verse"] as const;
export const CONNECTIONS = ["auto", "plugin", "openai-api-key", "gemini-api-key"] as const;
export const ConnectionMode = z.union([z.enum(CONNECTIONS), z.templateLiteral(["plugin:", z.string().regex(/[a-zA-Z0-9@._/-]+/)])]);
export const WIDGET_STYLES = ["detailed", "compact"] as const;
export const MESSAGE_TEXTS = ["verbatim", "rewritten"] as const;
/** How much of the thread the voice model gets, and the token budget that goes with it. */
export const THREAD_CONTEXTS = ["latest", "10k", "30k", "60k"] as const;
export const THREAD_CONTEXT_TOKENS: Record<(typeof THREAD_CONTEXTS)[number], number> = {
  latest: 0,
  "10k": 10_000,
  "30k": 30_000,
  "60k": 60_000,
};

/** Everything in Thread Voice's settings except the API key and the model picks. */
export const VoiceSettingsSchema = z.object({
  connection: ConnectionMode,
  geminiVoice: z.enum(GEMINI_VOICES).optional(),
  voice: z.enum(VOICES),
  widgetStyle: z.enum(WIDGET_STYLES),
  messageText: z.enum(MESSAGE_TEXTS),
  prefixMessages: z.boolean(),
  threadContext: z.enum(THREAD_CONTEXTS),
});
export type VoiceSettings = z.infer<typeof VoiceSettingsSchema>;

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  connection: "auto",
  voice: "marin",
  widgetStyle: "detailed",
  messageText: "verbatim",
  prefixMessages: false,
  threadContext: "30k",
};

/** What the settings page reads. The API key itself never leaves the backend. */
export const VoiceSettingsSnapshotSchema = VoiceSettingsSchema.extend({
  hasOpenaiApiKey: z.boolean(),
  hasGeminiApiKey: z.boolean(),
  nextStep: z.string().optional(),
  family: z.enum(["gemini", "openai"]).optional(),
  /** Installed plugins that publish a `realtimeConnection` rpc, in automatic selection order. */
  detectedPlugins: z.array(z.object({ pluginId: z.string() })),
});
export type VoiceSettingsSnapshot = z.infer<typeof VoiceSettingsSnapshotSchema>;

export const DEFAULT_REALTIME_MODEL = "gpt-realtime-2.1";
export const DEFAULT_TRANSCRIBE_MODEL = "gpt-4o-mini-transcribe";

export const MODEL_SETTINGS_CHANNEL = "thread-voice:model-settings";
/** Fires when any setting below changes, with a timestamp and never a value. */
export const SETTINGS_CHANNEL = "thread-voice:settings";
/** Fires when the connection mode or the API key changes; the model lists depend on both. */
export const CONNECTION_SETTINGS_CHANNEL = "thread-voice:connection-settings";

export const threadVoiceRpcContract = defineRpcContract({
  "models.list": {
    input: z
      .object({
        scope: z.enum(["realtime", "transcription", "delegation"]),
        refresh: z.boolean().optional(),
      })
      .strict(),
    output: z.object({
      models: z.array(VoiceModelOptionSchema),
      latestModelsOnly: z.boolean().optional(),
      family: z.enum(["gemini", "openai"]).optional(),
    }),
  },
  "modelSettings.get": {
    input: z.null(),
    output: VoiceModelSelectionSchema,
  },
  "modelSettings.set": {
    input: VoiceModelSelectionSchema.partial().strict(),
    output: VoiceModelSelectionSchema,
  },
  "settings.get": {
    input: z.null(),
    output: VoiceSettingsSnapshotSchema,
  },
  "settings.set": {
    input: VoiceSettingsSchema.partial().strict(),
    output: VoiceSettingsSnapshotSchema,
  },
  "geminiApiKey.set": {
    input: z.object({ apiKey: z.string().nullable() }).strict(),
    output: z.object({ hasGeminiApiKey: z.boolean() }),
  },
  "apiKey.set": {
    input: z.object({ apiKey: z.string().nullable() }).strict(),
    output: z.object({ hasOpenaiApiKey: z.boolean() }),
  },
});
