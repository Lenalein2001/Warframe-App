import { countdown, epoch, esc } from "./lib.js";

export const missionKind = f => f.storm ? (f.hard ? "Steel Path Void Storm" : "Void Storm") : f.hard ? "Steel Path" : "Normal";
export const activeMissions = (rotation, era, now = Date.now() / 1000) => (rotation?.fissures || []).filter(f =>
  epoch(f.expiry) > now && (!era || (era === "Omnia" ? f.tier === era : f.eras?.includes(era))));

export function openingLocations(rotation, era) {
  const missions = activeMissions(rotation, era);
  const label = !rotation?.available ? "Fissure schedule unavailable." : rotation.error ? "Using the last available schedule." : "";
  return `${label ? `<p class="muted" role="status">${label}</p>` : ""}${missions.length
    ? `<div class="list">${missions.map(f => `<div class="list-row"><div class="main"><div class="t">${esc(f.node)}</div>
      <div class="s">${esc(f.mission)} - ${esc(f.tier)} - ${missionKind(f)}</div></div>
      <span class="num">${countdown(f.expiry, "Ended")}</span></div>`).join("")}</div>`
    : rotation?.available ? '<p>No matching active missions in this schedule.</p>' : ""}`;
}

export function sourceLabel(drop) {
  return [drop.location?.replaceAll(" \u00b7 ", " / "), drop.mode, drop.rotation && "Rotation " + drop.rotation, drop.stage].filter(Boolean).join(" / ");
}
