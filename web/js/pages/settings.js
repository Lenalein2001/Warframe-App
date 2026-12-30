// Settings for data sources and app behavior. Goal selections have an explicit Apply action.

import { $, act, ago, api, esc, fmt, pickJson, toast } from "../lib.js";
import { gimg, ICON, mrBadge } from "../game.js";

import { sectionNav } from "../account-report.js";
import { hasFissureFilter } from "../relic-locations.js";
import { wireRewardSamples } from "../reward-samples.js";

const groups = [["accounts", "Accounts and inventory"], ["appearance", "Appearance"], ["overlays", "Overlays and hotkeys"], ["notifications", "Notifications"], ["advanced", "Files and advanced"], ["changelog", "Changelog"]];
const farmingAnchors = [
  ["top-left", "Top left"], ["top-center", "Top center"], ["top-right", "Top right"],
  ["bottom-left", "Bottom left"], ["bottom-center", "Bottom center"], ["bottom-right", "Bottom right"]
];
let s = {}, version = 0, pendingClear = null;
let readingMemory = false;
let refreshChangelog, shownUpdate;

function replaceChanged(container, html) {
  if (container.dataset.lastMarkup === html) return false;
  container.innerHTML = html;
  container.dataset.lastMarkup = html;
  return true;
}

const dot = (cls) => `<span class="dot ${cls}"></span>`;
const SOURCE = { saved: "linked earlier", "EE.log": "read from EE.log", "entered by you": "entered by you", Settings: "set in Settings", "DE profile": "from its profile" };
const desc = (d, key) => (d ? `<div class="d"${key ? ` id="help-${key}"` : ""}>${d}</div>` : "");
const inputLabel = (k, label, d) => `aria-label="${esc(label)}"${d ? ` aria-describedby="help-${k}"` : ""}`;
const setting = (label, d, control, key) => `<div class="setting"><div><div class="l">${label}</div>${desc(d, key)}</div><div>${control}</div></div>`;

const toggle = (k, label, d) => setting(label, d,
  `<span class="switch"><input type="checkbox" data-k="${k}" ${s[k] ? "checked" : ""} ${inputLabel(k, label, d)}><span></span></span>`, k);
const number = (k, label, d, { min = 0, max = "", step = 1 } = {}) => setting(label, d,
  `<input type="number" data-k="${k}" value="${esc(s[k])}" min="${min}" max="${max}" step="${step}" ${inputLabel(k, label, d)}>`, k);
const text = (k, label, d, placeholder = "") => setting(label, d,
  `<input type="text" data-k="${k}" value="${esc(s[k])}" placeholder="${esc(placeholder)}" spellcheck="false" ${inputLabel(k, label, d)}>`, k);
