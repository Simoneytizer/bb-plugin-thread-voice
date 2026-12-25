# Changelog

## 0.1.0

First release. Based on [Voice Mode 0.4.1](https://github.com/steveafrost/bb-plugin-voice-mode)
by Steve Frost, with these changes:

- The voice reads the thread's messages when a session starts, and every new
  message while it runs, typed ones included. **Thread context** sets how much:
  the latest message only, or up to 10,000, 30,000 (default) or 60,000 tokens.
- It answers from those messages when they cover the question, and sends the
  rest to the agent.
- It gets each reply up to 16,000 characters, instead of 2,500.
- Asking for progress includes what the agent has written since the last update.
- The default OpenAI model is `gpt-realtime-2.1`.
- A reply stopped by the provider's rate limit now says so.
- Needs bb 0.52 or later. Settings and keys are the plugin's own: nothing is
  read from Voice Mode.
