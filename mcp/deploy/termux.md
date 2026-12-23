# Running the MCP server on the phone (Termux)

This works for models, connectors and per-bot files. It does not give you per-bot browsers, and ChatGPT or Claude cannot reach it: those apps connect from their own cloud, and your phone is not on the public internet.

## What you get

- `chat`, `list_models`, `list_providers`: every provider the app supports, with your keys
- Gmail, Drive, Notion, GitHub and Slack tools
- per-bot scratch folders, and `bot_shell` if you turn it on

## Install (once)

1. Termux from F-Droid (the Play Store build is discontinued).
2. In Termux:

```sh
pkg update && pkg install -y nodejs git
git clone https://github.com/zaid-wa-ai-172/mausvia-android
cd mausvia-android
cp mcp/config.example.json mcp/config.json
```

3. Put your keys in `mcp/config.json` (`nano mcp/config.json`), or export them:

```sh
export OPENAI_API_KEY=... ANTHROPIC_API_KEY=... GROQ_API_KEY=...
```

4. Run it:

```sh
node mcp/server.js --http --port 8765 --host 127.0.0.1
```

The health check is `curl http://127.0.0.1:8765/healthz`.

## Keep it alive

- `termux-wake-lock` (from `pkg install termux-api`) stops Android from freezing the process.
- Turn off battery optimisation for Termux in Android settings, otherwise Doze kills it when the screen is off.
- A small Node process costs very little battery; a browser per bot does not, and Android will kill a headless Chromium under memory pressure. Leave the browser tools off on the phone.

## Connecting to it

- From the Mausvia app on the same phone, `http://127.0.0.1:8765/mcp` is reachable, but the app has to speak MCP for that; today it does not.
- Claude Desktop, Claude web, ChatGPT and Cursor cannot reach a phone. For those, host the server (see the main README) or run the Docker image on a small VPS.
