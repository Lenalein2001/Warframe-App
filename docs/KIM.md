# KIM guide

## Plan before opening a chat

Choose a contact in **KIM**. For contacts you can date, the planner defaults to **Pursue romance**. It favors paths that open or advance a relationship, then ranks comparable outcomes by Chemistry. Switch to **Most Chemistry** to rank by points alone. Your choice carries over to other contacts for the session. **Chats that open romance** lists conversations that can change your chances.

Type part of an opening line in **Search opening lines** to find the conversation. The guide puts the current message above the recommended reply. **Follow this reply in guide** advances one step. **Show only my next replies** lists the choices to make through the ending. When replies tie, switch between them or choose the requirements that match your history.

Open **Conversation history and other replies** to compare paths, including lower-scoring follow-ups. When routes depend on earlier choices, use the linked **Unlocks** pages to find where those flags change. **Your conditions** lets you narrow the advice to your progress. **Gifts** sorts a contact's liked gifts by Chemistry or cost per point.

Selecting a contact loads their conversations automatically and opens the first one. Each conversation is listed by its opening line, including chats you start. Choose a reply to read the next exchange, or select **Read through the ending** on a path to see the entire conversation for those choices and conditions. The first visit downloads the English dictionary and the contact's dialogue from the same revision as the bundled guide. Later visits can use the local cache offline. If the download fails, the guide still shows reply clues and offers a retry. **Read wiki transcript** opens the wiki's own notes.

## Follow a chat as you play

On the Windows KIM page, **In-game hints** shows whether setup is complete and how far the most recent scan got, from reading the reply buttons to drawing the hint. **Overlay settings** opens the controls directly.

On Windows, turn on **Settings > Overlays and hotkeys > Show KIM reply hints automatically** and use English dialogue in borderless or windowed mode. When a menu settles, KIM shows the opening if it is visible and the replies it can match. **Follow in guide** keeps the walkthrough on the menus read in Warframe. The overlay clears when the menu changes or Warframe loses focus. The overlay recommends the best romance outcome, using Chemistry to break ties. Contacts without a romance route use Chemistry. If a pick depends on an earlier chat, the overlay shows the requirement and an example reply when the guide can trace one. Open the last menu in KIM for the full sequence. Some conditions come from outside dialogue. You can also paste a line to find its conversation.

The overlay reads visible pixels locally and you make every choice. It does not read process memory, intercept network traffic, submit inputs or retain screen captures. Matched wording stays in memory for the app session. Digital Extremes treats third-party software as use-at-your-own-risk. This feature is off by default. [Digital Extremes' third-party software policy](https://support.warframe.com/hc/en-us/articles/360030014351-Third-Party-Software-and-You)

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
