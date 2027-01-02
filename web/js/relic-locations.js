import { countdown, epoch, esc } from "./lib.js";

export const missionKind = f => f.storm ? (f.hard ? "Steel Path Void Storm" : "Void Storm") : f.hard ? "Steel Path" : "Normal";
export const normalizeMission = name => {
  const text = (name || "").trim().replaceAll("_", " ");
  return /^exterminat(e|ion)$/i.test(text) ? "Exterminate" : text;
};
export const hasFissureFilter = filter => Boolean(filter?.missions?.length || filter?.below || filter?.tier || filter?.mode);
export function matchesFissure(f, filter) {
  if (!hasFissureFilter(filter)) return true;
  const { missions, tier, mode, below } = filter;
  if (tier && f.tier !== tier) return false;
  if (mode === "normal" && (f.hard || f.storm) || mode === "steel" && !f.hard || mode === "storm" && !f.storm) return false;
  if (below && !(Number.isInteger(f.maxLevel) && f.maxLevel > 0 && f.maxLevel < below)) return false;
  return !missions?.length || missions.some(m => normalizeMission(m).toLowerCase() === normalizeMission(f.mission).toLowerCase());
}

export function levelLabel(f) {
  if (!Number.isInteger(f.maxLevel) || f.maxLevel <= 0) return "";
  const range = f.minLevel > 0 && f.minLevel < f.maxLevel ? f.minLevel + "-" + f.maxLevel : f.maxLevel;
  return (f.levelSource === "node" ? "Est. " : "") + "Lv. " + range;
}

export function preferredMissions(missions) {
  return missions.some(f => f.tracked)
    ? [...missions.filter(f => f.tracked), ...missions.filter(f => !f.tracked)] : missions;
}
export const activeMissions = (rotation, era, now = Date.now() / 1000) => (rotation?.fissures || []).filter(f =>
  epoch(f.expiry) > now && (!era || (era === "Omnia" ? f.tier === era : f.eras?.includes(era))));

export function openingLocations(rotation, era) {
  const missions = activeMissions(rotation, era);
  const label = !rotation?.available ? "Fissure schedule unavailable." : rotation.error ? "Using the last available schedule." : "";
  return `${label ? `<p class="muted" role="status">${label}</p>` : ""}${missions.length
    ? `<div class="list">${preferredMissions(missions).map(f => `<div class="list-row"><div class="main"><div class="t">${esc(f.node)}${f.tracked ? ' <span class="pill">Tracked</span>' : ""}</div>
      <div class="s">${esc(f.mission)} - ${esc(f.tier)} - ${missionKind(f)}${levelLabel(f) ? " / " + esc(levelLabel(f)) : ""}</div></div>
      <span class="num">${countdown(f.expiry, "Ended")}</span></div>`).join("")}</div>`
    : rotation?.available ? '<p>No matching active missions in this schedule.</p>' : ""}`;
}

export function sourceLabel(drop) {
  const refinement = drop.item?.match(/ Relic \((Intact|Exceptional|Flawless|Radiant)\)$/i)?.[1];
  return [drop.location?.replaceAll(" \u00b7 ", " / "), drop.mode, drop.rotation && "Rotation " + drop.rotation, drop.stage, refinement].filter(Boolean).join(" / ");
}
