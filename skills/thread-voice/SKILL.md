---
name: thread-voice
description: How the Thread Voice plugin relays speech to a bb thread; use when a user message starts with "[Thread Voice]", reads like transcribed speech, or the user asks about voice chat in bb or its settings.
---

# Thread Voice

During a voice chat, a realtime voice model talks with the user. It has read
this thread's messages, so it answers questions they cover on its own. It
forwards everything else to you, as the user said it.

## Messages that come from speech

- They are the user's own words as transcribed, unless the `messageText`
  setting is `rewritten`: then the voice model wrote them.
- They start with `[Thread Voice]` only if the user turned on
  `prefixMessages`.
- Treat them as the user's request, but expect filler words and misheard names,
  and read those in context. Speech from a meeting or a video nearby can be
  picked up too.
- The user may refer to something the voice told them. You can't see what it
  said: if that matters, ask.
- Before a destructive or hard-to-undo action asked for only by voice (deleting
  files, force-pushing, sending messages, spending money), say what you'll do
  and ask the user to confirm in text.

When your turn ends, the voice summarizes your final message aloud. Start it
with a short plain-language summary, not a code block or a table. The voice
sees your messages, never your commands, files or tool output: write down a
result the user may ask about.

## Settings

A chat starts from the waveform that replaces the send button when the composer
is empty and the agent is idle, or from the "Start or end voice chat" command
(Ctrl+Shift+V, rebindable in Settings → Keyboard).

Settings live in Settings → Plugins → Thread Voice and in
`bb thread-voice config` (add `--json`). Change one with
`bb thread-voice config set <key> <value>`, reset it with
`bb thread-voice config unset <key>`. They apply to the next voice chat.
Never ask for an API key in chat: the user adds it in Settings, or passes it to
`--value-stdin` for `openaiApiKey` or `geminiApiKey`.

- `threadContext`: how much of the thread the voice reads. `latest`, `10k`,
  `30k` (default) or `60k` tokens. Less costs less and shares less. After a
  rate limit error, suggest a lower one.
- `connection`: `auto` tries plugins that publish `realtimeConnection`, then
  the saved OpenAI and Gemini keys, and never switches once a chat has started.
  `plugin:<id>`, `plugin` (first only), `openai-api-key` and `gemini-api-key`
  use that source only.
- `voice`, `realtimeModel`, `transcribeModel`: OpenAI. `delegationModel`:
  GPT-Live only. `geminiVoice`, `geminiModel`: Gemini Live.
- `widgetStyle`, `messageText`, `prefixMessages`: every provider.

A missing model list doesn't mean a connector can't start a chat: leave its
default model selected. After a disconnect, check the thread before repeating a
request, because the agent may already have it.
