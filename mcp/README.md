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
| Bots | `bots: [{ "id": "maus", "name": "Maus" }]` | |
| Browser | `browser.headless`, `browser.channel` (`chrome` to use installed Chrome), `browser.no_sandbox` | `MAUSVIA_BROWSER_CHANNEL`, `MAUSVIA_BROWSER_NO_SANDBOX=1` |
| Per-bot shell | `computer.shell: true` (or top-level `shell`) | `MAUSVIA_SHELL=1` |
| Shell network | `computer.network: true` | |
| Local-only tools | `local: true` (or `MAUSVIA_LOCAL=1`) turns on bot, file, shell and desktop tools. Off by default, so a hosted deployment never exposes them | `MAUSVIA_LOCAL=1` |
| Google OAuth client | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | same names |
| Public URL for OAuth | `MAUSVIA_PUBLIC_URL` | same name |
| Local VM desktop | `computer.desktop.enabled: true` (memory, cpus, max_instances, idle_minutes, max_lifetime_minutes) | `MAUSVIA_DESKTOP=1`, `MAUSVIA_CONTAINER_RUNTIME`, `MAUSVIA_DESKTOP_IMAGE` |

Check what is ready:

```sh
node mcp/auth.js check
```

### Google (Gmail and Drive)

Two ways, and the phone way needs no computer:

**From the app (no computer).** Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` on the server once, then in the app open Settings > MCP server > Google and tap it. The app opens the server's own `/oauth/google/start` page in your browser, you approve with the Google account, the browser says "Google connected", and the app picks up the refresh token and keeps it in the Android Keystore. From then on the app sends that token to the server on each request (`x-mausvia-google`), so the server stores nothing.

**From a computer.** `node mcp/auth.js google` still works and prints a refresh token to paste into `connectors.google` for a server you run yourself.

Either way you need one OAuth client of your own, made once in [Google Cloud Console](https://console.cloud.google.com/):

1. Create a project, enable the **Gmail API** and **Google Drive API**.
2. OAuth consent screen: External, add your own address as a test user.
3. Credentials, Create credentials, **OAuth client ID**, type **Web application**, and add the redirect URI `https://<your-server>/oauth/google/callback` (for the deployed one: `https://mausvia-mcp.onrender.com/oauth/google/callback`).
4. Put the client id and secret in the server's environment as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

The server asks for `gmail.readonly`, `gmail.send` and `drive.readonly`.

### Notion

