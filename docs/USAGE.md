# Warframe Companion

Launch `WarframeCompanion.Desktop.exe` for normal per-user storage, or `Start Warframe Companion.exe` in an extracted Windows package. The launcher reuses existing `data/state.sqlite` portable storage when present; otherwise it shares the installed profile. Pass `--portable` to explicitly create separate portable storage. Windows requires WebView2. All standard releases require the x64 .NET 10 and ASP.NET Core 10 shared runtimes.

The Windows single-file portable is `WarframeCompanion-win-x64.exe`. Launch it directly; no ZIP extraction or `app/` folder is needed. Native libraries are extracted automatically into the per-user .NET cache on first launch and reused. Shared runtimes are still required. Replace the executable while the app is closed to update; settings and optional OCR stay in the selected profile.

## Appearance and reward display

In **Settings > Appearance**, choose Orbiter (charcoal), Lotus (plum), Abyssal (ink blue), Verdigris (pine), or Orokin (ivory). Use the sidebar or compact sidebar for left-hand navigation. The navigation deck and bottom dock give tables the full window width. Your choices apply across accounts.

In **Settings > Overlays and hotkeys**, choose detailed, compact, or collection comparison reward cards and preview them with the game closed. Collection comparison puts your owned count and remaining set need side by side. The Riven preview shows how far each readable roll falls above or below average. The panels follow your dark theme. With Orokin selected, they use charcoal to stay readable over the game.

**Top quote** marks the highest available platinum quote, including ties. **Owned** counts copies of the exact reward. **Needed** accounts for both a blueprint and its crafted component when they can satisfy the same set requirement. The panel waits for confirmed inventory before showing quantities. A Riven stat marked **Check** needs a second look at the in-game card.

Turn on **Show pinned goals after a mission** under **Settings > Overlays and hotkeys**. Choose a position on the primary display or the display containing most of the companion window. A minimized or offscreen window uses the primary display. The default is the top right of the primary display. Placement applies to every account.

**Automatic** shows up to four goals, starting with Overview pins and then farming board goals. Select **Choose up to four** to pick goals for the current account. Move them up or down to change their order in the preview, then select **Apply goals** to save. The preview shows the panel as it appears before an inventory sync. An empty selection hides it for that account.

The panel opens for 20 seconds after a mission on the selected, identified account. It shows goal names while waiting for a fresh, verified inventory sync. If the sync arrives after the panel closes but within 90 seconds of the mission, the remaining quantities appear once for 10 seconds. This overlay works with OCR disabled.

## Inventory and crafting uses

Item details show inventory quantities and mastery as read-only values. You can still change farming targets and the number of copies to reserve. Mastery uses recorded affinity from the selected account. Older manual marks are preserved in storage and do not award ranks or points.

In Inventory, combine **Weapons**, **Mastered** and **Crafting use** filters, or choose **Review mastered weapons** to show mastered weapons with no known crafting uses. **Clear filters** returns to all items. Open an item to see the recipes that consume it, quantities required, and the target items' mastery and ownership. Open a target to follow its next crafting use.

No known crafting uses means no consuming recipes were found in the loaded catalog. Missing recipe data is shown separately. Mastery is account-wide: a second copy may still be unranked. Check upgrades and loadouts before selling in-game. The companion never sells items for you.

**Changes since last sync** compares the two most recent confirmed inventories for the selected account. Filter by increases, decreases, or items linked to farming goals. The farming progress section shows all affected goals for the interval. One interval can include several missions, trades or crafts. After upgrading, the existing confirmed inventory becomes the baseline for the next sync.

**Copies to keep** shows which equipment goals need each ingredient. Set a minimum to keep after those crafts. For example, if Afuris needs two Furis and you own three, a minimum of one leaves zero unreserved. Choose **Still needed for crafting** to see confirmed shortages for your goals. **Find sources** opens the catalog entry when one is available. The personal minimum is separate from the crafting shortage. Combine these with the mastered weapons filter. Pending reward picks and builds keep unreserved quantities unknown until the next covering inventory sync.

## Reward picks, finished builds and Duviri

Overview links directly to **Owned gear to level** and any finished Foundry jobs. In Mastery, **Owned to level** shows equipment you hold that can still earn mastery XP. Past ranks remain visible in the other filters after you sell equipment.

In Foundry, **Ready only** shows jobs with a recorded finish time that has passed. Jobs without a timer appear separately in the full queue. Search and filters apply to the recipe catalog below the queue.

**Overview > Relic rewards** shows the last 24 hours of scans. The companion compares two confirmed inventories to identify your pick. If several rewards could explain the change, use **Pick** beside the one you took. Open **Other offers** to correct a match, or select **Picked** to clear it. A match never adds another copy to your inventory.

