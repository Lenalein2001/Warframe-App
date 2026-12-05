import { flagRoutes } from "./kim-guide.mjs";

// The Hex and Devil's Triad support dating. Store game flags explicitly so similarly
// named effects (such as Quincy's dating advice) cannot accidentally affect rankings.
const profiles = {
  Aoi: { rank: "Trusted" },
  Jabir: { prefix: "Amir", rank: "Trusted", opens: "AmirWillDate" },
  Arthur: { rank: "Close" },
  Eleanor: { rank: "Close" },
  Lettie: { rank: "Close", opens: "LettieWillDate" },
  Quincy: { rank: "Trusted", interest: "QuincyRomance" },
  Lyon: { rank: "Close", opens: "LyonWillDate", interest: "LyonDatingConfession" },
  Marie: { rank: "Close", opens: "MarieWillDate" },
  Roathe: { rank: "Close", interest: "RoatheDatingDeal" },
};

export function romanceProfile(contact) {
  if (!Object.hasOwn(profiles, contact)) return null;
  const profile = profiles[contact];
  const prefix = profile.prefix ?? contact;
  return { ...profile, dating: prefix + "Dating", block: prefix + "NoDate" };
}

const startsDating = { priority: 3, label: "Starts dating" };
const opensDating = { priority: 2, label: "Opens a dating option" };
const clearsBlock = { priority: 2, label: "Clears a dating block" };
const showsInterest = { priority: 1, label: "Advances a romance route" };
const neutral = { priority: 0, label: "" };
const blocked = { priority: -1, label: "Dating blocked" };
const endsDating = { priority: -2, label: "Ends the relationship" };

export function romanceOutcome(profile, { conditions, effects }, state) {
  const known = new Map(conditions.filter(check => typeof check.value === "boolean").map(check => [check.key, check.value]));
  for (const [key, value] of Object.entries(state.flags)) known.set(key, value);
  const changes = new Map();
  for (const [kind, key] of effects) {
    if (kind === "=" || kind === "!") changes.set(key, kind === "=");
  }
  const changedTo = (key, value) => key && changes.get(key) === value && known.get(key) !== value;
  const finalBlock = changes.get(profile.block) ?? known.get(profile.block);
  if (changedTo(profile.dating, false)) return endsDating;
  if (changedTo(profile.dating, true)) return startsDating;
  if (finalBlock === true) return blocked;
  if (changedTo(profile.opens, true)) return opensDating;
  if (changedTo(profile.block, false)) return clearsBlock;
  if (changedTo(profile.interest, true)) return showsInterest;
  return neutral;
}

export function romanceChats(graph, profile) {
  const byChat = new Map();
  const milestones = [
    [profile.dating, "true", startsDating],
    [profile.opens, "true", opensDating],
    [profile.block, "false", clearsBlock],
    [profile.interest, "true", showsInterest],
  ];
  for (const [flag, value, { label }] of milestones) {
    if (!flag) continue;
    for (const { tag } of flagRoutes(graph, flag, value)) {
      if (!byChat.has(tag)) byChat.set(tag, new Set());
      byChat.get(tag).add(label);
    }
  }
  return [...byChat].sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true }));
}
