# Mausvia MCP server

One MCP server for Mausvia Android. It gives an MCP client two things:

- **the app's models**: all 27 chat providers the app supports, with your own keys. Claude can call GPT models, ChatGPT can call Claude models, and either can call Groq or Gemini;
- **connectors**: Gmail, Google Drive, Notion, GitHub and Slack as MCP tools.

It is plain Node.js (18 or newer), with no dependencies and no build step. It runs two ways:

| Mode | Command | Used by |
|---|---|---|
| stdio | `node mcp/server.js` | Claude Desktop, Claude Code, Cursor, any local MCP client |
| HTTP | `node mcp/server.js --http --port 8765` | Claude web/mobile connectors and ChatGPT, through a public HTTPS URL |

## 1. Configure

```sh
cp mcp/config.example.json mcp/config.json
```

`mcp/config.json` is gitignored. Every value can also come from an environment variable, which wins over the file.

| What | Config key | Environment variable |
|---|---|---|
| Provider key | `providers.<id>.key` | `<ID>_API_KEY`, e.g. `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GROQ_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY` |
| Provider base URL | `providers.<id>.base` | `<ID>_BASE_URL` |
| Default model | `defaults.provider`, `defaults.model` | |
| Google (Gmail + Drive) | `connectors.google.client_id`, `client_secret`, `refresh_token` | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN` |
| Notion | `connectors.notion.token` | `NOTION_TOKEN` |
| GitHub | `connectors.github.token` | `GITHUB_TOKEN` |
| Slack | `connectors.slack.token` | `SLACK_BOT_TOKEN` |
| HTTP bearer token | `http.token` | `MAUSVIA_MCP_TOKEN` |
| Write tools | `writes: true` | `MAUSVIA_WRITES=1` |

Check what is ready:

```sh
node mcp/auth.js check
```

### Google (Gmail and Drive)

You need your own OAuth client; it is free and takes a few minutes.

1. In [Google Cloud Console](https://console.cloud.google.com/), create a project and enable the **Gmail API** and **Google Drive API**.
2. OAuth consent screen: External, and add your own address as a test user.
3. Credentials, Create credentials, **OAuth client ID**, type **Desktop app**.
4. Run the login helper and follow the link it prints:

```sh
GOOGLE_CLIENT_ID=... GOOGLE_CLIENT_SECRET=... node mcp/auth.js google
```

It asks for `gmail.readonly`, `gmail.send` and `drive.readonly`, then prints a `refresh_token` block to paste into `connectors.google`.

### Notion

Create an internal integration at [notion.so/my-integrations](https://www.notion.so/my-integrations), copy the secret into `connectors.notion.token`, and **share the pages you want it to read with that integration** in Notion. Notion only returns what the integration has been shared.

### GitHub

Make a personal access token at [github.com/settings/tokens](https://github.com/settings/tokens). Classic with `repo` scope, or fine-grained with read access to the repos you want, plus issues write if you turn write tools on. Put it in `connectors.github.token`.

### Slack

Create a Slack app at [api.slack.com/apps](https://api.slack.com/apps), add a bot token with `channels:read`, `groups:read`, `chat:write` and `users:read`, install it to your workspace, and invite the bot to the channels it should read. Put the `xoxb-...` token in `connectors.slack.token`.

## 2. Connect a client

### Claude Desktop (local, stdio)

Edit `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "mausvia": {
      "command": "node",
      "args": ["/absolute/path/to/mausvia-android/mcp/server.js"],
      "env": { "MAUSVIA_CONFIG": "/absolute/path/to/mausvia-android/mcp/config.json" }
    }
  }
}
```

Restart Claude Desktop. The tools show up under the tools icon in a chat.

### Claude Code and Cursor (stdio)

```sh
claude mcp add mausvia -- node /absolute/path/to/mcp/server.js
```

Cursor uses the same `mcpServers` block as Claude Desktop in `.cursor/mcp.json`.

### Claude web, desktop and mobile (remote connector)

Claude connects to a remote MCP server from Anthropic's servers, so the server needs a public HTTPS URL on port 443. A tunnel is the quick way:

```sh
node mcp/server.js --http --port 8765
cloudflared tunnel --url http://127.0.0.1:8765
```

Then in Claude: **Settings, Connectors, Add custom connector**, paste the `https://....trycloudflare.com/mcp` URL, sign-in method **API key**, and paste the value of `http.token` as the key (Claude sends it as `Authorization: Bearer`). Custom connectors are available on the free plan too, one per account.

A quick tunnel gives a new hostname each time it restarts, so the connector has to be updated. A named Cloudflare tunnel on a domain you own keeps one stable URL.

### ChatGPT

Custom MCP servers in ChatGPT need a **Business, Enterprise or Edu** workspace, on the web. Free, Plus and Pro accounts cannot add one. If you have a workspace: **Plugins, plus button, Add custom MCP server**, then the public HTTPS URL (or a Secure MCP Tunnel), authentication **bearer token** with the same `http.token`, acknowledge the warning, and create.

## 3. Tools

| Group | Tools |
|---|---|
| Models | `list_providers`, `list_models`, `chat`, `connector_status` |
| Gmail | `gmail_search`, `gmail_read` (+ `gmail_send`) |
| Drive | `drive_search`, `drive_read` |
| Notion | `notion_search`, `notion_read_page` (+ `notion_create_page`, `notion_append`) |
| GitHub | `github_whoami`, `github_list_repos`, `github_get_repo`, `github_list_issues`, `github_read_file`, `github_search_code` (+ `github_create_issue`) |
| Slack | `slack_list_channels`, `slack_read_history` (+ `slack_post_message`) |

Tools in brackets only exist when `writes` is on. With writes off the server is read-only: it cannot send mail, post, create issues or edit Notion.

`chat` takes `provider`, `model`, `prompt` or `messages`, and optional `system`, `temperature`, `max_tokens`, `effort`. Provider ids come from `list_providers` and match the app's API page: `openai`, `anthropic`, `gemini`, `groq`, `openrouter`, `xai`, `deepseek`, `mistral`, `cerebras`, `together`, `fireworks`, `deepinfra`, `nvidia`, `cohere`, `sambanova`, `huggingface`, `vercel`, `moonshot`, `zai`, `minimax`, `qwen`, `baseten`, `novita`, `siliconflow`, `ai21`, `cloudflare`, `ollama`.

## 4. Safety

- `config.json` holds keys and tokens. It is gitignored; never commit it.
- The HTTP mode refuses to listen on a non-loopback address unless a bearer token is set.
- Reads are capped: Gmail and Drive 25 items, transcripts 20 000 characters, code and docs 40 000 characters.
- Write tools are off unless you turn them on, and each one says in its description that it acts as you.

## 5. Test

```sh
node mcp/test/smoke.mjs
```

It starts a local mock of the provider and connector APIs, runs the server over stdio and HTTP, and checks 24 behaviours: the handshake, the tool list, write gating, chat against OpenAI-compatible, Anthropic and Gemini shapes, Gmail search/read/send, Drive search/export, GitHub, Notion, Slack, `connector_status`, token rejection and SSE replies.

## Limits

- One server per person: the tokens in the config are yours, so do not host it for other people.
- No OAuth flow inside the MCP server itself; Google uses a refresh token, the others use static tokens. Claude's connector screen will ask for an API key, not a full sign-in.
- `gmail_read` returns text only; attachments are not downloaded.
- Slack reads channels the bot was invited to.
- Nothing here runs on the phone. The app keeps its own keys on the device; this server is a separate copy you configure on a computer or a small server.
