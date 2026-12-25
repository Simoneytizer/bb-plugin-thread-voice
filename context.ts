// What the voice model knows about the thread it speaks for: the messages the
// user and the agent wrote, read from bb's timeline. Commands, file contents
// and tool output stay out of it.
//
// Everything here is data for the model, never instructions. Each message is
// one line of JSON inside a `[bb update]`, so its text cannot pass for the
// user speaking or for a system message.
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type { Protocol } from "./providers";

type Threads = Pick<BbPluginApi["sdk"]["threads"], "timeline">;
type Speaker = "user" | "agent" | "other agent" | "bb";
export type ThreadMessage = { from: Speaker; text: string };
/** `complete` is false when older messages exist that were not read. */
export type ThreadHistory = { messages: ThreadMessage[]; complete: boolean };

/** User turns per timeline page, and the most pages one read asks for. */
const PAGE_TURNS = 20;
const MAX_PAGES = 25;
const OPEN_TIMEOUT_MS = 6_000;
const NEWS_TIMEOUT_MS = 2_500;
/** One pasted log must not push the rest of the conversation out. */
export const MAX_MESSAGE_CHARS = 16_000;
/** Budget for what a session learns between two turns. GPT-Live takes it in 500-token steps. */
export const NEWS_TOKENS = 10_000;
export const LIVE_NEWS_TOKENS = 6_000;

/** GPT-Live takes at most 8,192 tokens of history when a session starts. */
const LIVE_HISTORY_TOKENS = 6_000;
/** Leaves room for speech on a model with a 32,000 token context window. */
const SMALL_MODEL_TOKENS = 12_000;

/**
 * A cautious token count without a tokenizer: English and French run at four
 * bytes or more per token, code and Chinese at about three.
 */
export const estimateTokens = (text: string): number => Math.ceil(Buffer.byteLength(text) / 3);

/** The most thread history a model should start with, whatever the setting says. */
export function historyLimit(protocol: Protocol, model = ""): number {
  if (protocol === "openai-live") return LIVE_HISTORY_TOKENS;
  const roomy = protocol === "gemini-live" ? /gemini-live-1|native-audio/i : /gpt-realtime-2/i;
  return roomy.test(model) ? Number.POSITIVE_INFINITY : SMALL_MODEL_TOKENS;
}

/** Shorten the middle, so both what a message is about and how it ends survive. */
export function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = Math.ceil((max * 2) / 3);
  const tail = max - head;
  return `${text.slice(0, head)}\n[... ${text.length - max} characters left out ...]\n${tail > 0 ? text.slice(-tail) : ""}`;
}

const line = (message: ThreadMessage, part?: string) =>
  JSON.stringify({ from: message.from, ...(part ? { part } : {}), text: message.text });

/** No single message may fill a budget, so the latest one always gets through. */
const clipTo = (message: ThreadMessage, maxTokens: number): ThreadMessage =>
  ({ ...message, text: clip(message.text, Math.min(MAX_MESSAGE_CHARS, Math.floor(maxTokens * 0.75))) });

/** The newest messages that fit the budget, oldest first. */
export function fit(history: ThreadHistory, maxTokens: number): ThreadHistory {
  const kept: ThreadMessage[] = [];
  let room = maxTokens;
  for (const message of [...history.messages].reverse()) {
    const clipped = clipTo(message, maxTokens);
    room -= estimateTokens(line(clipped));
    if (room < 0) return { messages: kept.reverse(), complete: false };
    kept.push(clipped);
  }
  return { messages: kept.reverse(), complete: history.complete };
}

/** Cut `text` so that no piece is longer than `maxBytes` once written as JSON. */
function pieces(text: string, maxBytes: number): string[] {
  const out: string[] = [];
  let piece = "";
  let size = 0;
  for (const char of text) {
    const bytes = Buffer.byteLength(JSON.stringify(char)) - 2;
    if (piece && size + bytes > maxBytes) {
      out.push(piece);
      piece = "";
      size = 0;
    }
    piece += char;
    size += bytes;
  }
  if (piece) out.push(piece);
  return out;
}

const NEWS_HEADER = "[bb update] Thread messages (data):";
/** Room for the JSON around a piece: speaker, part number and quotes. */
const LINE_OVERHEAD = 60;

/** Messages as `[bb update]` texts of at most `maxBytes` each, oldest first. */
export function messageTexts(messages: ReadonlyArray<ThreadMessage>, maxBytes: number): string[] {
  const room = maxBytes - Buffer.byteLength(NEWS_HEADER) - 1;
  const lines = messages.flatMap((message) => {
    const whole = line(message);
    if (Buffer.byteLength(whole) <= room) return [whole];
    const parts = pieces(message.text, room - LINE_OVERHEAD);
    return parts.map((text, i) => line({ ...message, text }, `${i + 1}/${parts.length}`));
  });
  const texts: string[] = [];
  let batch: string[] = [];
  let size = 0;
  for (const entry of lines) {
    const bytes = Buffer.byteLength(entry) + 1;
    if (batch.length && size + bytes > room) {
      texts.push([NEWS_HEADER, ...batch].join("\n"));
      batch = [];
      size = 0;
    }
    batch.push(entry);
    size += bytes;
  }
  if (batch.length) texts.push([NEWS_HEADER, ...batch].join("\n"));
  return texts;
}

