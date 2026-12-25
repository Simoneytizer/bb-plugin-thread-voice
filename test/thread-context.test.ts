// What each voice protocol is told about the thread, and when.
import { createFakePluginHost, makeThreadResponse } from "@get-bb/plugin-sdk/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadPlugin, type SeedSettings } from "./host";
import { FakeTimeline } from "./timeline";

const THREAD = "thr_test123";
type Kind = "realtime" | "live" | "gemini";
type Message = Record<string, any>;

class FakeUpstream {
  static last: FakeUpstream | null = null;
  readyState = 0;
  sent: Message[] = [];
  binaryType = "";
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(readonly url: string) { FakeUpstream.last = this; }
  open() { this.readyState = 1; this.onopen?.(); }
  emit(event: Message) { this.onmessage?.({ data: JSON.stringify(event) }); }
  send(data: string) { this.sent.push(JSON.parse(data) as Message); }
  close() { this.readyState = 3; }
  ofType(type: string) { return this.sent.filter((m) => m.type === type); }
}

beforeEach(() => {
  FakeUpstream.last = null;
  vi.stubGlobal("WebSocket", Object.assign(FakeUpstream, { OPEN: 1 }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const flush = async () => {
  for (let i = 0; i < 4; i += 1) await new Promise((resolve) => setImmediate(resolve));
};
const event = (status: "idle" | "active" | "error") => ({ thread: makeThreadResponse({ id: THREAD, status }) });

async function session(kind: Kind, timeline: FakeTimeline, opts: { settings?: SeedSettings; status?: string; model?: string } = {}) {
  const { bb, harness } = createFakePluginHost({
    pluginId: "thread-voice",
    sdk: {
      threads: {
        get: async () => ({ status: opts.status ?? "idle", title: "Fix the build" }),
        output: async () => ({ output: "Latest reply." }),
        send: async ({ input }: { input: Array<{ text: string }> }) => {
          timeline.user(input[0]!.text);
          return {};
        },
        stop: async () => ({}),
        interactions: { list: async () => [] },
        timeline: (args: Record<string, unknown>) => timeline.read(args),
      },
      plugins: { experimental_discoverRpc: async () => [], callRpc: async () => { throw new Error("unexpected"); } },
    } as never,
  });
  await loadPlugin(bb, { [kind === "gemini" ? "geminiApiKey" : "openaiApiKey"]: "fake", ...opts.settings });
  if (kind === "live") await harness.callRpc("modelSettings.set", { realtimeModel: "gpt-live-1.1", delegationModel: "gpt-5-mini" });
  else if (opts.model) await harness.callRpc("modelSettings.set", { realtimeModel: opts.model });
  const browser = await harness.experimental_openWebSocket(`/session?threadId=${THREAD}`);
  await flush();
  const upstream = FakeUpstream.last!;
  const ready = () => {
    upstream.open();
    upstream.emit(kind === "gemini" ? { setupComplete: {} } : { type: kind === "live" ? "session.started" : "session.updated" });
  };
  const turn = async (work: () => void, reply: string | null) => {
    await harness.emitThreadEvent("thread.active", event("active"));
    await flush();
    work();
    if (reply !== null) timeline.agent(reply);
    await harness.emitThreadEvent("thread.idle", { ...event("idle"), lastAssistantText: reply });
    await flush();
  };
  const browserSent = () => browser.sent.map((m) => JSON.parse(String(m)) as Message);
  return { harness, browser, upstream, ready, turn, browserSent };
}

const itemTexts = (upstream: FakeUpstream): string[] =>
  upstream.ofType("conversation.item.create").filter((m) => m.item.type === "message").map((m) => m.item.content[0].text);
const clientTexts = (upstream: FakeUpstream) =>
  upstream.sent.filter((m) => m.clientContent).map((m) => ({ text: m.clientContent.turns[0].parts[0].text as string, done: m.clientContent.turnComplete }));

function conversation() {
  const timeline = new FakeTimeline();
  timeline.user("Which colour did we pick?");
  timeline.work();
  timeline.agent("We picked teal, because orange failed the contrast check.");
  timeline.user("Ship it");
  timeline.agent("Shipped in v2.");
  return timeline;
}

describe("OpenAI Realtime", () => {
  it("starts with the whole conversation as data, without speaking or leaking it into the instructions", async () => {
    const { upstream, ready, browserSent } = await session("realtime", conversation());
    ready();
    const all = itemTexts(upstream).join("\n");
    for (const said of ["Which colour", "teal", "Ship it", "Shipped in v2"]) expect(all).toContain(said);
    expect(all.indexOf("Which colour")).toBeLessThan(all.indexOf("Shipped in v2"));
    expect(all).not.toContain("SECRET");
    expect(itemTexts(upstream).every((text) => text.startsWith("[bb update]"))).toBe(true);
    expect(upstream.ofType("response.create")).toHaveLength(0);
    const instructions = upstream.ofType("session.update")[0]!.session.instructions as string;
    expect(instructions).toContain("You have read this thread");
    expect(instructions).toContain("a question the thread messages don't answer");
    expect(instructions).not.toContain("teal");
    expect(browserSent().some((m) => m.type === "READY")).toBe(true);
  });

  it("learns what the user types and hears the agent's whole reply, once", async () => {
    const timeline = conversation();
    const { upstream, ready, turn } = await session("realtime", timeline);
    ready();
    const before = itemTexts(upstream).length;
    timeline.user("Typed: now add dark mode");
    const reply = `Dark mode is in. ${"Detail. ".repeat(700)}The end.`;
    await turn(() => { timeline.agent("Looking at the theme file."); timeline.user("Typed: and high contrast"); }, reply);
    const added = itemTexts(upstream).slice(before);
    expect(added[0]).toContain("Typed: now add dark mode");
    expect(added.join()).toContain("Typed: and high contrast");
    const spoken = added.filter((text) => text.startsWith("[bb update] The agent finished."));
    expect(spoken).toHaveLength(1);
    expect(spoken[0]).toContain(JSON.stringify(reply));
    expect(added.at(-1)).toBe(spoken[0]);
    expect(added.filter((text) => text.includes("Dark mode is in."))).toHaveLength(1);
    // Only the finished turn makes it speak, and it may not call tools.
    expect(upstream.ofType("response.create")).toEqual([
      { type: "response.create", event_id: expect.any(String), response: { tool_choice: "none" } },
    ]);
  });

  it("does not repeat to the model what it just sent to the agent", async () => {
    const timeline = conversation();
    const { harness, upstream, ready, turn } = await session("realtime", timeline, { settings: { prefixMessages: true } });
    ready();
    const before = itemTexts(upstream).length;
    upstream.emit({ type: "input_audio_buffer.speech_started" });
    upstream.emit({ type: "input_audio_buffer.committed", item_id: "u1" });
    upstream.emit({ type: "conversation.item.input_audio_transcription.completed", item_id: "u1", transcript: "run the tests" });
    upstream.emit({ type: "response.function_call_arguments.done", call_id: "c1", name: "send_to_agent", arguments: "{}" });
    await flush();
    expect(harness.sdk.callsTo("threads.send")[0]?.[0]).toMatchObject({ input: [{ text: "[Thread Voice] run the tests" }] });
    upstream.emit({ type: "response.done" });
    await turn(() => {}, "All green.");
    const added = itemTexts(upstream).slice(before);
    expect(added.join()).not.toContain("run the tests");
    expect(added).toHaveLength(1);
    expect(added[0]).toContain("All green.");
  });

  it("still shares the messages of a turn the user stopped, without announcing it", async () => {
    const timeline = conversation();
    const { harness, upstream, ready } = await session("realtime", timeline, { status: "active" });
    ready();
    upstream.emit({ type: "response.function_call_arguments.done", call_id: "c1", name: "stop_agent", arguments: "{}" });
    await flush();
    timeline.agent("Partial work so far.");
    await harness.emitThreadEvent("thread.idle", { ...event("idle"), lastAssistantText: "Partial work so far." });
    await flush();
    expect(itemTexts(upstream).join()).not.toContain("The agent finished");
    expect(itemTexts(upstream).at(-1)).toContain("Partial work so far.");
    // The stop result is still owed an answer, but the turn's end adds none.
    expect(upstream.ofType("response.create")).toHaveLength(1);
  });

  it("catches up when the user speaks while the agent works, and leaves an idle thread alone", async () => {
    const timeline = conversation();
    const { harness, upstream, ready } = await session("realtime", timeline);
    ready();
    const speak = async () => { upstream.emit({ type: "input_audio_buffer.speech_started" }); await flush(); };
    const reads = timeline.calls.length;
    await speak();
    expect(timeline.calls).toHaveLength(reads);
    await harness.emitThreadEvent("thread.active", event("active"));
    await flush();
    timeline.user("Typed mid-turn: skip the tests");
    await speak();
    expect(itemTexts(upstream).at(-1)).toContain("Typed mid-turn: skip the tests");
    expect(upstream.ofType("response.create")).toHaveLength(0);
  });

  it("still announces the result on time when bb stops answering and the user keeps talking", async () => {
    const timeline = conversation();
    const { harness, upstream, ready } = await session("realtime", timeline);
    ready();
    await harness.emitThreadEvent("thread.active", event("active"));
    await flush();
    let reads = 0;
    timeline.read = () => { reads += 1; return new Promise(() => {}) as never; };
    for (let i = 0; i < 8; i += 1) upstream.emit({ type: "input_audio_buffer.speech_started" });
    await flush();
    expect(reads).toBe(1);
    const ended = Date.now();
    await harness.emitThreadEvent("thread.idle", { ...event("idle"), lastAssistantText: "All tests pass." });
    await vi.waitFor(() => expect(itemTexts(upstream).at(-1)).toContain("All tests pass."), { timeout: 4_500, interval: 50 });
    expect(Date.now() - ended).toBeLessThan(3_500);
    expect(upstream.ofType("response.create")).toHaveLength(1);
  }, 8_000);

  it("tells a status question what the agent has been saying while it works", async () => {
    const timeline = conversation();
    const { upstream, ready } = await session("realtime", timeline, { status: "active" });
    ready();
    timeline.agent("Migrating the last table.");
    upstream.emit({ type: "response.function_call_arguments.done", call_id: "c1", name: "get_agent_status", arguments: "{}" });
    await flush();
    const output = upstream.ofType("conversation.item.create").find((m) => m.item.call_id === "c1")!.item.output as string;
    expect(output).toContain("Work is still in progress");
    expect(output).toContain("Migrating the last table.");
  });

  it("holds messages that arrive before the session is ready, then sends them after the history", async () => {
    const timeline = conversation();
    const { harness, upstream, ready } = await session("realtime", timeline);
    timeline.user("typed while connecting");
    await harness.emitThreadEvent("thread.active", event("active"));
    await flush();
    expect(upstream.sent).toHaveLength(0);
    ready();
    expect(itemTexts(upstream).at(-1)).toContain("typed while connecting");
    expect(itemTexts(upstream)[0]).toContain("Session started");
  });

  it("starts with less on a model with a small context window", async () => {
    const timeline = new FakeTimeline();
    for (let i = 0; i < 60; i += 1) { timeline.user(`q${i}`); timeline.agent(`a${i} ${"x".repeat(1_200)}`); }
    const size = async (model: string) => {
      const { upstream, ready } = await session("realtime", timeline, { model });
      ready();
      return itemTexts(upstream).reduce((sum, text) => sum + Buffer.byteLength(text), 0) / 3;
    };
    expect(await size("gpt-realtime-2.1")).toBeGreaterThan(20_000);
    expect(await size("gpt-realtime-mini")).toBeLessThan(12_500);
  });

  it("falls back to the latest message, and says so, when bb cannot read the thread", async () => {
    const timeline = conversation();
    timeline.read = async () => { throw new Error("timeline unavailable"); };
    const { harness, upstream, ready, turn, browserSent } = await session("realtime", timeline);
    ready();
    expect(itemTexts(upstream)).toEqual([expect.stringMatching(/Latest reply\..*could not be loaded/)]);
    expect(upstream.ofType("session.update")[0]!.session.instructions).not.toContain("You have read this thread");
    await turn(() => {}, "Done anyway.");
    expect(itemTexts(upstream).at(-1)).toContain("Done anyway.");
    expect(browserSent().some((m) => m.type === "ERROR")).toBe(false);
    expect(JSON.stringify(harness.logEntries)).toContain("could not read the thread");
  });

  it("still reports a finished turn when reading the new messages fails", async () => {
    const timeline = conversation();
    const { upstream, ready, turn } = await session("realtime", timeline);
    ready();
    await turn(() => { timeline.read = async () => { throw new Error("busy"); }; }, "Finished.");
    expect(itemTexts(upstream).at(-1)).toMatch(/^\[bb update\] The agent finished.*Finished\./);
    expect(upstream.ofType("response.create")).toHaveLength(1);
  });

  it("reads nothing but the latest message when the setting says so", async () => {
    const timeline = conversation();
    const { upstream, ready, turn } = await session("realtime", timeline, { settings: { threadContext: "latest" } });
    ready();
    await turn(() => {}, "x".repeat(5_000));
    expect(timeline.calls).toHaveLength(0);
    expect(itemTexts(upstream)[0]).toContain("Latest reply.");
    expect(itemTexts(upstream).join()).not.toContain("teal");
    expect(itemTexts(upstream).at(-1)!.length).toBeLessThan(2_700);
    expect(upstream.ofType("session.update")[0]!.session.instructions).toContain("any real work or question about the project");
  });

  it("keeps the session when the provider refuses a piece of context, and only then", async () => {
    const { upstream, ready, browserSent } = await session("realtime", conversation());
    ready();
    const refused = upstream.ofType("conversation.item.create")[1]!.event_id as string;
    upstream.emit({ type: "error", error: { code: "string_above_max_length", event_id: refused } });
    expect(browserSent().some((m) => m.type === "ERROR")).toBe(false);
    upstream.emit({ type: "error", error: { code: "server_error", event_id: "event_unknown" } });
    expect(browserSent().some((m) => m.type === "ERROR")).toBe(true);
  });

  it("names the rate limit when that is what ended a reply", async () => {
    const { upstream, ready, browserSent } = await session("realtime", conversation());
    ready();
    upstream.emit({ type: "response.done", response: { status: "failed", status_details: { error: { code: "rate_limit_exceeded" } } } });
    expect(browserSent().find((m) => m.type === "ERROR")!.message).toMatch(/rate limit.*less thread context/);
  });

  it("writes nothing after the user hangs up during a read", async () => {
    const timeline = conversation();
    const { harness, browser, upstream, ready } = await session("realtime", timeline);
    ready();
    let release!: () => void;
    const read = timeline.read;
    timeline.read = (args) => new Promise((resolve) => { release = () => resolve(read(args)); });
    timeline.user("too late");
    await harness.emitThreadEvent("thread.active", event("active"));
    await browser.receive(JSON.stringify({ type: "END" }));
    const sent = upstream.sent.length;
    release();
    await flush();
    expect(upstream.sent).toHaveLength(sent);
  });
});

describe("GPT-Live", () => {
  it("starts within the provider's history limits, whatever the setting", async () => {
    const timeline = new FakeTimeline();
    for (let i = 0; i < 80; i += 1) { timeline.user(`question ${i}`); timeline.agent(`answer ${i} ${"mot ".repeat(400)}`); }
    const { upstream, ready } = await session("live", timeline, { settings: { threadContext: "60k" } });
    ready();
    const { input, instructions } = upstream.ofType("session.start")[0]!.session;
    const texts = input.map((m: Message) => m.content[0].text) as string[];
    expect(input.length).toBeLessThanOrEqual(128);
    expect(input.every((m: Message) => m.content.length === 1 && m.role === "user")).toBe(true);
    expect(Buffer.byteLength(texts.join("")) / 3).toBeLessThan(8_192);
    expect(texts[0]).toContain("Earlier ones were left out");
    expect(texts.at(-1)).toContain("answer 79");
    expect(instructions).toContain("You have read this thread");
    expect(instructions).not.toContain("answer 79");
  });

  it("gets typed messages silently, and a long reply whole beside its short spoken update", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const timeline = conversation();
    const { upstream, ready, turn } = await session("live", timeline);
    ready();
    timeline.user("Typed: write the report");
    const reply = `Report. ${"Finding après finding. ".repeat(150)}Conclusion: buy.`;
    await turn(() => {}, reply);
    await vi.advanceTimersByTimeAsync(2_000);
    const silent = upstream.ofType("session.thinking.append");
    expect(silent.length).toBeGreaterThan(3);
    for (const append of silent) {
      expect(append).toMatchObject({ delegation_id: null, event_id: expect.any(String) });
      expect(Buffer.byteLength(append.content)).toBeLessThanOrEqual(900);
    }
    const said = silent.flatMap((m) => (m.content as string).split("\n").slice(1).map((l) => JSON.parse(l) as Message));
    expect(said[0]).toEqual({ from: "user", text: "Typed: write the report" });
    expect(said.slice(1).map((m) => m.text).join("")).toBe(reply);
    const spoken = upstream.ofType("session.commentary.append");
    expect(spoken).toHaveLength(1);
    expect(spoken[0]!.content.length).toBeLessThanOrEqual(900);
    expect(upstream.sent.indexOf(spoken[0]!)).toBeGreaterThan(upstream.sent.indexOf(silent.at(-1)!));
  });

  it("gives a short reply once, as the spoken update", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const { upstream, ready, turn } = await session("live", conversation());
    ready();
    await turn(() => {}, "Short answer.");
    await vi.advanceTimersByTimeAsync(2_000);
    expect(upstream.ofType("session.thinking.append")).toHaveLength(0);
    expect(upstream.ofType("session.commentary.append")[0]!.content).toContain("Short answer.");
  });

  it("keeps the session when a silent update is refused", async () => {
    const timeline = conversation();
    const { harness, upstream, ready, browserSent } = await session("live", timeline);
    ready();
    timeline.user("typed");
    await harness.emitThreadEvent("thread.active", event("active"));
    await flush();
    const [append] = upstream.ofType("session.thinking.append");
    upstream.emit({ type: "error", error: { code: "invalid_value", client_event_id: append!.event_id } });
    expect(browserSent().some((m) => m.type === "ERROR")).toBe(false);
  });
});

describe("Gemini Live", () => {
  it("starts with the conversation without asking for a reply", async () => {
    const { upstream, ready } = await session("gemini", conversation());
    ready();
    expect(clientTexts(upstream)).toEqual([{ text: expect.stringMatching(/Session started[\s\S]*teal[\s\S]*Shipped in v2/), done: false }]);
    expect(JSON.stringify(upstream.sent[0]!.setup.systemInstruction)).toContain("You have read this thread");
  });

  it("never interrupts itself for a typed message: it arrives with the next spoken update", async () => {
    const timeline = conversation();
    const { harness, upstream, ready, turn } = await session("gemini", timeline);
    ready();
    timeline.user("Typed: rename the page");
    await harness.emitThreadEvent("thread.active", event("active"));
    await flush();
    expect(clientTexts(upstream)).toHaveLength(1);
    await turn(() => {}, "Renamed.");
    const updates = clientTexts(upstream).slice(1);
    expect(updates).toEqual([{ text: expect.stringMatching(/Typed: rename the page[\s\S]*The agent finished[\s\S]*Renamed\./), done: true }]);
  });
});
