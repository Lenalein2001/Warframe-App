"""Generate the mechanics and one-way English line lookups from a local KIM snapshot."""
import argparse
from collections import defaultdict
import hashlib
import json
from pathlib import Path
import re
import unicodedata


REVISION = "fc6affb35380324297b29eb75e06619f767078da"
CONTACTS = {
    "The Hex": {"Aoi": "Aoi", "Jabir": "Amir", "Arthur": "Arthur", "Eleanor": "Eleanor",
                "Lettie": "Lettie", "Quincy": "Quincy"},
    "Roundtable": {"Flare": "Flare / Lizzie", "Kaya": "Kaya", "MinervaVelemir": "Minerva & Velimir"},
    "Devil's Triad": {"Lyon": "Lyon", "Marie": "Marie", "Roathe": "Roathe"},
    "Other": {"Loid": "Loid", "Hex": "Hex group chat"},
}
# Short shop labels, cost in Hollars, and starting stock per contact.
# Prices and stock are from the KIM Wiki's Gifting table. Chemistry comes from CompatibleGifts.
GIFTS = {
    "AirHockeyTable": ["Kinemantik Hockey Table", 85000, 1],
    "AVReceiver": ["Kinemantik A/V Receiver", 15000, 2],
    "Binder": ["File-a-Style Binder", 8000, 4],
    "CardboardBox": ["KineBasik Cardboard Box", 25000, 4],
    "CellPhone": ["Kinemantik Cellphone", 14000, 4],
    "CoffeeCup": ["KineKitchen Coffee Cups", 4000, 4],
    "CoffeeMachine": ["KineKitchen Coffee Machine", 45000, 1],
    "CompactDisc": ["On-Lyne: The Boys R Back", 4000, 1],
    "EntratiPoster": ["File-a-Style Insta-Print Poster", 2500, 4],
    "HardwareGPU": ["Kinemantik 256 GPU", 70000, 2],
    "Headphones": ["KineMagik Wireless Headphones", 10000, 1],
    "JerryCanLarge": ["KineBasik Gas Can (Large)", 5500, 4],
    "KeyChain": ["KineBasik Metal Keychains", 5000, 4],
    "MedKit": ["KineBasik Medical Kit", 60000, 2],
    "Microphone": ["Kinemantik Announce", 30000, 1],
    "Microwave": ["KineKitchen Microwave", 45000, 1],
    "Mug": ["KineBasik Coffee Mug", 2000, 4],
    "Notepad": ["File-a-Style Notepad", 9000, 2],
    "PackagedGameConsole": ["K.A.H. Game System", 20000, 2],
    "PackagedMonitor": ["K.A.H. Game Monitor", 12500, 2],
    "PackagedSpeaker": ["Kinemantik Speaker", 22000, 2],
    "PackagedStereoAmp": ["Kinemantik Speaker System", 22000, 1],
    "PackagedVideoCamera": ["Kinemantik Digital Video Camera", 35000, 1],
    "Pen": ["File-a-Style Pens", 6000, 4],
    "Pencil": ["File-a-Style Pencils", 5000, 4],
    "Pillow": ["KineBasik Pillows", 4000, 4],
    "Planter": ["KineBasik Hanging Planter", 10000, 1],
    "PropaneGas": ["Green Gorilla Propane Tank", 10000, 2],
    "Scooter": ["The Scooticle", 100000, 1],
    "Sign": ["KineBasik Assorted Roadsigns", 32000, 4],
    "Television": ["Kinemantik 840HD TV", 8500, 2],
    "Toaster": ["KineKitchen Toaster", 22000, 1],
    "ToasterOven": ["KineKitchen Toaster Oven", 35000, 1],
    "VideoCassette": ["Circle of Comrades (VHS)", 12000, 4],
}
UNLOCKS = {
    "Flare": "Reach Rank 4 (Hot & Fresh) with the Hex.",
    "Kaya": "Reach Rank 5 (Pizza Party) with the Hex.",
    "MinervaVelemir": "Reach Rank 5 (Pizza Party) with the Hex. Minerva and Velimir share a chat.",
    "Marie": "Complete The Hex and The Old Peace, then clear at least one level of The Descendia.",
    "Roathe": "Complete The Hex and The Old Peace, then clear at least one level of The Descendia.",
    "Lyon": "Reach Liked with Marie, then speak to Lyon in La Cathedrale.",
    "Loid": "Loid appears in two special conversations and has no Chemistry ranks.",
}
TOPICS = ["Christopher", "Lettie", "Arthur", "Eleanor", "Quincy", "Aoi", "Amir", "Kaya",
          "Flare", "Lizzie", "Minerva", "Velimir", "Marie", "Lyon", "Roathe", "Loid",
          "Entrati", "Duviri", "Techrot", "Indifference", "Rusalka", "Void", "Warframe",
          "family", "parents", "children", "death", "future", "past", "music", "food",
          "friends", "war", "love", "grief", "journalism", "memories", "time", "help"]