Collect finished jobs in Warframe. The next confirmed inventory updates your queue and owned items. A finished timer alone does not change ownership. **Changes since last sync** continues to compare confirmed reads.

Open **records awaiting inventory sync** in Inventory to review relic picks and any outstanding build records saved by earlier versions for the selected account. Repeated records for the same item appear together. The farming board links to this list while records are pending, and items on the board link back to their goals.

**Prime sets** uses the latest confirmed inventory for the selected account. Pending reward picks appear in the totals after sync. Choose **One copy away** to find sets missing exactly one blueprint or component copy. Select a missing part for its sources, or **Add to farming** to track the whole set. In **Inventory**, **On farming board** shows held items you track directly. Open **Weapons and crafting** for the mastered-weapon review.

The farming board groups goals by their next step. **Foundry goals** shows equipment ready to build and jobs or parts already building. **Active goals** is the default. Confirmed targets move to **Reached goals** automatically and return if your inventory falls below target. Your goal stays saved until you remove it. An unconfirmed collection stays on the board until inventory syncs. Use **Current Cave offers** to see the current Duviri roll.

Choose **Farming > Plan relic runs** to rank the refinements you own by the chance of getting a missing part for your tracked equipment. Select a part to rank relics for that drop alone. **Other sources** lists matching relics you do not own, using Intact odds and showing vaulted status. Select a relic to copy its name and open its details.

The planner uses the selected account's last confirmed sync, counts shared parts once across goals, and credits parts already building. It excludes manual counts and waits while reward picks or builds need confirmation. **Matching relics** compares the chance of seeing at least one target reward in a single run when one to four players bring the same relic and refinement. **Farm relic** opens the acquisition sources. **View fissures** shows compatible missions for that era. Prime sets also list a source relic beside each missing part when the catalog has one. Unknown drop odds and gaps in equipment or foundry coverage are marked.

In **Farming**, matching goals show whether equipment was offered in Teshin's Cave. **World > Duviri** lists the saved offers and the weekly Circuit reset in your local time. An older or undated roll is labelled separately.

## Relic sources and active fissures

**Relics** shows where to farm each relic, its listed drop chance, and where to open it now. Use the drop sources link for alternate locations or the fissure link for every compatible active mission. Selecting the relic name copies it for Warframe search. You can browse the catalog before your first inventory sync.

**Fissures** lets you search by node, planet, or mission. **I have a relic** shows missions that match your last confirmed inventory. Select the compatible count to see those relics, or use **Browse compatible relics** when none are held. Omnia fissures accept Lith, Meso, Neo, and Axi relics.

## KIM

Choose a contact and search for the first line of your chat. The guide shows the recommended replies through the ending, along with tied paths and the choices that unlock them. **Pursue romance** is the default for contacts you can date. Choose **Most Chemistry** to rank replies by points alone. The first visit downloads English dialogue for that contact.

On Windows, turn on **Show KIM reply hints automatically** under **Settings > Overlays and hotkeys** for hints while you play in English. Use borderless or windowed mode. You still choose each reply yourself.

## Screen recognition

**Show likely owners** uses the first visible selections. Someone who moves early may be hard to identify. In **Local OCR samples** on Windows, choose between item names and a wider reward strip that includes player names. Both options are off by default. Stopping collection leaves existing files on your PC.

Public exports, profiles, logs, imports and optional read-only memory capture supply inventory and game data. Reward choices and on-screen riven cards use optional OCR. On Windows, select **Download and install OCR** under **Settings > Overlays and hotkeys**. The download is about 5 MB and uses your existing profile. Inventory and collection features work without it. Linux uses Tesseract and English data from the distribution.

Memory capture is off by default. With **Read inventory from game memory** enabled and the logged-in account selected, new logins and mission syncs trigger a refresh. The companion groups related mission messages and prefers the inventory update when it arrives. Select **Read inventory once** for an immediate refresh. For regular updates without reading game memory, import an inventory JSON file or set its path in Settings.

## Required runtimes

The portable and installer releases use shared x64 .NET 10 and ASP.NET Core 10 runtimes. They are not bundled with the app. Download the latest serviced 10.0.x Windows runtime installers from https://dotnet.microsoft.com/en-us/download/dotnet/10.0; no SDK is required. The Windows executable prompts for a missing runtime. Linux users should install the ASP.NET Core 10 package from their distribution, which also brings in the base .NET runtime.

## Notifications

Settings includes **Send a test notification**. Windows uses native toasts; Linux uses the desktop notification service through libnotify. No PowerShell or notification command-line helper is launched. Windows registers a Start menu shortcut on the first notification so the toast identifies the companion. Notification visibility follows your desktop's settings, including Do Not Disturb.

## Linux and Proton

