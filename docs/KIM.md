# KIM guide

Open **KIM**, choose a contact, and select a conversation. **Recommended paths** shows the first reply and its follow-ups in order. Tied replies stay visible, and paths that are best under different conditions stay available. If you're already in the middle of a chat, one English line can take you to the matching choice. **Unlocks** lists chats that set, clear, or increment a condition. **Gifts** sorts the six original Hex members' liked gifts by Chemistry or by Hollars per point.

The guide works from the bundled snapshot and the conditions you enter. Reply numbers identify branches in the guide. Use the paraphrases or the topic, length and format clues to identify replies when the game's order differs. Long comparisons show the route count and let you browse the remaining paths. Unknown game checks stay conditional, and loops or capped searches show an incomplete result.

To match the exact choices on screen, select the contact and choose **Read a screenshot**. Include all visible replies in an English PNG or JPEG. The optional OCR tool reads the file locally, and the guide uses the order shown in the image. This works for player-initiated chats as well. Choose a new screenshot at the next reply menu if you want to confirm its exact wording and order.

## Sources

- [Warframe Wiki KIM guide and gifting table](https://wiki.warframe.com/w/Kinemantik_Instant_Messenger#Gifting). The shop list, birthday and contact access notes were checked against the supplied archive of revision 2826916.
- [Eleanor's conversations](https://wiki.warframe.com/w/Kinemantik_Instant_Messenger/Eleanor). The Christopher notes were checked against the Rank 5 chats in both the wiki and the dialogue graph.
- [Pinned dialogue graph and contact metadata](https://github.com/Sainan/warframe-kim-dialogues/tree/fc6affb35380324297b29eb75e06619f767078da). The guide uses the graph for Chemistry, flags, counters and reply order. It retains short mechanics identifiers and one-way English line fingerprints. The original transcripts, game art, and raw exports are absent from the bundled guide. The two Minerva and Velimir entry stubs point to the shared conversation set.
- [Convo Locator](https://browse.wf/kim-convo-locator) and [Fables & Frontiers](https://wiki.warframe.com/w/Kinemantik_Instant_Messenger/Fables_%26_Frontiers) remain external references. The tabletop campaign has no relationship Chemistry and is outside the bundled comparison data.

The saved wiki and the graph disagree on whether Marie and Roathe require 20 or 21 chats for their final ranks. The app shows both values. Actual progress can also depend on quest, relationship and account conditions.

## Refresh the snapshot

Download the pinned contact graph files in data and their counterparts in metadata to a temporary directory. Name them CONTACT.json and CONTACT-meta.json, using the file prefixes in CONTACTS in the generator. Download dicts/en.json from the same commit as en.json. Use these commands:

    python tools/build-kim-guide.py PATH_TO_SNAPSHOT --output web/data/kim
    node --test tests/kim-guide.test.mjs

Review changes to the node types, edges, gift preferences and sample routes. Update the frontend contract digests for intentional changes and run the compiled desktop's offscreen navigation tests. Keep the downloaded source files outside the repository.
