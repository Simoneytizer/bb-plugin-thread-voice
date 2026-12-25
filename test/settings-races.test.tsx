// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VoiceSettingsSnapshot } from "../contract";
import { VoiceBehaviorSettings, VoiceConnectionSettings, ThreadVoiceModelSettings } from "../settings";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Deferred = { resolve(value: unknown): void; reject(error: unknown): void };

const host = vi.hoisted(() => ({
  channels: new Map<string, () => void>(),
  call: null as unknown as (method: string, input: unknown) => Promise<unknown>,
  rpc: { call: (method: string, input: unknown) => host.call(method, input) },
}));

vi.mock("@get-bb/plugin-sdk/app", () => ({
  useRpc: () => host.rpc,
  useRealtime: (channel: string, handler: () => void) => {
    host.channels.set(channel, handler);
  },
}));

const snap = (overrides: Partial<VoiceSettingsSnapshot> = {}): VoiceSettingsSnapshot => ({
  connection: "auto",
  voice: "marin",
  widgetStyle: "detailed",
  messageText: "verbatim",
  prefixMessages: false,
  hasOpenaiApiKey: false,
  hasGeminiApiKey: false,
  threadContext: "30k",
  detectedPlugins: [],
  ...overrides,
});

let calls: Array<{ method: string; input: any } & Deferred>;
let root: Root;
let container: HTMLElement;

const callsTo = (method: string) => calls.filter((c) => c.method === method);
const signal = (channel: string) =>
  act(async () => {
    host.channels.get(channel)?.();
  });