Run the native Linux companion alongside Warframe through Steam/Proton. The companion itself does not need Proton. See [development and Linux dependencies](https://github.com/Lenalein2001/Warframe-App/blob/senpai/docs/DEVELOPMENT.md) for the Nix package and build instructions.

Log discovery covers standard Steam, Flatpak Steam, additional libraries in `libraryfolders.vdf`, and `STEAM_COMPAT_DATA_PATH`. If discovery fails, set **EE.log path** explicitly. Automatic screenshots select a tool for the active desktop; install scrot or maim for X11, Spectacle for KDE, GNOME Screenshot for GNOME, or grim for Hyprland/Sway. Availability and permissions still depend on the desktop session. Global shortcuts on other desktops can use the commands shown in Settings.

Wayland overlays require layer-shell support or an available XWayland fallback. GNOME and other compositor restrictions may prevent overlays; use the main window when that happens. Live Warframe/Proton gameplay and the full Wayland compositor matrix have not yet been verified.

## Storage

Normal startup uses `%LOCALAPPDATA%\WarframeCompanion` on Windows and copies legacy data on the first launch. Original files are retained. Back up the data directory before moving it between machines. Do not run multiple instances against the same port.

Linux portables and offline OCR bundles keep program files in `app/`. Use the top-level launcher and keep `data/` when updating. To bring an installed profile into a portable copy, close the app and copy the contents of its normal data directory into the portable `data/` directory first.

`--data-dir PATH` selects another location; `--offline` uses cached data; `--headless` runs without a desktop window. Full build and command-line documentation is in [the repository](https://github.com/Lenalein2001/Warframe-App/tree/senpai/docs).

## Authenticated local commands

`WarframeCompanion.Desktop trigger`, `riven` and `quit` read the current API credential automatically. Pass `--data-dir PATH` when using a separate profile and `--port NUMBER` for a port override. Start the companion first. Linux users with previously registered curl shortcuts should register them again in Settings after updating; existing custom scripts must supply authentication.

The running app writes `api-<port>.auth` in its data directory with user-only access. For custom curl scripts, use `curl --noproxy '*' -H @/path/to/data/api-8642.auth http://127.0.0.1:8642/api/state`. Never publish this file or put its contents into a command line. It rotates on startup and is removed on clean shutdown. A browser should be opened using the app's `--browser` option to establish its session.

## Startup troubleshooting

Extract the entire portable archive before opening its top-level launcher. For archives that include an `app/` directory, keep it beside the launcher. Opening the same profile twice activates its existing desktop window; headless instances must be stopped before opening that profile in the desktop app. Separate profiles can run with different `--data-dir` and `--port` values.

Windows startup errors use a native message box. Headless commands report errors to stderr. If a data directory has been selected, startup failures can also write `startup-error.log` there; it contains the error type and general recovery instructions, not account or inventory data. The empty `.instance.lock` file is normal and may remain after exit. Do not delete it to bypass a running instance.

`startup-timing.log` records elapsed startup phases, including native window creation. It contains fixed stage names and timings only. This separates backend readiness from actual window startup; headless startup checks do not validate WebView rendering.

If most of the delay occurs before managed entry, Windows may be checking the executable before it can run. Application-control policies can perform external reputation checks even in audit mode. An administrator can inspect Code Integrity events and a Windows performance recording to distinguish this from application initialization. Any machine-specific trust rule should cover reviewed binary hashes or an approved signer; the companion does not change security policies or add antivirus exclusions.

### World, Standing and Settings

World groups events and missions under **Active now**, Circuit rotations under **Weekly and Duviri**, and trader offers under **Vendors**. Daily and weekly reset times appear above each group.

In Standing, **Thresholds and hand-ins** lists syndicates with a full standing bar or medallions you hold. A standing threshold can be met while the sacrifice is still missing. **Unknown** means the companion lacks a dated balance for that pool since the daily reset.

In **Settings > Accounts and inventory**, file imports apply to the account shown when the file picker opened. **Clear snapshot** requires confirmation for the displayed snapshot and pending records. Older snapshots stay in history.

### Trade, Rivens and search

**Trade > Prime part review** lists the exact relic reward held. A built component can count toward crafting while the market listing is for its blueprint. Confirmed extra copies account for unfinished prime sets, farming reservations and saved keep counts. Pending syncs, incomplete inventory or unresolved recipes leave the extra count unverified. The platinum subtotal covers only stacks with a sell listing.

Use **Trade > Price check** to compare sell and buy orders. **Rivens > Weapon ranges** shows the reference ranges for each roll configuration without a scan. An equipment drawer links directly to the matching weapon. **Last scan** shows the latest session scan when it belongs to the displayed account.

Use **Ctrl+K** to search pages, equipment, parts or relics. Arrow keys select a result, Enter opens it, and Escape returns to the previous control.
