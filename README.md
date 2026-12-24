# Mausvia Android

Mausvia Android (repo name `mausvia-android`, app name Maus Bot) is an open-source Grok-style AI chat bot for Android. Called Maus Bot, it brings chat, voice input, custom agents, and file support to a lightweight Android app using your own Groq or Google Gemini API key. Looking for a grok bot mobile app, a grok bot for Android, or an open-source Grok bot APK? Download the AI chat bot APK from Releases. The design is inspired by Grok; this project is not affiliated with xAI.


It is a native WebView shell (about 550 KB APK) around a single-file web app. It is **not** the OpenMausBot engine; the look is inspired by [OpenMausBot](https://github.com/milind-soni/OpenMausBot).

## Features

- Streaming chat, Markdown, per-agent threads and history
- **Agents**: unlimited custom agents with name, photo, job, personality, system instructions, provider and model per agent, per-agent tools, per-agent memory, duplicate, archive, delete, JSON import and export, and templates
- **Profile**: name, nickname, photo and custom instructions applied to every chat
- **Attachments**: photos (vision) and documents (PDF, DOCX, XLSX, PPTX, CSV, text), read on the device
- **Voice**: Android speech-to-text input and text-to-speech replies with a voice picker
- **Image generation**: free Pollinations by default, optional Gemini image models (paid-only on Google's side)
- **Plugins**: web search, calculator, units and currency, YouTube, calendar, open apps, date and time, memory. The model calls them as tools
- **MCP connector** (v7.3): Settings > MCP server. Paste an MCP server URL and bearer token, Connect, and the bot can call that server's tools in a chat (models, Gmail, Drive, Notion, GitHub, Slack). Read tools are on; write tools stay hidden until you allow them. The token is kept in the Android Keystore, not in plain preferences. The server side is in [mcp/](mcp/README.md)
- **Share in and out**: Maus Bot appears in Android's share sheet (text and links fill the message box, images attach). Tap the dots under a message to copy, share or read it aloud; generated images have a Share button
- **Open apps**: a tool and a picker to launch installed apps by name
- **YouTube (read only, API key)**: search videos and channels, channel stats and latest uploads, video stats
- **Calendar**: read events from the phone's calendar (asks permission), add events through your Calendar app (you tap Save), read public Google calendars such as holidays with an API key
- **Proactive assistant**: local scheduled check-in notifications (no push server)
- Light, dark and system themes, Settings pages in the style of Claude's mobile app

## Screenshots

| Chat | Profile | Agent editor |
|---|---|---|
| ![chat](docs/chat-attach.png) | ![profile](docs/profile.png) | ![agent](docs/agent-editor.png) |

| Settings | Voice | Plugins |
|---|---|---|
| ![settings](docs/settings.png) | ![voice](docs/voice.png) | ![plugins](docs/plugins.png) |

| Apps and sharing | Message actions |
|---|---|
| ![apps](docs/apps.png) | ![actions](docs/message-actions.png) |

## Getting keys

- Groq: https://console.groq.com/keys (free tier)
- Gemini: https://aistudio.google.com/apikey (free tier for chat)
- Optional: Tavily (better web search), YouTube Data API (video stats)

Open the app, go to Settings > API and paste your keys. They are stored only on the device and sent only to the provider you chose.

## Build

You need JDK 17+, the Android SDK (build-tools 33.0.2, platform android-33) and `zip`.

```sh
export ANDROID_HOME=$HOME/Android/Sdk
VC=1 VN=1.0 ./build.sh        # output: build/MausBot.apk
```

It uses aapt2, javac, d8, zipalign and apksigner directly, with no Gradle. Without `KS` set it creates a throwaway debug keystore. To sign with your own key: `KS=my.jks KS_PASS=... KS_ALIAS=... ./build.sh`. Keep the same key and raise `VC` for each release so updates install over the old version.

The web app lives in `assets/index.html`. You can open it in desktop Chrome to work on the UI; the Android bridge (`window.Native`) is optional and the app falls back to browser APIs.

## Layout

- `assets/index.html` the whole UI and logic
- `assets/lib/` pdf.js for PDF text extraction
- `mcp/` the MCP server (see [mcp/README.md](mcp/README.md))
- `src/com/zenny/maus/` `MainActivity` (WebView bridge: streaming HTTP, file chooser, speech, gallery and downloads), `Proactive`, `AlarmReceiver`, `BootReceiver`
- `res/` icons and styles, `AndroidManifest.xml`

## MCP server

`mcp/` is a standalone MCP server for this app. It gives Claude, ChatGPT, Cursor or any MCP client three things: every chat provider the app supports (27 providers, your own keys, so a Claude client can call GPT models and the reverse); connectors for Gmail, Google Drive, Notion, GitHub and Slack; a per-bot browser (its own profile and cookies), a per-bot scratch computer, and an optional per-bot containerised Linux desktop on Docker or Podman with its own screen over VNC. Plain Node.js, stdio or HTTP; Playwright is the only optional install, for the browser tools.

```sh
cp mcp/config.example.json mcp/config.json   # add your keys
node mcp/auth.js check                       # what is ready
node mcp/server.js                           # stdio, for Claude Desktop
node mcp/server.js --http --port 8765        # HTTP, for Claude connectors and ChatGPT
node mcp/test/smoke.mjs                      # 24 checks against local mocks
```

Setup for each client, the OAuth steps you have to do yourself and the tool list: [mcp/README.md](mcp/README.md).

## Limits

- Not tested on every phone. Speech recognition needs the Google app or another recognizer.
- Free-tier model limits apply. Large files can be rejected by Groq's free plan.
- Free web search scrapes public search pages and can break. A Tavily key is the stable option.
- Gemini image models have no free tier. Pollinations is free but limited to about one image per 45 seconds.
- No voice cloning, code execution or server-side features.

## License

MIT. See [LICENSE](LICENSE) and [THIRD_PARTY.md](THIRD_PARTY.md).

## Limits

- Android keeps other apps' data private, so the app cannot read other apps' chats or files. It can open apps and exchange what you share to it.
- YouTube uses a read-only API key. Managing a channel (uploads, comment replies) needs Google OAuth and is not included.
- Private Google Calendar access through the API needs OAuth and is not included; the on-phone calendar plugin covers your own events.

## v6.0

- New chrome Maus logo (app icon and avatar).
- Animated agent avatars: each agent gets its own colour and blob shape with white eyes that blink and follow your finger. They float, squish while the bot is thinking and pop when tapped. Settings has an "Animated avatars" toggle.
- The 3D look is CSS/SVG shading, not a real 3D engine.
- Signing key changed in v6. Uninstall v5 first, then install v6.

## v6.1

- Account and sync (Settings > Account and sync): email + password sign in (Firebase Auth, free tier) with backup of chats and agents to Firestore (free Spark tier). Restores on a fresh install or new phone after you sign in.
- API keys and connector keys are never uploaded. Paste them again after a reinstall.
- Cloud copy skips images over a few KB and chats over about 900 KB. Last write wins per chat. Deleting a chat on one phone removes it from the cloud copy.
- The Firebase web config in the source is public by design. Access is limited by Firestore rules so each user can only read and write their own data.

## v6.2

- Gemini models updated: gemini-3.8-flash, gemini-3.5-flash-lite, gemini-4-hydrogen (all free-tier). Saved bots on old gemini-1.x/2.x names are moved over automatically.

## v7.3

MCP connector inside the app: Settings > MCP server takes a server URL and a bearer token, shows connected or the exact error, lists the server's tools and what is ready on it (which model providers have keys, which connectors are set up). In a chat the bot calls those tools like its own plugins. Writes stay behind a toggle. The token is stored with an AES key in the Android Keystore; only ciphertext reaches SharedPreferences.

Google is connected from the phone too: tap Google in the MCP page, approve in the browser, and the refresh token comes back into the Keystore. No computer and no command line anywhere in that path.

Tested outside a phone: `node test/mcp-client.mjs` runs the app's own MCP client against a live server and checks the handshake, the tool list, a tool call round trip, the write filter and the status parsing.

## Desktop (Windows, Mac, Linux)

The `desktop/` folder wraps the same web app in Electron, so chats, keys, Groq/Gemini, login and sync work the same. Android-only features (open other apps, calendar, scheduled check-ins, share to apps) are not available on desktop. Builds come from the "Desktop builds" GitHub Action and are attached to releases tagged `desktop-v*`.

The installers are not code-signed (no paid certificates). Windows: SmartScreen says unknown publisher, click More info then Run anyway. Mac: right-click the app, choose Open the first time; if macOS says it is damaged, run `xattr -cr "/Applications/Maus Bot.app"`. Linux: make the AppImage executable (`chmod +x`) and run it, or install the .deb.

Run from source: `cd desktop && npm install && npm start`.


## v7.0
- 27 chat providers (free and paid), each with your own key; live model list picker per agent; effort selector (Low/Medium/High) for models that support it.
- Key slots for image, video, speech, music, search, OCR, translation and vector database services.
- Skills: upload a Claude-style skill zip or SKILL.md; agents read them on demand.
- Video studio: project zip output, on-device typography/shape render (WebM), video generation through fal.ai, Replicate or Google Veo with your own key. Server render is not built yet.

## v7.1
- Model chip above the chat input: tap to open a model picker (search, provider chips, live models from every provider with a key, refresh, effort).
- Fix: Groq model list.

## v7.2
- Teams: several agents (any providers) work on one task. A lead splits it, members run one after another, the lead merges the answer. Cost notice before each run.
- Friend mode: check-ins about your open tasks every 1-6 hours, quiet hours, daily cap, quiet after you chat. Tasks page plus track_task/complete_task tools.
- Check-ins now work with any chat provider, not just Groq and Gemini.

## Signing key (read this before building a release)
Release APKs are signed with a keystore that is **not** in this repo. The current key (v7.3 onward) is backed up in the owner's Instinct vault as two entries, so nothing secret sits in a username field:

- `Maus Bot keystore v7.3 password` - the `password` field holds the keystore password.
- `Maus Bot keystore v7.3 key material` - the `password` field holds base64 of the `.jks` file.

Restore and build:

```
# write the key-material field to jks.b64, then:
base64 -d jks.b64 > maus.jks
KS=maus.jks KS_PASS='<password field of the password entry>' KS_ALIAS=maus VC=<next version code> VN=<version> ./build.sh
```

The v7.2-and-earlier key was lost (the `.jks` file was gone; only its password survived in the vault), which is why v7.3 was rebuilt under a new key and could not install over v7.2. Every new signing key is stored this way before its first release.
