<div align="center">

<img src="assets/icon.png" width="72" height="72" alt="">

# Warframe Companion

Track your collection, plan what to farm, and compare relic rewards on Windows and Linux.

[![Latest release](https://img.shields.io/github/v/release/Lenalein2001/Warframe-App)](https://github.com/Lenalein2001/Warframe-App/releases/latest)
[![Windows build](https://github.com/Lenalein2001/Warframe-App/actions/workflows/windows.yml/badge.svg?branch=senpai)](https://github.com/Lenalein2001/Warframe-App/actions/workflows/windows.yml)
[![Linux build](https://github.com/Lenalein2001/Warframe-App/actions/workflows/linux.yml/badge.svg?branch=senpai)](https://github.com/Lenalein2001/Warframe-App/actions/workflows/linux.yml)
[![MIT license](https://img.shields.io/badge/license-MIT-7bb6b1.svg)](LICENSE)

[Download](https://github.com/Lenalein2001/Warframe-App/releases/latest) | [Changelog](CHANGELOG.md) | [User guide](docs/USAGE.md) | [Build from source](docs/DEVELOPMENT.md) | [Report a bug](https://github.com/Lenalein2001/Warframe-App/issues)

</div>

## What you can do

| Feature | What it shows |
| --- | --- |
| **Inventory and mastery** | Review owned gear, mastery progress, and what changed between confirmed inventory syncs. |
| **Weapons and crafting** | See what each weapon builds into, how many copies to keep, and which mastered weapons have no known crafting uses. Review jobs ready to claim in the Foundry. |
| **Prime sets and farming** | Find missing parts, pin goals, and rank relic runs using the refinements you own. |
| **Relics** | Pick a Prime part to compare all four refinement levels. Check the odds for one opening or all the copies you own. Find farming locations and active fissures, then copy the relic name for in-game search. |
| **Fissures** | Track mission types, level, tier and mode. Save the Capture or Exterminate below 40 preset to see matches on Overview, in Relics and on the post-mission farming overlay. Optional alerts follow the saved filter. Clear it to go back to your individual watches. |
| **Rewards and trading** | Compare reward prices, Ducats, and ownership in an optional overlay. Review spare Prime parts, market orders, and Riven rolls. |
| **World and standing** | Follow fissures, cycles, reputation, and the Circuit reset. See when your farming goals appear in Teshin's Cave. |
| **[KIM](docs/KIM.md) (0.2.5 and later)** | Find chats by opening line, compare gifts and follow a romance or Chemistry path. Optional Windows hints show your next reply and its requirements. |

## Download and setup

Get the x86-64 packages from [GitHub Releases](https://github.com/Lenalein2001/Warframe-App/releases/latest).

| Platform | Install | Run without installing |
| --- | --- | --- |
| **Windows** | Run `WarframeCompanion-win-x64-Setup.exe` for a per-user install and a Start menu shortcut. | Run `WarframeCompanion-win-x64.exe` directly, or extract the portable ZIP and open `Start Warframe Companion.exe`. |
| **Linux** | On Ubuntu 24.04 or Linux Mint 22, run `sudo apt install ./WarframeCompanion-linux-x64.deb`, then launch `warframe-companion`. | Extract `WarframeCompanion-linux-x64-portable.tar.gz` into a writable folder and run `./Portable.sh`. |

- **Windows** uses WebView2 and the x64 .NET 10 and ASP.NET Core 10 runtimes. Setup links to missing runtimes. [Microsoft runtime downloads](https://dotnet.microsoft.com/en-us/download/dotnet/10.0)
- **Linux** runs the companion natively alongside Steam/Proton. The Debian package declares its dependencies. The portable build requires shared runtimes and desktop libraries. Linux desktop startup, X11 overlays, and update/restart are checked in CI. Live Proton gameplay and Wayland coverage remain unverified. [Linux dependencies](docs/DEVELOPMENT.md#build-and-run)
- **Screen reading** is optional. On Windows, **Settings > Overlays and hotkeys > Download and install OCR** installs the English OCR files in a one-time download of about 5 MB. On Linux, use your distribution's Tesseract and English language packages.
- **Reward recognition** runs locally. On Windows, the built-in English reader checks reward names against the catalog when available. Tesseract retries unclear labels and handles Linux scans. The overlay can show the cards it recognizes while leaving uncertain ones blank.

SHA-256 lists accompany the release downloads. Build manifests record the source commit and hashes of the packaged files. [Package verification](docs/DEVELOPMENT.md#inspecting-the-application)

## Updates and storage

Supported Windows installs and writable Windows and Linux portable copies show **Update and restart** when a verified update is ready. Read the adjacent **Changelog** first if you want to see what changed. The app applies the update and reopens with the same profile. Debian and Nix builds use their package manager.

| Profile | Default location |
| --- | --- |
| **Windows** | `%LOCALAPPDATA%\WarframeCompanion` |
| **Linux** | `$XDG_DATA_HOME/WarframeCompanion` or `~/.local/share/WarframeCompanion` |
| **Separate portable profile** | `data/` beside the launcher |

A fresh portable copy uses the normal profile. It reuses an existing portable `data/` profile, and `--portable` creates a separate one. Back up the profile folder before moving it to another computer. [Storage and command-line options](docs/USAGE.md#storage)

## Game data and privacy

The companion uses public catalogs and services for item data, drops, market quotes, and world state. It reads local game logs for account and session signals. Import an inventory JSON snapshot or opt in to read-only inventory capture to sync your collection. Memory capture is off by default.

The optional reward and Riven overlays read pixels locally. When game-window capture is unavailable, those scans can include other visible desktop content. The automatic KIM overlay checks only the foreground Warframe window.

**Overview > Relic rewards** shows your last 24 hours of scans across restarts. After a mission, the companion compares two verified inventory syncs with the rewards it read on screen. A clear match records the pick without adding another copy to your inventory. If several picks could explain the change, you can choose one yourself. Use **Other offers** to correct a match. These controls only change the companion's records.

**Show likely owners** in **Settings > Overlays and hotkeys** marks the leftmost card as **Your relic** as soon as the reward is recognized. The app reads only squadmates' names from the opening picks. If a reward needs another scan, it keeps the original name strip in memory for that scan. **Opening missed** means the first picks were unavailable. **Picks overlap** or **Picks changed** means the app saw signs that players had moved. Squad names are estimates, especially with fast swaps or lookalike characters. This option is off by default. Reward history never includes player names.

On Windows, **Settings > Overlays and hotkeys > Local OCR samples** lets you save images from automatic scans. Select your in-game account and click **Start saving** for one option. The companion skips samples when another window covers the game.

- **Item names for OCR training** saves up to 2,000 individual item labels in `ocr-reward-names`. It excludes the player rows and skips duplicate images.
- **Reward strip with player names** saves up to 20 reward strips in `ocr-samples`, **including visible player names** even with owner hints off. The rest of each PNG is black.

Saving stops when you click **Stop saving**, switch accounts, close the game or quit the app. Files stay in the local folder shown in Settings until you move or delete them. The app never uploads them.

The app presents information and leaves gameplay actions to you. It does not write game memory, inject code, change game files, send game inputs, or sell or craft items. Account and inventory snapshots stay in your profile. Requests for public profiles, prices, and artwork disclose the requested identifiers to the relevant service. The companion's local API requires authentication.

Digital Extremes treats third-party software as use-at-your-own-risk. This is an independent community project. [Warframe EULA](https://www.warframe.com/en/eula) | [Third-party software guidance](https://support.warframe.com/hc/en-us/articles/360030014351-Third-Party-Software-and-You)

## Development

C# handles the desktop host, app services, and SQLite storage. Native C/C++ handles process reads, pixel processing, and export decoding. The interface uses HTML, CSS, and JavaScript in the system webview.

```mermaid
flowchart LR
    Game[Local game data] --> Services[C# services]
    Public[Public catalogs and services] --> Services
    Native[C/C++ processing] --> Services
    Services <--> Store[(SQLite)]
    Services --> UI[Desktop interface and overlays]
```

[Build and test instructions](docs/DEVELOPMENT.md) cover the project layout, packaging, diagnostics, and how to inspect the binaries. Remove account IDs, private screenshots, and API credentials from anything you share in a bug report.

## License and credits

The project uses the [MIT license](LICENSE). Third-party notices are in [licenses/](licenses/). The desktop interface and original feature set build on [Diskutabell's Warframe-App](https://github.com/Diskutabell/Warframe-App). Warframe is a trademark of Digital Extremes.
