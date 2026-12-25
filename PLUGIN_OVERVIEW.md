Click the waveform in an empty composer, or press **Ctrl+Shift+V**, and talk. The voice starts out knowing what you and the agent already wrote in the thread.

## What you get

- **Answers from the thread.** Ask what you decided, what the agent found, or where things stand. The voice answers at once when the messages cover it.
- **Work goes to the agent.** Ask for anything new and your words are sent to the thread's agent. The voice tells you the result when the turn ends.
- **It keeps up.** Messages you type and replies the agent writes during the chat reach the voice too.
- **Interrupt any time.** Talk over the voice and it stops. A pill shows the status, with mute and end.

## How much it reads

The voice gets messages only, not commands, files or tool output. **Thread context** sets the limit: the latest message, or up to 10,000, 30,000 (default) or 60,000 tokens, newest first. GPT-Live accepts less, about 6,000 tokens at the start.

## Requirements

- An OpenAI or Gemini API key, or a bb plugin that provides a realtime connection. Voice is billed by that provider, and more thread context costs more.
- A microphone, and a browser that allows it.
- If you use another plugin that replaces the send button, disable one of the two.

## Privacy

During a voice chat, your microphone audio, the thread's title and its messages go to the voice provider you chose. Pick **Latest agent message only** to share less. Keys stay on your bb host.

Built on [Voice Mode](https://github.com/steveafrost/bb-plugin-voice-mode) by Steve Frost, under the MIT license.
