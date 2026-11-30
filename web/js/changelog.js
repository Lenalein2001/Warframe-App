import { esc } from "./lib.js";

// Release bodies may come from GitHub. Only emit the formatting used by our release notes.
const inline = text => esc(text).replace(/`([^`]+)`|\*\*([^*]+)\*\*/g,
  (_, code, bold) => code === undefined ? `<strong>${bold}</strong>` : `<code>${code}</code>`);

function body(entry) {
  const lines = entry.notes.trim().split(/\r?\n/);
  if (lines[0]?.replace(/^#{1,6}\s+/, "") === "Warframe Companion " + entry.version) lines.shift();
  const blocks = [];
  let paragraph = [], items = [];
  function flush() {
    if (paragraph.length) blocks.push(`<p>${inline(paragraph.join(" "))}</p>`);
    if (items.length) blocks.push(`<ul>${items.map(item => `<li>${inline(item)}</li>`).join("")}</ul>`);
    paragraph = []; items = [];
  }
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) flush();
    else if (/^#{1,6}\s/.test(line)) {
      flush();
      blocks.push(`<h3>${inline(line.replace(/^#{1,6}\s+/, ""))}</h3>`);
    } else if (/^[-*]\s/.test(line)) {
      if (paragraph.length) flush();
      items.push(line.slice(2));
    } else if (items.length) items[items.length - 1] += " " + line;
    else paragraph.push(line);
  }
  flush();
  return blocks.join("") || '<p class="muted">No release notes were provided.</p>';
}

export function changelog({ installed, available, history }) {
  const entries = available ? [available, ...history] : history;
  return `<section class="changelog settings" aria-labelledby="changelog-title">
    <h2 id="changelog-title">Changelog</h2>
    ${entries.map(entry => {
      const label = entry === available ? "Available update" : entry.version === installed ? "Installed" : "";
      return `<details class="card" ${entry === (available ?? history[0]) ? "open" : ""}>
        <summary>Version ${esc(entry.version)}${label ? ` <span class="muted">${label}</span>` : ""}</summary>
        <div class="release-body">${body(entry)}</div></details>`;
    }).join("") || '<p class="muted">No release notes are available for this build.</p>'}
  </section>`;
}