beforeEach(() => {
  calls = [];
  host.channels.clear();
  host.call = (method, input) =>
    new Promise((resolve, reject) => {
      calls.push({ method, input, resolve, reject });
    });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("Settings transitions", () => {
  it("locks related controls until the settings write settles", async () => {
    await act(async () => root.render(<VoiceBehaviorSettings />));
    await act(async () => callsTo("settings.get")[0]!.resolve(snap()));
    const voice = container.querySelector<HTMLSelectElement>("#tv-voice")!;
    const widget = container.querySelector<HTMLSelectElement>("#tv-widget-style")!;
    await act(async () => {
      voice.value = "sage";
      voice.dispatchEvent(new Event("change", { bubbles: true }));
      widget.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(callsTo("settings.set")).toHaveLength(1);
    expect(widget.disabled).toBe(true);
    await act(async () => callsTo("settings.set")[0]!.resolve(snap({ voice: "sage" })));
    expect(widget.disabled).toBe(false);
    expect(voice.value).toBe("sage");
  });

  it("ignores stale snapshots after saving a key", async () => {
    await act(async () => root.render(<VoiceConnectionSettings />));
    await act(async () => callsTo("settings.get")[0]!.resolve(snap()));

    await signal("thread-voice:settings");
    expect(callsTo("settings.get")).toHaveLength(2);

    const input = container.querySelector<HTMLInputElement>("#tv-gemini-api-key")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "AIza-test-key");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const saveButtons = Array.from(container.querySelectorAll("button")).filter((b) => b.textContent === "Save");
    const geminiSave = saveButtons[saveButtons.length - 1]!;
    expect(geminiSave.disabled).toBe(false);
    await act(async () => geminiSave.click());

    await act(async () => callsTo("geminiApiKey.set")[0]!.resolve({ hasGeminiApiKey: true }));
    expect(container.textContent).toContain("Gemini API key configured");
    expect(container.textContent).toContain("Saved on host");

    await act(async () =>
      callsTo("settings.get")[1]!.resolve(
        snap({
          hasGeminiApiKey: false,
          nextStep: "Add an OpenAI or Gemini API key in Thread Voice settings.",
        }),
      ),
    );
    expect(container.textContent).toContain("Saved on host");
    expect(container.textContent).not.toContain("Connection needs attention");
  });

  it("keeps server guidance when removing an unused key", async () => {
    await act(async () => root.render(<VoiceConnectionSettings />));
    await act(async () =>
      callsTo("settings.get")[0]!.resolve(
        snap({
          connection: "plugin:missing-conn",
          hasOpenaiApiKey: true,
          nextStep: "Enable missing-conn in bb settings.",
        }),
      ),
    );
    expect(container.textContent).toContain("Enable missing-conn in bb settings.");

    const removeBtn = Array.from(container.querySelectorAll("button")).find((b) => b.textContent === "Remove")!;
    await act(async () => removeBtn.click());

    await signal("thread-voice:settings");
    await act(async () =>
      callsTo("settings.get")[1]!.resolve(
        snap({
          connection: "plugin:missing-conn",
          hasOpenaiApiKey: false,
          nextStep: "Enable missing-conn in bb settings.",
        }),
      ),
    );
    expect(container.textContent).toContain("Enable missing-conn in bb settings.");

    await act(async () => callsTo("apiKey.set")[0]!.resolve({ hasOpenaiApiKey: false }));
    expect(container.textContent).toContain("Enable missing-conn in bb settings.");

  });

  it("checks the selected key rather than fallback credentials", async () => {
    await act(async () => root.render(<ThreadVoiceModelSettings />));
    await act(async () =>
      callsTo("modelSettings.get")[0]!.resolve({
        realtimeModel: "",
        transcribeModel: "gpt-4o-mini-transcribe",
        delegationModel: "",
      }),
    );

    await act(async () => {
      for (const c of callsTo("models.list")) c.reject(new Error("Add a Gemini API key in Thread Voice settings."));
    });

    await act(async () =>
      callsTo("settings.get")[0]!.resolve(
        snap({
          connection: "gemini-api-key",
          family: "gemini",
          hasOpenaiApiKey: true,
          hasGeminiApiKey: false,
          nextStep: "Add a Gemini API key in Thread Voice settings.",
        }),
      ),
    );
    expect(container.textContent).toContain("Model choices appear after setup.");
    expect(container.querySelector(".tv-settings-message--error")).toBeNull();

    const geminiSelect = container.querySelector<HTMLSelectElement>("#tv-gemini-model");
    expect(geminiSelect).toBeNull();

  });

  it("waits for setup before showing errors or pickers", async () => {
    await act(async () => root.render(<ThreadVoiceModelSettings />));
    await act(async () =>
      callsTo("modelSettings.get")[0]!.resolve({
        realtimeModel: "",
        transcribeModel: "gpt-4o-mini-transcribe",
        delegationModel: "",
      }),
    );

    await act(async () => {
      for (const c of callsTo("models.list")) {
        c.reject(new Error("Add an OpenAI or Gemini API key in Thread Voice settings."));
      }
    });
    expect(container.querySelector(".tv-settings-toolbar__caption")?.textContent).toBe(
      "Loading live models...",
    );
    expect(container.querySelector(".tv-settings-message--error")).toBeNull();
    expect(container.querySelector("#tv-realtime-model")).toBeNull();

    await act(async () =>
      callsTo("settings.get")[0]!.resolve(
        snap({ nextStep: "Add an OpenAI or Gemini API key in Thread Voice settings." }),
      ),
    );
    expect(container.textContent).toBe("Model choices appear after setup.");
  });

  it("hides unrelated controls when both catalog and settings reads fail", async () => {
    await act(async () => root.render(<ThreadVoiceModelSettings />));
    await act(async () =>
      callsTo("modelSettings.get")[0]!.resolve({
        realtimeModel: "",
        transcribeModel: "gpt-4o-mini-transcribe",
        delegationModel: "",
      }),
    );

    await act(async () => {
      for (const c of callsTo("models.list")) {
        c.resolve({
          family: "gemini",
          models: c.input.scope === "realtime" ? [{ id: "gemini-live-1", name: "gemini-live-1", vendor: "google" }] : [],
        });
      }
    });
    expect(container.querySelector("#tv-gemini-model")).not.toBeNull();
    expect(container.querySelector("#tv-realtime-model")).toBeNull();

    await signal("thread-voice:connection-settings");
    expect(container.querySelector("#tv-realtime-model")).toBeNull();

    await act(async () => {
      for (const c of callsTo("models.list").slice(3)) c.reject(new Error("Gemini model list unavailable"));
    });
    await act(async () => callsTo("settings.get")[0]!.reject(new Error("Server busy")));
    expect(container.querySelector("#tv-realtime-model")).toBeNull();
    expect(container.querySelector("#tv-gemini-model")).toBeNull();
  });

  it("does not infer two voices from an unrelated connector", async () => {
    await act(async () => root.render(<VoiceBehaviorSettings />));
    await act(async () =>
      callsTo("settings.get")[0]!.resolve(
        snap({
          connection: "plugin:removed-plugin",
          detectedPlugins: [{ pluginId: "openai-only-plugin" }],
          family: undefined,
          nextStep: "Enable removed-plugin in bb settings.",
        }),
      ),
    );
    expect(container.querySelector("#tv-gemini-voice")).toBeNull();
    expect(container.querySelector("#tv-voice")).not.toBeNull();
  });

  it("unindents a saved Gemini key", async () => {
    await act(async () => root.render(<VoiceConnectionSettings />));
    await act(async () =>
      callsTo("settings.get")[0]!.resolve(
        snap({ connection: "auto", detectedPlugins: [{ pluginId: "proxy-ai" }] }),
      ),
    );

    const disc = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Add fallback Gemini API key"),
    )!;
    await act(async () => disc.click());

    const input = container.querySelector<HTMLInputElement>("#tv-gemini-api-key")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "AIza-key");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const saveBtn = Array.from(container.querySelectorAll("button")).find((b) => b.textContent === "Save")!;
    await act(async () => saveBtn.click());
    await act(async () => callsTo("geminiApiKey.set")[0]!.resolve({ hasGeminiApiKey: true }));

    const discAfter = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Add fallback Gemini API key"),
    );
    expect(discAfter).toBeUndefined();
    const row = container.querySelector("#tv-gemini-api-key")!.closest(".tv-settings-row")!;
    expect(row.classList.contains("tv-settings-row--nested")).toBe(false);
  });
});
