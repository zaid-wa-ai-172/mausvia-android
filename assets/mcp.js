"use strict";
/* Maus Bot v7.3: MCP connector. Loaded after v7.js.
   Lets a bot use the tools of an MCP server (models, Gmail, Drive, Notion,
   GitHub, Slack) straight from a chat. The bearer token lives in the Android
   Keystore through Native.secretGet/secretSet, never in plain preferences. */
(function () {
  const WRITE_TOOLS = ["gmail_send", "slack_post_message", "github_create_issue", "notion_create_page", "notion_append", "bot_shell", "bot_write_file", "desktop_exec", "desktop_start", "desktop_stop"];
  S.mcp = Object.assign({ url: "", enabled: true, writes: false, connected: false, tools: [], info: "", error: "", checked: 0, server: null }, S.mcp || {});
  if (!Array.isArray(S.mcp.tools)) S.mcp.tools = [];
  const M = S.mcp;

  /* ---------- token ---------- */
  let memToken = "";
  function tokenGet() {
    try { if (window.Native && Native.secretGet) { const t = Native.secretGet("mcp_token") || ""; if (t) return t; } } catch (e) {}
    try { return localStorage.getItem("maus.mcp.token") || memToken || ""; } catch (e) { return memToken || ""; }
  }
  function tokenWhere() {
    try { if (window.Native && Native.secretGet) return "Android Keystore"; } catch (e) {}
    return "browser storage (dev only)";
  }
  function tokenSet(v) {
    v = String(v || "").trim();
    memToken = v;
    let inKeystore = false;
    try { if (window.Native && Native.secretSet) { Native.secretSet("mcp_token", v); inKeystore = true; } } catch (e) {}
    try {
      if (inKeystore) localStorage.removeItem("maus.mcp.token");
      else localStorage.setItem("maus.mcp.token", v);
    } catch (e) {}
    return inKeystore;
  }
  function tokenPresent() { return !!tokenGet(); }

  /* ---------- Google, connected from the phone ---------- */
  function googleToken() {
    try { if (window.Native && Native.secretGet) return Native.secretGet("google_refresh") || ""; } catch (e) {}
    try { return localStorage.getItem("maus.mcp.google") || ""; } catch (e) { return ""; }
  }
  function googleTokenSet(v) {
    v = String(v || "").trim();
    let keystore = false;
    try { if (window.Native && Native.secretSet) { Native.secretSet("google_refresh", v); keystore = true; } } catch (e) {}
    try { if (keystore) localStorage.removeItem("maus.mcp.google"); else localStorage.setItem("maus.mcp.google", v); } catch (e) {}
  }
  function baseUrl() { return normUrl(M.url).replace(/\/mcp$/i, ""); }

  /* ---------- transport ---------- */
  function normUrl(u) {
    let s = String(u || "").trim();
    if (!s) return "";
    if (!/^https?:\/\//i.test(s)) s = "https://" + s;
    s = s.replace(/\/+$/, "");
    if (!/\/mcp$/i.test(s)) s += "/mcp";
    return s;
  }
  function httpJson(url, method, headers, body, timeoutMs) {
    const ms = timeoutMs || 45000;
    return new Promise((resolve, reject) => {
      let done = false;
      const finish = (fn, v) => { if (done) return; done = true; fn(v); };
      if (window.Native && Native.request) {
        const id = uid();
        const timer = setTimeout(() => { delete handlers[id]; finish(reject, new Error("The server did not answer in " + Math.round(ms / 1000) + "s")); }, ms);
        handlers[id] = (k, d) => {
          if (k !== "resp") { clearTimeout(timer); delete handlers[id]; finish(reject, new Error(d || "network error")); return; }
          clearTimeout(timer); delete handlers[id];
          let out; try { out = JSON.parse(d); } catch (e) { finish(reject, new Error("The server sent something that is not JSON")); return; }
          const text = String(out.body || "");
          if (out.status === 401) { finish(reject, new Error("401 Unauthorized: the token does not match this server")); return; }
          if (out.status >= 400) { finish(reject, new Error("HTTP " + out.status + (text ? ": " + text.slice(0, 200) : ""))); return; }
          if (!text.trim()) { finish(resolve, null); return; }
          try { finish(resolve, JSON.parse(text)); } catch (e) { finish(reject, new Error("The server sent something that is not JSON")); }
        };
        try { Native.request(id, url, method, JSON.stringify(headers || {}), body || ""); } catch (e) { clearTimeout(timer); delete handlers[id]; finish(reject, e); }
        return;
      }
      const ctrl = window.AbortController ? new AbortController() : null;
      const timer = setTimeout(() => { if (ctrl) ctrl.abort(); finish(reject, new Error("The server did not answer in " + Math.round(ms / 1000) + "s")); }, ms);
      fetch(url, { method, headers: headers || {}, body: body || undefined, signal: ctrl ? ctrl.signal : undefined })
        .then(async (r) => {
          clearTimeout(timer);
          const text = await r.text();
          if (r.status === 401) { finish(reject, new Error("401 Unauthorized: the token does not match this server")); return; }
          if (!r.ok) { finish(reject, new Error("HTTP " + r.status + (text ? ": " + text.slice(0, 200) : ""))); return; }
          if (!text.trim()) { finish(resolve, null); return; }
          try { finish(resolve, JSON.parse(text)); } catch (e) { finish(reject, new Error("The server sent something that is not JSON")); }
        })
        .catch((e) => { clearTimeout(timer); finish(reject, new Error(e && e.message ? e.message : "network error")); });
    });
  }
  let nextId = 0;
  async function rpc(method, params, ms) {
    const url = normUrl(M.url);
    if (!url) throw new Error("Add the MCP server URL first");
    const headers = { "content-type": "application/json", accept: "application/json" };
    const t = tokenGet();
    if (t) headers.authorization = "Bearer " + t;
    const g = googleToken();
    if (g) headers["x-mausvia-google"] = g;
    const body = JSON.stringify({ jsonrpc: "2.0", id: ++nextId, method, params: params || {} });
    const res = await httpJson(url, "POST", headers, body, ms);
    const msg = Array.isArray(res) ? res[0] : res;
    if (!msg) return null;
    if (msg.error) throw new Error(msg.error.message || "MCP error " + msg.error.code);
    return msg.result;
  }
  async function notify(method) {
    const url = normUrl(M.url);
    const headers = { "content-type": "application/json" };
    const t = tokenGet();
    if (t) headers.authorization = "Bearer " + t;
    try { await httpJson(url, "POST", headers, JSON.stringify({ jsonrpc: "2.0", method }), 15000); } catch (e) {}
  }

  /* ---------- connect ---------- */
  async function connect(silent) {
    M.error = "";
    if (!M.url) { M.error = "Add the server URL first"; if (!silent) toast("Add the server URL first", true); return false; }
    if (!tokenPresent()) { M.error = "Add the bearer token first"; if (!silent) toast("Add the bearer token first", true); return false; }
    try {
      const init = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "Mausvia Android", version: (typeof VERSION !== "undefined" ? VERSION : "7.3") } });
      await notify("notifications/initialized");
      const list = await rpc("tools/list", {});
      const tools = (list && list.tools) || [];
      M.server = (init && init.serverInfo) || null;
      M.tools = tools.map((t) => ({ name: t.name, description: t.description || "", schema: t.inputSchema || { type: "object", properties: {} } }));
      M.connected = true;
      M.checked = Date.now();
      M.error = "";
      save(true);
      await refreshStatus(true);
      if (!silent) { toast("Connected: " + M.tools.length + " tools"); buzz(12); }
      return true;
    } catch (e) {
      M.connected = false;
      M.tools = [];
      M.error = e && e.message ? e.message : String(e);
      M.checked = Date.now();
      save(true);
      if (!silent) toast(M.error, true);
      return false;
    }
  }
  function disconnect() {
    M.connected = false; M.tools = []; M.info = ""; M.server = null; M.error = ""; M.checked = Date.now();
    save(true);
  }

  /* ---------- what the server has ---------- */
  async function refreshStatus(silent) {
    try {
      const [status, providers] = await Promise.all([
        rpc("tools/call", { name: "connector_status", arguments: {} }, 30000).catch(() => null),
        rpc("tools/call", { name: "list_providers", arguments: {} }, 30000).catch(() => null)
      ]);
      const textOf = (r) => ((r && r.content) || []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
      M.info = JSON.stringify({ connectors: textOf(status), providers: textOf(providers), at: Date.now() });
      save(true);
      return true;
    } catch (e) {
      if (!silent) toast("Could not read the server status", true);
      return false;
    }
  }
  function parsedInfo() {
    let info = null;
    try { info = M.info ? JSON.parse(M.info) : null; } catch (e) { info = null; }
    const out = { connectors: [], providers: { total: 0, withKeys: [], defaultLine: "" }, writes: "", raw: "" };
    if (!info) return out;
    (info.connectors || "").split("\n").forEach((line) => {
      const t = line.trim();
      if (!t) return;
      if (/^writes\s*\|/i.test(t)) { out.writes = t.split("|").slice(1).join("|").trim(); return; }
      if (/^config file\s*\|/i.test(t)) return;
      const parts = t.split("|");
      if (parts.length < 2) return;
      const name = parts[0].trim();
      const state = parts.slice(1).join("|").trim();
      out.connectors.push({ name: name, ready: /^ready/i.test(state), detail: state });
    });
    const lines = (info.providers || "").split("\n").map((l) => l.trim()).filter(Boolean);
    lines.forEach((line) => {
      if (/^default:/i.test(line)) { out.providers.defaultLine = line.replace(/^default:\s*/i, ""); return; }
      if (/^id \|/i.test(line)) return;
      const parts = line.split("|").map((p) => p.trim());
      if (parts.length < 4) return;
      out.providers.total += 1;
      if (/key set/i.test(parts[3])) out.providers.withKeys.push(parts[0]);
    });
    out.raw = info;
    return out;
  }

  /* ---------- tools for the chat loop ---------- */
  function mcpToolDefs() {
    if (!M.enabled || !M.connected || !M.tools.length) return [];
    return M.tools
      .filter((t) => M.writes || WRITE_TOOLS.indexOf(t.name) === -1)
      .map((t) => {
        const props = (t.schema && t.schema.properties) || {};
        const req = (t.schema && t.schema.required) || [];
        return {
          name: "mcp_" + t.name,
          description: (t.description || t.name) + " (from the MCP server)",
          params: props,
          req: req,
          plugin: "MCP",
          run: async (args) => {
            const res = await rpc("tools/call", { name: t.name, arguments: args || {} }, 60000);
            const text = ((res && res.content) || []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
            if (res && res.isError) throw new Error(text || "the tool failed");
            return text || "(no output)";
          }
        };
      });
  }
  window.mcpToolDefs = mcpToolDefs;
  window.mcpParsedInfo = parsedInfo;
  window.mcpSubtitle = function () {
    if (!M.url) return "Add a server URL";
    if (M.connected) return "Connected \u00b7 " + M.tools.length + " tools" + (M.writes ? " \u00b7 writes on" : "");
    if (M.error) return "Not connected";
    return "Set up";
  };
  window.mcpConnect = connect;
  if (typeof window.activeTools === "function") {
    const base = window.activeTools;
    window.activeTools = function (b) {
      const out = base(b) || [];
      try { return out.concat(mcpToolDefs()); } catch (e) { return out; }
    };
  }

  /* ---------- settings page ---------- */
  function openMcp() {
    page("MCP server", (pb, el) => {
      const info = parsedInfo();
      pb.insertAdjacentHTML("beforeend",
        '<div class="fld"><label>Server URL</label><input id="mcp_url" placeholder="https://mausvia-mcp.onrender.com/mcp" autocapitalize="off" spellcheck="false" value="' + esc(M.url) + '"><div class="h">The MCP endpoint, ending in /mcp.</div></div>' +
        '<div class="fld"><label>Bearer token</label><input id="mcp_tok" type="password" placeholder="' + (tokenPresent() ? "saved: tap to replace" : "paste the token") + '" autocomplete="off" autocapitalize="off" spellcheck="false"><div class="h">Kept in ' + tokenWhere() + ', not in plain settings.</div></div>');
      const btns = document.createElement("div");
      btns.className = "btns";
      btns.innerHTML = '<button class="btn pri" id="mcp_go">' + (M.connected ? "Reconnect" : "Connect") + "</button>" + (M.connected ? '<button class="btn" id="mcp_off">Disconnect</button>' : "");
      pb.appendChild(btns);
      const state = document.createElement("div");
      state.className = "nt";
      state.id = "mcp_state";
      state.innerHTML = M.connected
        ? "Connected to " + esc((M.server && M.server.name) || "the server") + " " + esc((M.server && M.server.version) || "") + " \u00b7 " + M.tools.length + " tools \u00b7 checked " + new Date(M.checked).toLocaleTimeString()
        : (M.error ? "Not connected: " + esc(M.error) : "Not connected yet");
      pb.appendChild(state);

      const hasGoogle = !!googleToken();
      const gRow = row({
        i: "key",
        t: "Google (Gmail + Drive)",
        s: hasGoogle ? "Connected on this phone \u00b7 the token stays here" : "Not connected \u00b7 tap to approve in your browser",
        r: hasGoogle ? '<span class="badge">ready</span>' : '<span class="badge">todo</span>',
        on: async () => {
          if (hasGoogle) {
            if (!confirm("Disconnect Google from this phone?")) return;
            googleTokenSet("");
            el.refresh();
            toast("Google disconnected");
            return;
          }
          if (!M.url || !tokenPresent()) { toast("Connect the server first", true); return; }
          const oauthState = Math.random().toString(36).slice(2) + Date.now().toString(36);
          const base = baseUrl();
          state.textContent = "Approve Google in the browser, then come back\u2026";
          window.location.href = base + "/oauth/google/start?state=" + oauthState;
          let tries = 0;
          const poll = async () => {
            tries += 1;
            try {
              const r = await httpJson(base + "/oauth/google/result?state=" + oauthState, "GET", {}, "", 20000);
              if (r && r.refresh_token) {
                googleTokenSet(r.refresh_token);
                toast("Google connected");
                buzz(12);
                el.refresh();
                return;
              }
            } catch (e) {}
            if (tries < 60) setTimeout(poll, 2500);
          };
          setTimeout(poll, 3000);
        }
      });
      pb.appendChild(grp("Google", [gRow]));

      pb.appendChild(grp("", [
        togRow({ i: "puzzle", t: "Use MCP tools in chats", s: M.enabled ? "The bot can call the server's tools" : "Off: chats use only the app's own plugins" }, M, "enabled", () => { save(true); el.refresh(); }),
        togRow({ i: "key", t: "Allow write tools", s: M.writes ? "Send mail, post, create issues" : "Read-only: send and create stay hidden" }, M, "writes", () => { save(true); el.refresh(); })
      ]));

      if (M.connected) {
        const conn = info.connectors.map((c) => {
          const gmailish = /gmail|drive/i.test(c.name);
          const ready = c.ready || (gmailish && !!googleToken());
          return row({ t: c.name, s: gmailish && !c.ready && googleToken() ? "connected from this phone" : c.detail, r: ready ? '<span class="badge">ready</span>' : '<span class="badge">todo</span>' });
        });
        if (conn.length) pb.appendChild(grp("Connectors on the server", conn));
        const prov = row({
          t: "Model providers",
          s: info.providers.total + " known \u00b7 " + (info.providers.withKeys.length ? info.providers.withKeys.join(", ") : "no keys added yet"),
          r: info.providers.withKeys.length ? '<span class="badge">' + info.providers.withKeys.length + " ready</span>" : '<span class="badge">todo</span>'
        });
        pb.appendChild(grp("Models", [prov]));
        const tools = M.tools.map((t) => row({ t: "mcp_" + t.name, s: (t.description || "").slice(0, 90), r: (!M.writes && WRITE_TOOLS.indexOf(t.name) !== -1) ? '<span class="badge">write</span>' : "" }));
        pb.appendChild(grp("Tools (" + M.tools.length + ")", tools));
        pb.appendChild(note("These tools are listed to the model on every message while the toggle above is on. Write tools stay hidden until you allow them here and the server also allows writes."));
      } else {
        pb.appendChild(note("Paste the URL and token, then Connect. Nothing is sent anywhere else; the token goes straight to the server as an Authorization header."));
      }

      el.querySelector("#mcp_url").oninput = (e) => { M.url = e.target.value.trim(); save(); };
      el.querySelector("#mcp_tok").oninput = (e) => { tokenSet(e.target.value); };
      el.querySelector("#mcp_go").onclick = async () => {
        M.url = normUrl(el.querySelector("#mcp_url").value);
        el.querySelector("#mcp_url").value = M.url;
        const typed = el.querySelector("#mcp_tok").value.trim();
        if (typed) tokenSet(typed);
        save(true);
        el.querySelector("#mcp_go").disabled = true;
        state.textContent = "Connecting\u2026";
        const ok = await connect(false);
        el.querySelector("#mcp_go").disabled = false;
        el.refresh();
        if (ok) { const sp = stack[stack.length - 2]; sp && sp.refresh && sp.refresh(); }
      };
      const off = el.querySelector("#mcp_off");
      if (off) off.onclick = () => { disconnect(); el.refresh(); toast("Disconnected") };
    });
  }
  window.openMcp = openMcp;

  /* ---------- boot ---------- */
  setTimeout(() => { if (M.url && tokenPresent() && !M.connected) connect(true); }, 2500);
})();