Create an internal integration at [notion.so/my-integrations](https://www.notion.so/my-integrations), copy the secret into `connectors.notion.token`, and **share the pages you want it to read with that integration** in Notion. Notion only returns what the integration has been shared.

### GitHub

Make a personal access token at [github.com/settings/tokens](https://github.com/settings/tokens). Classic with `repo` scope, or fine-grained with read access to the repos you want, plus issues write if you turn write tools on. Put it in `connectors.github.token`.

### Slack

Create a Slack app at [api.slack.com/apps](https://api.slack.com/apps), add a bot token with `channels:read`, `groups:read`, `chat:write` and `users:read`, install it to your workspace, and invite the bot to the channels it should read. Put the `xoxb-...` token in `connectors.slack.token`.

## 2. Where to run it

ChatGPT and Claude reach an MCP server from their own cloud, so it needs a public HTTPS URL. A phone can host it only for the phone itself. What is actually free today (checked Dec 23, 2026):

| Host | Card at signup | Free allowance | The catch |
|---|---|---|---|
| Render free web service (`mcp/deploy/render.yaml`) | their free docs do not ask for one | 750 instance-hours a month, Docker deploy, public HTTPS | sleeps after 15 minutes idle and takes about a minute to wake, ephemeral disk, smallest plan: no room for Chromium |
| GitHub Codespaces | no payment details needed | 120 core-hours and 15 GB a month, 2 cores / 8 GB, Docker inside | a dev environment: stops on idle, per-session URL, not meant as hosting |
| Fly.io (`mcp/deploy/fly.toml`) | no card for the $1 starter credit, card for the $5 a month free plan | $5 of usage a month | a card to keep it; otherwise a small always-on machine |
| Oracle Cloud Always Free | card required, their FAQ explains why | 2 micro VMs plus the Ampere A1 allowance (2 OCPU / 12 GB) | card, "out of host capacity", accounts idle 30 days can be reclaimed. The only free place the whole thing fits |
| Hugging Face Spaces | — | static Spaces free | Docker Spaces now need PRO, so no |
| Koyeb, Railway | trial credits | small instances | the credit runs out, then a card |

If you only have a phone: Render for the MCP without the browser tools (models and connectors work there), and see `mcp/deploy/termux.md` for running it in Termux on the phone itself, which only your own app could reach. Per-bot browsers and desktops need the Oracle VM or a paid VPS.

## 3. Connect a client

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

## 4. Tools

| Group | Tools |
|---|---|
| Models | `list_providers`, `list_models`, `chat`, `connector_status` |
| Gmail | `gmail_search`, `gmail_read` (+ `gmail_send`) |
| Drive | `drive_search`, `drive_read` |
| Notion | `notion_search`, `notion_read_page` (+ `notion_create_page`, `notion_append`) |
| GitHub | `github_whoami`, `github_list_repos`, `github_get_repo`, `github_list_issues`, `github_read_file`, `github_search_code` (+ `github_create_issue`) |
| Slack | `slack_list_channels`, `slack_read_history` (+ `slack_post_message`) |
| Bots | `bot_list`, `bot_create`, `browser_open`, `browser_read`, `browser_click`, `browser_type`, `browser_press`, `browser_screenshot`, `browser_close`, `browser_status` |
| Per-bot computer | `computer_status`, `bot_list_files`, `bot_read_file`, `bot_write_file` (+ `bot_shell`) |
| Local VM desktop | `desktop_status`, and when enabled `desktop_start`, `desktop_stop`, `desktop_screenshot`, `desktop_exec`, `desktop_open_url`, `desktop_read_page` |

Tools in brackets only exist when `writes` is on. With writes off the server is read-only: it cannot send mail, post, create issues or edit Notion.

`chat` takes `provider`, `model`, `prompt` or `messages`, and optional `system`, `temperature`, `max_tokens`, `effort`. Provider ids come from `list_providers` and match the app's API page: `openai`, `anthropic`, `gemini`, `groq`, `openrouter`, `xai`, `deepseek`, `mistral`, `cerebras`, `together`, `fireworks`, `deepinfra`, `nvidia`, `cohere`, `sambanova`, `huggingface`, `vercel`, `moonshot`, `zai`, `minimax`, `qwen`, `baseten`, `novita`, `siliconflow`, `ai21`, `cloudflare`, `ollama`.

## 5. Bots with their own browser and computer

Every bot gets two private things, and nothing is shared between bots:

- its own browser profile, so cookies, localStorage and logins stay inside that bot: `mcp/state/bots/<id>/browser-profile`
- its own scratch folder: `mcp/state/bots/<id>/files`

```sh
cd mcp && npm i playwright && npx playwright install chromium
```

That install is the only optional dependency; without it the browser tools are not listed and `browser_status` says so. If Chrome is already installed, set `"browser": { "channel": "chrome" }` and skip the Chromium download.

Isolation is per browser profile, not per tab: each bot launches its own Chromium with its own user-data-dir. `mcp/test/browser.mjs` proves it by setting a cookie and localStorage as one bot and reading the same page as another bot, which sees neither.

### Computer backends

Same four placements OpenMausBot documents, with what this server actually has:

| Backend | Isolation | Best for | In this server |
|---|---|---|---|
| This computer | None | Working with local apps and files you explicitly approve | Built. Opt in with `"shell": true`. It is a shell and a files folder on the host, as your user |
| Local VM | Containerised desktop | Repeatable browser and desktop work on your own machine | Built. Opt in with `"computer": { "desktop": true }`. Needs Docker or Podman. Free |
| Cloud desktop | Hosted remote desktop | Always-available isolated Linux work | Not built. Hosted desktops are paid; the numbers are below |
| Self-hosted VPS | Hardened container over SSH | Using infrastructure you own | Not a separate backend: run this server on the VPS and the local VM row applies there |

The split is simple: every backend that runs on a machine you already own is free. Only the hosted cloud desktop costs money.

### Local VM: a desktop per bot

One container per bot, from the image in `mcp/desktop/`:

```sh
docker build -t mausvia-desktop:latest mcp/desktop    # or: podman build ...
```

The container runs Xvfb, a window manager, x11vnc and one Chromium. Each bot gets:

- its own container `mausvia-bot-<id>`, its own named volume for `/home/bot` (files, browser profile, cookies), and its own bind mount of `mcp/state/bots/<id>/files` at `/work`
- a virtual screen you can take over over VNC, and Chromium's DevTools port for driving the page
- a hard cap: `--memory` (default 4 GB, no swap beyond it), `--cpus` (2), `--pids-limit` (512), `--security-opt no-new-privileges`, plus a cap on how many desktops may run at once (default 2)

Tools, listed only when the backend is enabled: `desktop_start`, `desktop_stop`, `desktop_status`, `desktop_screenshot` (returns the screen as an image), `desktop_exec` (a shell inside the container, not on your host), `desktop_open_url` (opens a URL in the container's browser), `desktop_read_page` (reads it as text; needs Playwright).

Lifecycle: start on demand, stop after 15 idle minutes, and a hard 120 minute lifetime cap. Both are configurable (`idle_minutes`, `max_lifetime_minutes`). Files and the browser profile survive a stop; `desktop_stop` only stops the container.

Podman is checked before Docker, which is what you want on Windows. If neither is reachable, the tools refuse with the install message instead of failing obscurely, and if the image is missing they print the exact build command.

```json
{
  "computer": {
    "desktop": {
      "enabled": true,
      "runtime": "docker",
      "image": "mausvia-desktop:latest",
      "memory_gb": 4,
      "cpus": 2,
      "max_instances": 2,
      "idle_minutes": 15,
      "max_lifetime_minutes": 120
    }
  }
}
```

### What a hosted cloud desktop costs

If you want a desktop that is always up and not on your machine, that is the one paid row. Checked Dec 23, 2026:

| Option | Free allowance | What it means |
|---|---|---|
| [Oracle Cloud Always Free](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm) | 2 AMD micro VMs plus an Ampere A1 allowance of 1,500 OCPU-hours and 9,000 GB-hours a month (Oracle puts that at 2 OCPU / 12 GB for Always Free tenancies) | The only always-free hosted VM. Card at signup, and "out of host capacity" is common. 12 GB is roughly ten headless browsers |
| [Google Cloud free tier](https://docs.cloud.google.com/free/docs/free-cloud-features) | 1 e2-micro per month in us-west1, us-central1 or us-east1, 30 GB disk, 1 GB egress; $300 for 90 days on top | 1 GB of RAM, so one or two desktops. The $300 trial buys a bigger VM for three months |
| [AWS free tier](https://aws.amazon.com/free/free-tier-faqs/) | Up to $200 of credits over 6 months for new accounts | No long-term free VM |
| [GitHub Codespaces](https://docs.github.com/en/billing/concepts/product-billing/github-codespaces) | 120 core-hours and 15 GB a month on a free personal account | A 2-core codespace is 60 hours a month total; dev environments, not a desktop API |
| [E2B](https://e2b.dev/pricing) | $100 one-time credit, sessions up to 1 hour, 10 concurrent sandboxes, up to 8 vCPU / 8 GiB each | Closest fit for a sandbox per bot. $0.0504 per vCPU-hour plus $0.0162 per GiB-hour, so a 2 vCPU / 2 GiB bot is about $0.13 an hour; ten bots an hour a day is about $40 a month once the credit is gone |

## 6. Hosted build versus local build

The same server serves two jobs, and they should not be the same deployment:

| | Hosted (Render, a VPS) | Local (a computer you own) |
|---|---|---|
| Models, Gmail, Drive, Notion, GitHub, Slack | yes | yes |
| `bot_create`, `bot_list_files`, `bot_read_file`, `bot_write_file`, `bot_shell` | never listed (local tools are off unless `local: true`) | yes, behind `local: true` and their own switches |
| Per-bot browsers and container desktops | no | yes |
| Where the token lives | the app (Keystore) or the client | the client |

By default the list is exactly the model tools plus the connectors: 18 tools. Local tools need `local: true` in the config or `MAUSVIA_LOCAL=1`. Nothing on the server can read or write files on the host, because there is no file tool to call.

## 7. Safety

- `config.json` holds keys and tokens. It is gitignored; never commit it.
- The HTTP mode refuses to listen on a non-loopback address unless a bearer token is set.
- Reads are capped: Gmail and Drive 25 items, transcripts 20 000 characters, code and docs 40 000 characters.
- Write tools are off unless you turn them on, and each one says in its description that it acts as you.

## 8. Test

```sh
node mcp/test/smoke.mjs
```

It starts a local mock of the provider and connector APIs, runs the server over stdio and HTTP, and checks 32 behaviours: the handshake, the tool list, write gating, chat against OpenAI-compatible, Anthropic and Gemini shapes, Gmail search/read/send, Drive search/export, GitHub, Notion, Slack, `connector_status`, the bot folder tools, token rejection and SSE replies.

```sh
node mcp/test/browser.mjs
```

```sh
node mcp/test/desktop.mjs
```

That one does not need Docker: a fake `docker` on the PATH records every call and keeps container state, so it checks 12 behaviours of the desktop backend: the caps passed to `docker run`, the VNC and DevTools ports, a screenshot coming back as an image, exec reaching the container, the instance cap, an explicit stop, the idle stop, the "image is not built" message, the "no runtime found" refusal, and the backend staying off unless enabled. It does not build or boot the image; that needs a real Docker or Podman.

```sh
node mcp/test/browser.mjs
```

That one needs Playwright and a browser, and checks 15 behaviours of the per-bot browser and computer: that two bots cannot see each other's cookie or localStorage, click by text, a screenshot coming back as an image, file writes staying inside the bot folder, a path escape being refused, and the shell running inside the bot folder.

## 9. Limits

- One server per person: the tokens in the config are yours, so do not host it for other people.
- No OAuth flow inside the MCP server itself; Google uses a refresh token, the others use static tokens. Claude's connector screen will ask for an API key, not a full sign-in.
- `gmail_read` returns text only; attachments are not downloaded.
- Slack reads channels the bot was invited to.
- Nothing here runs on the phone. The app keeps its own keys on the device; this server is a separate copy you configure on a computer or a small server.
- Each open bot browser is a real Chromium: expect 250-500 MB of RAM each. Browsers close after 10 idle minutes (`MAUSVIA_BROWSER_IDLE_MS`).
- Screenshots are saved under `mcp/state/bots/<id>/screenshots` as well as returned to the client.
- `bot_shell` is a host shell, not a VM. Leave it off unless you want that.
- The desktop image is ~700 MB and each running desktop takes its own memory (4 GB by default). Two at a time is the default cap for a reason.
- The desktop image has not been built or booted by me: this machine has no Docker or Podman. The backend's own logic is tested against a fake runtime, the image itself is not.
- On a phone, none of the browser or desktop backends is realistic: Android kills a headless Chromium under memory pressure. Use the model and connector tools there.