const select = (k, label, d, options) => setting(label, d,
  `<select data-k="${k}" ${inputLabel(k, label, d)}>${options.map(([v, l]) => `<option value="${esc(v)}" ${s[k] === v ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>`, k);

const section = (group, title, body) => `<div class="card" data-settings-group="${group}"><div class="card-head"><h2>${title}</h2></div>${body}</div>`;

function appearanceChoices(key, legend, choices) {
  return `<fieldset class="appearance-options"><legend>${legend}</legend><div class="appearance-grid">
    ${choices.map(([value, name, detail]) => `<label class="appearance-choice"><input type="radio" name="${key}" data-appearance="${key}" value="${value}" ${value === s[key] ? "checked" : ""}>
      <span class="appearance-tile"><span class="mini-window" data-sample="${value}" aria-hidden="true"><i></i><b></b><em></em></span>
      <span class="choice-name">${name}</span><small>${detail}</small></span></label>`).join("")}</div></fieldset>`;
}

function wireAppearance(view) {
  for (const input of view.querySelectorAll("[data-appearance]")) {
    input.onchange = async () => {
      if (!input.checked) return;
      const group = input.closest("fieldset"), key = input.dataset.appearance, previous = s[key];
      group.disabled = true;
      try {
        if (await act("settings", { [key]: input.value })) {
          if (group.isConnected) s[key] = input.value;
          window.dispatchEvent(new CustomEvent("wfp:appearance"));
        } else {
          for (const radio of group.querySelectorAll("input")) radio.checked = radio.value === previous;
        }
      } finally { group.disabled = false; }
    };
  }
}

// ------------------------------------------------------------------ live status blocks

function sources(S) {
  const src = S.sources;
  const acc = S.account;
  const tools = src.tools || {};
  const row = (cls, title, detail, actions = "") => `<div class="list-row">${dot(cls)}<div class="main"><div class="t">${title}</div><div class="s" style="white-space:normal">${detail}</div></div>${actions}</div>`;
  return `<div class="list">
    ${row(src.eeLog.path ? "on" : "warn", "Game log", src.eeLog.path ? `<code>${esc(src.eeLog.path)}</code>${src.eeLog.active ? " · game running" : ""}` : src.eeLog.searching ? "Searching…" : 'Not found - set its path in <a href="#settings?section=advanced">Files and advanced</a>.')}
    ${row(src.profile.fetched ? "on" : src.profile.error ? "warn" : "", `Public profile${acc.name ? ` <span class="muted" style="font-weight:400">· ${esc(acc.name)}</span>` : ""}`,
      (src.profile.fetched ? `${fmt(src.profile.items)} items with mastery · ${ago(src.profile.fetched)}` : "Not loaded") + (src.profile.error ? `<br><span class="warn-text">${esc(src.profile.error)}</span>` : ""),
      `<button data-act="profile" ${acc.id ? "" : "disabled"}>Refresh</button><button data-act="profileFile">Import file</button>`)}
    ${row(src.inventory.pending ? "warn" : src.inventory.source ? "on" : "", "Inventory",
      (src.inventory.pending ? `${fmt(src.inventory.pending)} pending ${src.inventory.pending === 1 ? "change" : "changes"}. ` : "") +
      (src.inventory.source ? `${src.inventory.pending ? "Last snapshot" : fmt(src.inventory.stacks) + " stacks"} / ${esc(src.inventory.source)} / ${ago(src.inventory.imported)}` : "Waiting for the first complete inventory sync."),
      `<button data-act="inventory">Import file</button>${src.inventory.source ? `<button data-act="forget" class="ghost">${pendingClear === sourceReview(S) ? "Confirm clear" : "Clear snapshot"}</button>` : ""}`)}
    ${row(tools.tesseract && tools.screenshot ? "on" : "warn", "Screen reader",
      `${tools.tesseract ? "tesseract" : `<span class="warn-text">OCR not installed</span>`} · ${tools.screenshot ? esc(tools.screenshot) : `<span class="warn-text">no screenshot tool</span>`}`)}
    ${row(src.market.error ? "warn" : "on", "warframe.market", src.market.error ? esc(src.market.error) : `Live${src.market.queued ? ` · ${src.market.queued} prices queued` : ""}`)}
  </div>${pendingClear === sourceReview(S) ? `<p role="status" class="callout">Clear the current inventory and settle pending records for ${esc(acc.name || "this account")}? Snapshot history is kept. <button type="button" data-act="cancelClear">Cancel</button></p>` : ""}`;
}

// ------------------------------------------------------------------ accounts

function accounts(S) {
  const list = S.accounts || [];
  const linkForm = key => `<div class="account-link">
      <label>Account ID<input type="text" class="acc-id" data-for="${esc(key || "")}" spellcheck="false" aria-describedby="account-format"></label>
      <button data-link="${esc(key || "")}">Link</button></div>`;
  const format = '<p class="account-format" id="account-format">Account IDs have 24 characters using 0-9 and a-f.</p>';
  if (!list.length) {
    return `<div class="empty"><b>No account yet</b>Log in to Warframe or enter your account ID.</div>${linkForm(null)}${format}`;
  }
  const one = (a) => {
    const badge = gimg(a.masteryRank == null ? ICON.mastery : mrBadge(a.masteryRankMax ?? a.masteryRank), 36);
    const rank = a.masteryRank == null ? "MR unknown" : a.masteryRankMax != null && a.masteryRankMax !== a.masteryRank ? `MR ${a.masteryRank}-${a.masteryRankMax}` : `MR ${a.masteryRank}`;
    const ids = (a.evidence || []).map((e) => `<div class="row wrap" style="margin-top:6px" title="${esc(e.line)}"><code>${esc(e.id)}</code><button class="ghost" data-use="${esc(e.id)}" data-for="${esc(a.key)}">Link this ID</button></div>`).join("");
    return `<div class="acct-row ${a.active ? "on" : ""}">
      <div class="row acct-info">${badge}
        <div class="grow"><div class="t"><b>${esc(a.name)}</b> <span class="muted">${rank}</span>
            ${a.active ? `<span class="pill gold">shown</span>` : ""}${a.playing ? `<span class="pill lotus">in game</span>` : ""}</div>
          <div class="s">${a.id ? `<code>${esc(a.id)}</code> · ${esc(SOURCE[a.source] || a.source || "linked")}` : `<span class="warn-text">No account ID yet</span>`}
            · profile ${a.profile ? ago(a.profile) : "not loaded"} · inventory ${a.inventory ? ago(a.inventory) : "none"}</div>
          ${a.profileError ? `<div class="s warn-text">${esc(a.profileError)}</div>` : ""}</div>
        <div class="row wrap acct-actions">${a.active ? "" : `<button data-show="${esc(a.key)}">Show</button>`}
        <button class="ghost" data-forget="${esc(a.key)}" aria-label="Forget ${esc(a.name)}">Forget</button></div></div>
      ${a.id ? "" : linkForm(a.key)}
      ${ids ? `<div class="muted" style="font-size:13px;margin-top:8px">Account IDs seen in EE.log for ${esc(a.name)}</div>${ids}` : ""}
    </div>`;
  };
  return `${list.length > 1 ? '<p class="account-note">Each account has its own inventory, farming goals and pins.</p>' : ""}
    <div class="acct-list">${list.map(one).join("")}</div>${list.some(a => !a.id) ? format : ""}`;
}

function memscan(S) {
  const m = S.sources.memscan || {};
  const last = m.last ? `Last read ${ago(m.last.t)}: ${fmt(m.last.stacks)} stacks in ${m.last.seconds}s.` : "";
  const line = {
    off: [dot(""), "Off."],
    idle: [dot(""), m.canRead ? "Ready." : "Waiting for the logged-in account."],
    scanning: [dot("gold"), "Reading inventory..."],
    ok: [dot("on"), last],
    error: [dot("warn"), esc(m.detail || "Read failed.")],
  }[m.state] || [dot(""), ""];
  return `<div class="row wrap" style="padding:10px 0">
    ${line[0]}<span>${line[1]}</span>
    ${m.enabled ? `<button id="readMemory" ${!m.canRead || m.running || readingMemory ? "disabled" : ""}>Read inventory once</button>` : ""}
  </div>`;

}

// ------------------------------------------------------------------ page

export default {
  id: "settings",
  title: "Settings",
  icon: "settings",
  async render(view, params, app) {
    const render = ++version, route = location.hash;
    const owner = app.state.account?.key ?? null;
    const selected = groups.some(([v]) => v === params.get("section")) ? params.get("section") : "accounts";
    refreshChangelog = null;
    const header = `<div class="page settings-page"><div class="page-head"><h1>Settings</h1></div>
      ${sectionNav("settings", "section", groups, selected, "Settings sections")}`;
    if (selected === "changelog") {
      const [{ changelog }, notes] = await Promise.all([import("../changelog.js"), api("changelog")]);
      if (app.active === false || render !== version || location.hash !== route) return;
      view.innerHTML = header + changelog(notes) + "</div>";
      shownUpdate = notes.available?.version;
      refreshChangelog = app.refresh;
      return;
    }
    const overlays = selected === "overlays";
    const [result, overlay, farmingSettings] = await Promise.all([
      api("settings"),
      overlays ? import("../overlay-render.mjs") : null,
      overlays ? import("../farming-hud-settings.js") : null
    ]);
    const isCurrent = () => app.active !== false && render === version && location.hash === route && (app.state?.account?.key ?? null) === owner;
    if (!isCurrent()) return;
    s = result;
    pendingClear = null;
    const S = app.state;
    const tools = S.sources.tools || {};
    // Windows copies the screen itself and has one kind of overlay, so those choices are Linux's.
    const linux = S.os !== "windows";
    view.innerHTML = `${header}
    <div class="settings">
      ${section("appearance", "Companion appearance", appearanceChoices("ui_theme", "Colour theme", [
        ["orbiter", "Orbiter", "Charcoal and bronze"], ["lotus", "Lotus", "Deep plum and mauve"],
        ["abyssal", "Abyssal", "Ink blue and slate"], ["verdigris", "Verdigris", "Pine and weathered copper"],
        ["orokin", "Orokin", "Ivory and bronze"]]) +
        appearanceChoices("ui_layout", "Navigation layout", [
        ["sidebar", "Sidebar", "Sections down the left"], ["compact", "Compact sidebar", "Slim rail with labels"],
        ["deck", "Navigation deck", "Sections across the top"], ["dock", "Bottom dock", "Sections along the bottom"]]))}
      ${section("accounts", "Accounts", `<div id="accounts">${accounts(S)}</div>`)}

      ${section("accounts", "Sources", `<div id="sources">${sources(S)}</div>`)}

      ${section("accounts", "Memory scan", `
        <p class="muted">Refreshes inventory after login and mission syncs. You can also read once on demand or import inventory JSON above.</p>
        ${toggle("memory_scan_enabled", "Read inventory from game memory", "Off by default. Use at your own risk.")}
        <div id="memscan">${memscan(S)}</div>`)}

      ${section("notifications", "Notifications", `
        <p class="muted">Uses your desktop's native notifications and respects its notification settings.</p>
        ${S.desktop ? `<button id="testNotification" style="margin-bottom:12px">Send a test notification</button>` : `<p class="muted">Open the desktop app to receive notifications.</p>`}
        ${toggle("notify_fissures", "Fissure alerts", `${hasFissureFilter(s.fissure_filter) ? "Using your saved mission filter." : "Using individual watches (" + (s.fissure_watch?.length ?? 0) + ")."} <a href="#fissures">Manage tracking</a>`)}
        ${toggle("notify_baro", "Baro Ki'Teer arrives", "")}
        ${toggle("notify_foundry", "Foundry builds finish", "Needs an inventory.")}
        ${toggle("notify", "Every reward screen", "The overlay already shows the prices; this adds a desktop notification.")}`)}

      ${section("overlays", "Relic rewards", `
        ${overlay ? '<link rel="stylesheet" href="/css/overlay-preview.css">' : ""}
        <div id="ocrSetup">${ocrSetup(tools)}</div>
        <div class="reward-switches">
          ${toggle("ocr_enabled", "Scan automatically", "Read rewards when the selection screen opens.")}
          ${toggle("overlay_enabled", "Show reward cards", "Clicks pass through to the game.")}
          ${toggle("reward_owner_hints", "Show likely owners", "Your relic is on the left. Squad names come from the opening picks.")}
        </div>
        <div class="reward-options">
          ${select("reward_overlay_style", "Card style", "", [["detailed", "Detailed cards"], ["compact", "Compact strip"], ["collection", "Collection comparison"]])}
          ${select("overlay_position", "Position", "", [["below", "Below the cards"], ["above", "Above the cards"]])}
          ${number("overlay_seconds", "Max seconds", "", { min: 3, max: 120 })}
        </div>
        <fieldset class="reward-priority">
          <legend>Primary highlight</legend>
          <div>${[["price", "Top platinum"], ["ducats", "Most ducats"], ["needed", "Needed parts"], ["goals", "Pinned goals"]].map(([value, name]) =>
            `<label class="highlight-${value}"><input type="radio" name="reward_highlight" data-k="reward_highlight" value="${value}" ${(s.reward_highlight || "price") === value ? "checked" : ""}><span>${name}</span></label>`).join("")}</div>
        </fieldset>
        <div class="reward-demo">
          <div class="reward-demo-heading"><h3>Preview</h3>
            ${S.desktop ? '<button type="button" id="testOverlay">Show test overlay</button>' : ""}
          </div>
          <div id="rewardPreview" aria-label="Sample rewards">${overlay?.renderRewardPreview(s.reward_overlay_style, s.reward_owner_hints, s.overlay_position, s.reward_highlight) ?? ""}</div>
          <p class="muted">Tied rewards share the highlight. Needed parts appear after a complete inventory sync.</p>
        </div>
        ${linux ? "" : '<p class="overlay-note">Use borderless or windowed mode to see overlays in Warframe.</p>'}`)}

      ${section("overlays", "Farming overlay", `
        ${toggle("farming_overlay_enabled", "Show pinned goals after a mission", 'Shows up to four goals and the next expiring match for your <a href="#fissures">fissure filter</a>.')}
        ${overlay ? '<link rel="stylesheet" href="/css/farming-overlay.css">' : ""}
        <div class="farming-placement">
          ${select("farming_overlay_display", "Display", "", [["primary", "Primary display"], ["companion", "Display with the companion window"]])}
          ${select("farming_overlay_anchor", "Position", "", farmingAnchors)}
        </div>
        <div class="farming-editor">
          <figure class="farming-placement-preview">
            <div id="farmingPreview" data-anchor="${esc(s.farming_overlay_anchor || "top-right")}"></div>
            <figcaption class="muted">Overlay preview before inventory sync</figcaption>
          </figure>
          <div id="farmingGoals"></div>
        </div>`)}

      ${section("overlays", linux ? "Rivens and capture" : "KIM and Rivens", `
        ${S.desktop && !linux ? toggle("kim_overlay_enabled", "Show KIM reply hints automatically",
          "Uses local OCR while Warframe is in front. You choose the reply.") : ""}
        ${toggle("riven_overlay_enabled", "Show Riven grades", "Use the Riven hotkey to scan a card.")}
        ${overlay ? `<details class="riven-preview"><summary>Preview Riven grades</summary><div class="scan-hud" aria-label="Sample Riven grades">${overlay.renderRivenPreview()}</div></details>` : ""}
        ${number("riven_overlay_seconds", "Riven display time (seconds)", "", { min: 3, max: 300 })}
        ${linux ? select("overlay_backend", "Keep overlays above the game with", "Takes effect after a restart.", [["auto", "Automatic"], ["layer-shell", "Layer shell (Hyprland, Sway, KDE)"], ["x11", "X11 window (GNOME, X11 sessions)"]]) : ""}
        ${!linux ? "" : select("screenshot_tool", "Screenshot tool", "", [["auto", "Automatic" + (tools.screenshot ? ` (${tools.screenshot})` : "")], ["grim", "grim (Hyprland, Sway)"], ["spectacle", "Spectacle (KDE)"], ["gnome-screenshot", "GNOME Screenshot"], ["maim", "maim (X11)"], ["scrot", "scrot (X11)"], ["import", "ImageMagick import (X11)"]])}
      `)}

      ${section("overlays", "Hotkeys", `
        ${text("hotkey_rewards", "Read the reward screen", "")}
        ${text("hotkey_riven", "Grade the riven on screen", "")}
        <div class="row wrap" style="margin-top:12px"><button id="installKeys">${linux ? "Install hotkeys" : "Register hotkeys"}</button><span class="muted" id="keysNote" style="font-size:13px"></span></div>
        <pre class="lines" id="keysLines"></pre>`)}

      ${S.desktop && !linux ? section("overlays", "Local OCR samples", `
        <div id="rewardNameSamples">${setting("Item names for OCR training",
          'Saves only item labels from automatic scans. Stops when you switch accounts or end the session. Files stay in <code style="overflow-wrap:anywhere"></code>.<div role="status"></div>',
          '<button disabled>Start saving</button>')}</div>
        <div id="rewardSamples">${setting("Reward strip with player names",
          'Saves the reward strip locally, including player names. Stops at 20 images, on account switch or when you quit. Files stay in <code style="overflow-wrap:anywhere"></code>.<div role="status"></div>',
          '<button disabled>Start saving</button>')}</div>`) : ""}

      ${section("advanced", "Account and files", `
        ${select("platform", "Platform", "", [["pc", "PC"], ["ps4", "PlayStation"], ["xb1", "Xbox"], ["swi", "Switch"]])}
        ${toggle("profile_auto_refresh", "Refresh the public profile while playing", "Longer intervals help avoid rate limits.")}
        ${number("profile_refresh_minutes", "Minutes between refreshes", "At least 10.", { min: 10, max: 1440 })}
        ${text("ee_log_path", "EE.log path", linux ? "Leave blank to search Steam, Flatpak, Snap and ~/Games." : "Leave blank to use %LOCALAPPDATA%\\Warframe\\EE.log.", S.sources.eeLog.path || "")}
        ${text("inventory_json_path", "Inventory JSON path", "Reloads the file when it changes.")}
        ${number("price_cache_minutes", "Price cache (minutes)", "Reward prices refresh after 15 minutes.", { min: 5, max: 1440 })}
        ${number("port", "Engine port", "Takes effect after a restart.", { min: 1024, max: 65535 })}`)}

      <div class="row wrap" data-settings-group="advanced"><button id="reload">Re-download game data</button><span class="faint" style="font-size:13px">Warframe Companion ${esc(S.version || "")}</span>
        <span class="muted" data-update-status>${esc(S.updateStatus || "")}</span></div>
    </div></div>`;

    for (const group of view.querySelectorAll("[data-settings-group]")) group.hidden = group.dataset.settingsGroup !== selected;
    const samples = overlays && view.querySelector("#rewardSamples");
    if (samples) void wireRewardSamples(samples, owner, isCurrent, api, (fn, ms) => app.every(fn, ms));
    const names = overlays && view.querySelector("#rewardNameSamples");
    if (names) void wireRewardSamples(names, owner, isCurrent, api, (fn, ms) => app.every(fn, ms), "rewards/name-samples");
    // Each control saves itself; a refused value is put back.
    for (const el of view.querySelectorAll("[data-k]")) {
      el.addEventListener("change", async () => {
        const k = el.dataset.k;
        let v = el.type === "checkbox" ? el.checked : el.type === "number" ? Number(el.value) : el.value.trim();
        if (el.type === "number" && (el.value === "" || !Number.isFinite(v))) { el.value = s[k]; return; }
        if (!el.checkValidity()) { el.reportValidity(); return; }
        const group = el.type === "radio" ? el.closest("fieldset") : el;
        const hadFocus = document.activeElement === el;
        group.disabled = true;
        const ok = await act("settings", { [k]: v });
        group.disabled = false;
        if (!isCurrent()) return;
        if (hadFocus && document.activeElement === document.body) el.focus({ preventScroll: true });
        if (!ok) {
          if (el.type === "radio") {
            for (const radio of group.querySelectorAll("input")) radio.checked = radio.value === (s[k] || "price");
          } else if (el.type === "checkbox") el.checked = !!s[k];
          else el.value = s[k];
          return;
        }
        s[k] = v;
        if (k === "farming_overlay_anchor") view.querySelector("#farmingPreview").dataset.anchor = v;
        if (["reward_overlay_style", "reward_owner_hints", "overlay_position", "reward_highlight"].includes(k) && overlay)
          $("#rewardPreview").innerHTML = overlay.renderRewardPreview(s.reward_overlay_style, s.reward_owner_hints, s.overlay_position, s.reward_highlight);
        toast("Saved");
        if (k === "memory_scan_enabled") {
          const S2 = await api("state").catch(() => null);
          if (S2 && render === version && route === location.hash) updateMemoryScan(S2);
        }
        if (k.startsWith("hotkey_")) showKeys();
      });
    }

    const showKeys = async () => {
      const h = await api("hotkeys").catch(() => null);
      if (!h || render !== version || route !== location.hash || !$("#keysLines")) return;
      $("#keysNote").textContent = h.note || "";
      $("#keysLines").textContent = (h.lines || []).join("\n");
    };
    if (overlays) showKeys();
    $("#installKeys").onclick = async () => {
      const r = await act("hotkeys/register");
      if (r) { toast(!r.file ? "Hotkeys registered" : r.sourced ? `Installed: ${r.file} is sourced and reloaded` : `Updated ${r.file} and reloaded`); showKeys(); }
    };
    $("#reload").onclick = async (e) => {
      e.target.disabled = true;
      await act("data/reload", {}, "Game data downloaded again");
      e.target.disabled = false;
    };
    wireAppearance(view);
    wireOcr();
    updateMemoryScan(S);
    const test = $("#testOverlay");
    if (test) test.onclick = () => act("overlay/test");
    const notification = $("#testNotification");
    if (notification) notification.onclick = async () => {
      notification.disabled = true;
      try { await act("notifications/test", {}, "Sent to your desktop notification service"); }
      finally { notification.disabled = false; }
    };
    const legal = document.createElement("p");
    legal.className = "muted";
    legal.innerHTML = '<a href="/licenses.html">Licenses</a>';
    view.append(legal);
    wireSources($("#sources"), S);
    wireAccounts($("#accounts"), S.account?.key ?? null);
    if (farmingSettings) void farmingSettings.wireFarmingGoals(view.querySelector("#farmingGoals"), view.querySelector("#farmingPreview"), S.account, isCurrent);
  },

  onState(S) {
    if (refreshChangelog && (S.availableVersion ?? undefined) !== shownUpdate) refreshChangelog();
    const updateStatus = $("[data-update-status]");
    if (updateStatus) updateStatus.textContent = S.updateStatus || "";
    if (!$("#memscan")) return;
    for (const radio of document.querySelectorAll("[data-appearance]:enabled")) {
      const key = radio.dataset.appearance;
      const saved = key === "ui_theme" ? S.appearance?.theme : S.appearance?.layout;
      if (saved) { radio.checked = radio.value === saved; s[key] = saved; }
    }
    if (document.querySelector('[data-settings-group="overlays"]:not([hidden])') &&
        replaceChanged($("#ocrSetup"), ocrSetup(S.sources.tools || {}))) wireOcr();
    if (!document.querySelector('[data-settings-group="accounts"]:not([hidden])')) return;
    updateMemoryScan(S);
    const sourceBox = $("#sources");
    const stamp = sourceReview(S);
    if (pendingClear !== stamp) pendingClear = null;
    const markup = sources(S);
    if (sourceBox.dataset.markup !== markup || sourceBox.dataset.review !== stamp) {
      sourceBox.dataset.markup = markup;
      sourceBox.dataset.review = stamp;
      sourceBox.innerHTML = markup;
      wireSources(sourceBox, S);
    }
    // Preserve focus and drafts unless the account being displayed changes.
    if ($("#accounts").dataset.owner !== (S.account?.key ?? "") || !$("#accounts").contains(document.activeElement)) {
      if (replaceChanged($("#accounts"), accounts(S)) || $("#accounts").dataset.owner !== (S.account?.key ?? "")) wireAccounts($("#accounts"), S.account?.key ?? null);
    }
  },
};

function wireAccounts(root, owner) {
  root.dataset.owner = owner ?? "";
  for (const b of root.querySelectorAll("[data-link]")) {
    b.onclick = async () => {
      const input = b.parentElement.querySelector(".acc-id");
      const key = b.dataset.link || undefined;
      if (await act("account/set", { id: input.value, key, accountKey: owner }, "Account linked")) window.dispatchEvent(new CustomEvent("wfp:account"));
    };
  }
  for (const b of root.querySelectorAll("[data-use]")) {
    b.onclick = async () => { if (await act("account/set", { id: b.dataset.use, key: b.dataset.for, accountKey: owner }, "Account linked")) window.dispatchEvent(new CustomEvent("wfp:account")); };
  }
  for (const b of root.querySelectorAll("[data-show]")) {
    b.onclick = async () => { if (await act("account/switch", { key: b.dataset.show })) window.dispatchEvent(new CustomEvent("wfp:account")); };
  }
  let armed, deadline, timer;
  const reset = () => {
    clearTimeout(timer);
    if (armed) {
      armed.textContent = "Forget";
      armed.className = "ghost";
      armed.setAttribute("aria-label", armed.dataset.label);
      armed = null;
    }
  };
  for (const b of root.querySelectorAll("[data-forget]")) {
    b.onclick = async () => {
      const key = b.dataset.forget;
      if (armed !== b || Date.now() >= deadline) {
        reset();
        armed = b; deadline = Date.now() + 5000;
        b.dataset.label = b.getAttribute("aria-label");
        b.textContent = "Remove this profile?";
        b.setAttribute("aria-label", "Confirm: " + b.dataset.label);
        b.className = "danger";
        timer = setTimeout(reset, 5000);
        return;
      }
      reset(); b.disabled = true;
      if (await act("account/forget", { key, accountKey: owner }, "Account forgotten")) window.dispatchEvent(new CustomEvent("wfp:account"));
      else b.disabled = false;
    };
  }
}

function sourceReview(S) {
  return JSON.stringify([S.account?.key ?? null, S.sources.inventory.baseline, S.sources.inventory.pendingSig]);
}
export function wireSources(root, S) {
  const accountKey = S.account?.key ?? null;
  const on = (name, fn) => { const el = root.querySelector(`[data-act="${name}"]`); if (el) el.onclick = fn; };
  const refresh = () => { root.dataset.markup = root.innerHTML = sources(S); wireSources(root, S); };
  on("profile", () => act("profile/refresh", { accountKey }, "Profile refreshed"));
  for (const [button, route] of [["profileFile", "profile"], ["inventory", "inventory"]]) {
    on(button, async () => {
      const file = await pickJson();
      if (!file || !root.isConnected || !location.hash.startsWith("#settings")) return;
      const result = await act("sources/" + route, { accountKey, file });
      if (result) toast(route === "inventory" ? result.message : "Profile imported");
    });
  }
  on("cancelClear", () => { pendingClear = null; refresh(); });
  on("forget", async () => {
    if (pendingClear !== sourceReview(S)) { pendingClear = sourceReview(S); refresh(); return; }
    pendingClear = null;
    refresh();
    const { baseline, pendingSig } = S.sources.inventory;
    if (await act("inventory/clear", { accountKey, baseline, pendingSig }, "Current inventory cleared"))
      window.dispatchEvent(new CustomEvent("wfp:changed"));
  });
}

function ocrSetup(tools) {
  if (tools.tesseract) return '<p class="ocr-ready"><span class="dot on"></span>OCR ready</p>';
  const ocr = tools.ocr || {};
  if (!ocr.supported) return '<p class="muted">Screen scanning needs Tesseract with English language data from your Linux software manager.</p>';
  const busy = ocr.phase && ocr.phase !== "idle";
  const label = busy ? (ocr.phase === "downloading" ? `Downloading ${Math.min(100, Math.round(100 * ocr.received / ocr.bytes))}%` : "Installing...") : "Download and install OCR";
  return `<p class="muted">Screen scanning needs an optional ${(ocr.bytes / 1000000).toFixed(1)} MB download.</p><button id="installOcr" ${busy ? "disabled" : ""}>${label}</button>`;
}
function wireOcr() {
  const button = $("#installOcr");
  if (!button) return;
  button.onclick = async () => {
    button.disabled = true;
    button.textContent = "Downloading...";
    await act("ocr/install", {}, "OCR installed. Screen scanning is ready.");
    const state = await api("state").catch(() => null);
    if (state && $("#ocrSetup")) { $("#ocrSetup").innerHTML = ocrSetup(state.sources.tools || {}); wireOcr(); }
    else { button.disabled = false; button.textContent = "Retry OCR installation"; }
  };
}


function updateMemoryScan(state) {
  const container = $("#memscan");
  if (!container) return;
  if (!replaceChanged(container, memscan(state))) return;
  const button = $("#readMemory");
  if (!button) return;
  button.onclick = async () => {
    if (readingMemory) return;
    readingMemory = true;
    button.disabled = true;
    try {
      const result = await act("memory/read");
      if (result?.error) toast(result.error, true);
    } finally {
      readingMemory = false;
      const latest = await api("state").catch(() => null);
      if (latest) { delete container.dataset.lastMarkup; updateMemoryScan(latest); }
      else button.disabled = false;
    }
  };
}