# Editorial labels for the Christopher example. IDs belong to the pinned snapshot.
REPLY_NOTES = {
    "Eleanor": {
        2662: "Offer to hear Eleanor out",
        2663: "Say you're unavailable and end the chat",
        2677: "Reassure her about loving Christopher",
        2682: "Explain how you chose to remember your parents",
        2683: "Acknowledge the loss and encourage her to look forward",
        2686: "Suggest she's got used to carrying the grief",
        2688: "Suggest she's afraid of never being loved again",
        2699: "Suggest talking to Lettie",
        2700: "Suggest writing to Christopher",
        2701: "Suggest talking to Arthur about their shared grief",
        2708: "Point to Lettie's experience honoring the dead",
        2709: "Suggest asking Lettie respectfully",
        2726: "Give Lettie the benefit of the doubt",
    },
}


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def words(text):
    normalized = unicodedata.normalize("NFKD", text.lower())
    normalized = re.sub(r"[\u0300-\u036f'’�]", "", normalized)
    return re.findall(r"[a-z0-9]+", normalized)


def fingerprint(tokens):
    return hashlib.sha256(" ".join(tokens).encode("ascii")).hexdigest()[:20]


def convert(node):
    kind = node["type"].rsplit("/", 1)[-1].removesuffix("DialogueNode")
    edges = node.get("Outgoing", [])
    value = node.get("Content")
    if kind == "End":
        return ["e"]
    if kind in ("", "PlayerChoice", "Start"):
        return [{"": "m", "PlayerChoice": "r", "Start": "s"}[kind], edges]
    if kind == "Chemistry":
        return ["+", edges, node.get("ChemistryDelta")]
    if kind in ("SetBoolean", "ResetBoolean"):
        return ["=" if kind == "SetBoolean" else "!", edges, value]
    if kind == "IncCounter":
        name, amount = value.split()
        return ["#", edges, name, int(amount)]
    if kind in ("CheckBoolean", "CheckBooleanScript"):
        if kind == "CheckBooleanScript":
            script = node["Script"]
            args = [v.rsplit("/", 1)[-1] if isinstance(v, str) else v for k, v in script.items()
                    if k not in ("Script", "Function") and v]
            value = "Game check: " + script["Function"] + (" (" + ", ".join(map(str, args)) + ")" if args else "")
        return ["?" if kind == "CheckBoolean" else "x", node.get("TrueNodes", []), node.get("FalseNodes", []), value]
    if kind in ("CheckMultiBoolean", "CheckCounter"):
        outputs = [[o["Expression"], o.get("Outgoing", [])] for o in node["Outputs"]]
        return ["&", outputs] if kind == "CheckMultiBoolean" else ["%", outputs, node["CounterName"]]
    if kind == "SpecialCompletion":
        return ["q", edges, [[info["Dialogue"].split("/")[-1].split("Dialogue_rom")[0], info["Tag"]]
                             for info in node.get("OtherDialogueInfos", [])], node.get("CompletionType")]
    if kind == "Script":
        return ["u", edges, node["Script"]["Function"]]
    raise ValueError(f"Unknown dialogue node type {kind!r}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot", type=Path)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    dictionary = read(args.snapshot / "en.json")
    args.output.mkdir(parents=True, exist_ok=True)

    def save(name, value):
        body = json.dumps(value, separators=(",", ":"), ensure_ascii=True)
        (args.output / (name + ".json")).write_bytes((body + "\n").encode())

    index = {"revision": REVISION, "contacts": [], "flags": defaultdict(list)}
    for group, contacts in CONTACTS.items():
        for key, name in contacts.items():
            original = read(args.snapshot / (key + ".json"))
            meta = read(args.snapshot / (key + "-meta.json"))
            nodes = [convert(n) for n in original]
            assert all(i == n["Id"] for i, n in enumerate(original)), key
            starts = [[i, n["Content"]] for i, n in enumerate(original) if nodes[i][0] == "s"]
            gifts = [[*GIFTS[g["Item"].rsplit("/", 1)[1]], g["GainedChemistry"]] for g in meta.get("CompatibleGifts", [])]
            index["contacts"].append({"key": key, "name": name, "group": group, "chats": len(starts), "gifts": gifts,
                                      "unlock": UNLOCKS.get(key), "birthday": next((e["Day"] for e in meta.get("Events", [])
                                                                                 if e.get("Tag") == "Birthday"), None)})
            lookup, topics, clues = {}, {}, {}
            for i, n in enumerate(original):
                line = dictionary.get(n.get("LocTag"))
                if line and nodes[i][0] == "r":
                    tokens = words(line)
                    form = 2 if "[end.]" in line.lower() else int(line.rstrip().endswith("?"))
                    clues[i] = [len(tokens), form]
                    names = [name for name in TOPICS if name.lower() in tokens]
                    if names:
                        topics[i] = names
                if line and (tokens := words(line)) and len("".join(tokens)) >= 3:
                    lookup[i] = [fingerprint(tokens)]
                    if len(tokens) > 4:
                        lookup[i].append(fingerprint(tokens[:4]))
                if nodes[i][0] in ("=", "!", "#") and key not in index["flags"][nodes[i][2]]:
                    index["flags"][nodes[i][2]].append(key)
            ranks = [[r["RequiredChemistry"], r["RequiredMinimumDialogues"]] for r in meta.get("Ranks", [])]
            save(key, {"starts": starts, "nodes": nodes, "lookup": lookup, "topics": topics, "ranks": ranks,
                       "clues": clues, "replyNotes": REPLY_NOTES.get(key, {})})
    save("index", index)


if __name__ == "__main__":
    main()
