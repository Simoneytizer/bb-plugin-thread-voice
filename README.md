# Thread Voice for bb

Talk to a [bb](https://getbb.app) thread with a voice that has read it. Ask what
was decided and it answers from the conversation. Ask for new work and it hands
your words to the thread's agent, then tells you the result.

Thread Voice is built on [Voice Mode](https://github.com/steveafrost/bb-plugin-voice-mode)
by Steve Frost (MIT). Voice Mode starts a chat with the thread's title and the
agent's latest message; Thread Voice adds the conversation. The audio, the
composer controls and the provider connections come from Voice Mode.

## Install

```bash
bb plugin install 'git:https://github.com/Simoneytizer/bb-plugin-thread-voice.git@semver:^0.1.0'
```

Needs bb 0.52 or later. Then add an OpenAI or Gemini API key under
**Settings → Plugins → Thread Voice → Connection**, unless a plugin already
gives bb a realtime connection. If you also have Voice Mode or another plugin
that replaces the send button, disable it: both would claim the same button and
shortcut.

## Use

- With an empty composer and an idle agent, click the waveform. Or press
  **Ctrl+Shift+V** any time, and again to end the chat. You can rebind it in
  Settings → Keyboard ("Start or end voice chat").
- Ask about the thread, ask for work, ask "is it done?", or say "stop" to stop
  the agent. Talk over the voice to interrupt it.
- If the agent asks a question or needs a permission, the voice tells you to
  answer it in bb.
- Leave the thread and the chat goes on in a pill at the bottom of the sidebar.
- One chat runs at a time. It ends after 5 quiet minutes (20 while the agent
  works), and after 30 minutes in any case.

## What the voice knows

| When | What it gets |
| --- | --- |
| Start of a chat | Your messages and the agent's replies, newest first up to the limit |
| During the chat | New messages, typed ones included, up to about 10,000 tokens per update (6,000 on GPT-Live) |
| End of a turn | The agent's final message, up to 16,000 characters, which it sums up aloud |
| "Where is it at?" | What the agent has written since the last update |

It doesn't get commands, file contents or tool output, unless a message quotes
them. Attachments show up as file names. Very long messages are shortened in the
middle.

**Thread context** sets the limit: the latest agent message only, or up to
10,000, 30,000 (default) or 60,000 tokens. The plugin counts tokens cautiously,
so real use is usually lower. Some models get less, whatever you choose:

- **GPT-Live** takes 8,192 tokens of history at most when a chat starts, so it
  gets about 6,000. Updates during the chat are split into small pieces.
- **Models with a 32,000-token window**, such as `gpt-realtime` and
  `gpt-realtime-mini`, start with 12,000.
- **Gemini Live** stops talking when text arrives, so typed messages wait and go
  out with the agent's next result.

### Cost

The voice provider bills the thread text on top of the audio. On
`gpt-realtime-2.1` in December 2026, text input is $4 per million tokens and
$0.40 when cached: a 30,000-token thread costs about $0.12 to start, then about
$0.012 per spoken reply while the cache holds. The thread also counts toward
your tokens-per-minute limit each time the voice speaks. If you hit it, choose a
lower limit.

## Settings

**Settings → Plugins → Thread Voice**, or the command line:

```bash
bb thread-voice config                         # every setting; add --json for JSON
bb thread-voice config set threadContext 10k
bb thread-voice config unset threadContext     # back to the default
bb thread-voice config set openaiApiKey --value-stdin < key.txt
```

| Key | Values | Default |
| --- | --- | --- |
| `threadContext` | `latest`, `10k`, `30k`, `60k` | `30k` |
| `connection` | `auto`, `plugin`, `plugin:<id>`, `openai-api-key`, `gemini-api-key` | `auto` |
| `voice` | `marin`, `cedar`, `alloy`, `ash`, `ballad`, `coral`, `echo`, `sage`, `shimmer`, `verse` | `marin` |
| `geminiVoice` | `Kore`, `Puck`, `Aoede`, `Charon`, `Fenrir`, `Leda`, `Orus`, `Zephyr` | `Kore` |
| `messageText` | `verbatim` (your words) or `rewritten` (by the voice model) | `verbatim` |
| `prefixMessages` | start spoken messages with `[Thread Voice]` | `false` |
| `widgetStyle` | `detailed`, `compact` | `detailed` |
| `realtimeModel` | an OpenAI model id | `gpt-realtime-2.1` with an API key |
| `geminiModel` | a Gemini Live model id | `gemini-live-1` with an API key |
| `transcribeModel` | a model id | `gpt-4o-mini-transcribe` |
| `delegationModel` | a model id, for GPT-Live | automatic |
| `openaiApiKey`, `geminiApiKey` | your key | not set |

**Connection mode** decides where your audio and thread text can go. **Automatic**
tries plugins that publish a `realtimeConnection` RPC, by plugin id, then your
saved OpenAI key, then your Gemini key. It can move on to the next one before the
microphone starts, never after. Pick one plugin or key to rule out the others.

### Connection plugins

A connector publishes a `realtimeConnection` RPC that returns
`{ protocol, url, headers?, model? }`, with a `wss://` URL and the protocol
`openai-realtime`, `openai-live` (model required) or `gemini-live`. It may also
publish `models.list`. For example,
[Realtime Gateway](https://github.com/steveafrost/bb-plugin-realtime-gateway)
runs voice through a Vercel AI Gateway key.

## Privacy and safety

- During a chat, the voice provider gets your microphone audio, the thread's
  title, and its messages up to your limit. With **Latest agent message only**,
  it gets the title, that message, and the first 2,500 characters of each reply.
- Each API key is a file only your user can read (`0600`), in the plugin's
  directory on the bb host. It goes to that provider and nowhere else, and is
  never shown again.
- Messages can quote text from anywhere, so they reach the voice as data. They
  are never part of its instructions, updates the plugin sends can't trigger a
  tool, and the voice can send the agent at most one message per thing you say.
  In `verbatim` mode that message is always your own words.

## Limits

- bb has no plugin slot for its send button, so the plugin finds it in bb's
  markup. If a bb update changes that, the waveform moves next to bb's own
  buttons, which keep working.
- After a disconnect, check the thread before repeating a request: the agent may
  already have it.

## Develop

```sh
npm install
npm run typecheck && npm test
bb plugin build && bb plugin install . --yes
```

- `context.ts`: reads the thread's messages from bb's timeline and fits them to a
  model.
- `server.ts`: the session. Relays audio to the provider and runs the voice's
  tools against the thread. `live.ts` and `gemini.ts` hold what those protocols
  need.
- `app.tsx`, `session.ts`, `audio.ts`: the composer controls, microphone and
  playback.
- `test/`: fake bb hosts, sockets and audio. Tests never reach the network.

## License

MIT. Copyright Steve Frost and Simon Moreau.