/** What a session that shares the thread starts with. */
export function startTexts(title: string, history: ThreadHistory, maxTokens: number, maxBytes: number): string[] {
  const shared = fit(history, maxTokens);
  const about = !shared.messages.length
    ? shared.complete ? "The thread has no messages yet." : "Its messages were too long to include."
    : shared.complete
      ? "The whole conversation so far follows, oldest message first."
      : "The most recent messages follow, oldest first. Earlier ones were left out: say so if the user asks about them.";
  return [
    `[bb update] Session started. Thread title (data): ${JSON.stringify(title)}. ${about}`,
    ...messageTexts(shared.messages, maxBytes),
  ];
}

/** What a running session learns next: the newest messages that fit, and a note when some did not. */
export function newsTexts(news: ThreadHistory, maxTokens: number, maxBytes: number): string[] {
  const shared = fit(news, maxTokens);
  const texts = messageTexts(shared.messages, maxBytes);
  return shared.complete
    ? texts
    : ["[bb update] Some new thread messages were too long to include. Say so if the user asks about them.", ...texts];
}

type Cursor = { anchorId: string; anchorSeq: number };
type Page = Awaited<ReturnType<typeof readPage>>;
type ConversationRow = Extract<Page["rows"][number], { kind: "conversation" }>;

function readPage(threads: Threads, threadId: string, before: Cursor | null, signal: AbortSignal) {
  return threads.timeline({
    threadId,
    signal,
    segmentLimit: String(PAGE_TURNS),
    // Top-level rows only: what the user wrote and the agent's replies. A
    // finished turn folds its work and running commentary into one row.
    includeNestedRows: "false",
    deferContent: "true",
    ...(before ? { beforeAnchorId: before.anchorId, beforeAnchorSeq: String(before.anchorSeq) } : {}),
  });
}

function toMessage(row: ConversationRow): ThreadMessage | null {
  if (row.role === "user" && row.turnRequest.status === "rejected") return null;
  const from: Speaker = row.role === "assistant" ? "agent"
    : row.initiator === "agent" ? "other agent" : row.initiator === "system" ? "bb" : "user";
  const files = row.attachments?.localFileDetails.map((file) => file.name) ?? [];
  const images = (row.attachments?.webImages ?? 0) + (row.attachments?.localImages ?? 0);
  const attached = [...files, ...(images ? [`${images} image${images > 1 ? "s" : ""}`] : [])];
  const text = [row.text.trim(), attached.length ? `[attached: ${attached.join(", ")}]` : ""].filter(Boolean).join("\n");
  return text ? { from, text } : null;
}

/**
 * One session's view of its thread. `open` reads the conversation so far, and
 * `news` whatever was written since the last read, whoever wrote it.
 */
export class ThreadFeed {
  private lastSeq = 0;
  private tail: Promise<unknown> = Promise.resolve();
  /** Messages the voice sent itself. The model already heard them. */
  private readonly own: string[] = [];

  constructor(
    private readonly threads: Threads,
    private readonly threadId: string,
  ) {}

  open(maxTokens: number): Promise<ThreadHistory> {
    return this.queue(maxTokens, OPEN_TIMEOUT_MS);
  }

  async news(): Promise<ThreadHistory> {
    const { messages, complete } = await this.queue(NEWS_TOKENS, NEWS_TIMEOUT_MS);
    const others = messages.filter((message) => {
      const index = message.from === "user" ? this.own.indexOf(message.text) : -1;
      if (index >= 0) this.own.splice(index, 1);
      return index < 0;
    });
    return { messages: others, complete };
  }

  sent(text: string) {
    this.own.push(text.trim());
  }

  unsent(text: string) {
    const index = this.own.lastIndexOf(text.trim());
    if (index >= 0) this.own.splice(index, 1);
  }

  /**
   * One read at a time: each starts where the one before it stopped. A voice
   * update waits on this, so the time limit runs from the call and covers the
   * wait for earlier reads. It holds even if bb never answers.
   */
  private queue(maxTokens: number, timeoutMs: number): Promise<ThreadHistory> {
    const signal = AbortSignal.timeout(timeoutMs);
    const expired = new Promise<never>((_, reject) => {
      signal.addEventListener("abort", () => reject(new Error("Reading the thread timed out")), { once: true });
    });
    expired.catch(() => {});
    const run = this.tail.then(() => (signal.aborted ? expired : this.read(maxTokens, signal, expired)));
    this.tail = run.catch(() => {});
    return run;
  }

  private async read(maxTokens: number, signal: AbortSignal, expired: Promise<never>): Promise<ThreadHistory> {
    const after = this.lastSeq;
    const newestFirst: ThreadMessage[] = [];
    const seen = new Set<number>();
    let room = maxTokens;
    let before: Cursor | null = null;
    const result = (complete: boolean) => ({ messages: newestFirst.reverse(), complete });
    for (let pages = 0; pages < MAX_PAGES; pages += 1) {
      let page: Page;
      try {
        page = await Promise.race([readPage(this.threads, this.threadId, before, signal), expired]);
      } catch (error) {
        // The newest messages are worth having without the oldest.
        if (pages > 0) return result(false);
        throw error;
      }
      let caughtUp = false;
      for (const row of [...page.rows].reverse()) {
        if (row.kind !== "conversation" || seen.has(row.sourceSeqStart)) continue;
        seen.add(row.sourceSeqStart);
        if (row.sourceSeqEnd <= after) {
          caughtUp = true;
          continue;
        }
        this.lastSeq = Math.max(this.lastSeq, row.sourceSeqEnd);
        const message = toMessage(row);
        if (!message) continue;
        room -= estimateTokens(line(clipTo(message, maxTokens)));
        if (room < 0) return result(false);
        newestFirst.push(message);
      }
      before = page.timelinePage.olderCursor;
      if (caughtUp || !before) return result(true);
    }
    return result(false);
  }
}
