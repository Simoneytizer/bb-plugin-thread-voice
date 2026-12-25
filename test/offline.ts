import { vi } from "vitest";

// Reading a key is real file access, which finishes at no particular time. Do
// it at once, so a test that flushes pending work sees all of it.
vi.mock("node:fs/promises", async () => {
  const fs = await import("node:fs");
  const now = <A extends unknown[], R>(run: (...args: A) => R) => async (...args: A) => run(...args);
  const promises = {
    chmod: now(fs.chmodSync), mkdir: now(fs.mkdirSync), readFile: now(fs.readFileSync),
    rm: now(fs.rmSync), writeFile: now(fs.writeFileSync),
  };
  return { ...promises, default: promises };
});

// Network access is opt-in only via individual test doubles. A missing mock
// must never open a real websocket or request a paid model catalog.
const offline = () => { throw new Error("Unexpected network access in Thread Voice test"); };
globalThis.fetch = offline;
globalThis.WebSocket = class { constructor() { offline(); } } as unknown as typeof WebSocket;
