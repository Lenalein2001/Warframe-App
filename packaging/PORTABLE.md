# Warframe Companion portable

Extract the archive into a folder before starting the companion.

- **Windows** - Open `Start Warframe Companion.exe`. This needs the x64 .NET 10 and ASP.NET Core 10 runtimes and WebView2. A missing runtime opens Microsoft's download prompt. If you have the split ZIP, keep its DLLs and runtime configuration beside the EXE. This layout uses the same startup path as the installer.
- **Linux** - Run `./Portable.sh`. Install your distribution's ASP.NET Core 10 runtime and the native libraries listed in `app/README.md`. OCR and a screenshot tool are optional.
- If the archive contains an `app/` directory, keep it beside the launcher. This applies to Linux and Windows offline OCR bundles.

### Profiles and updates

A fresh copy uses your installed profile. If the adjacent `data/` folder contains an existing companion database, the companion uses that portable profile. Pass `--portable` to create portable storage or `--data-dir PATH` to choose a profile directory.

When a verified update is ready in a writable copy, select **Update and restart** to install it and reopen the same profile. On Windows the updater replaces the executable; the included manifest describes the original ZIP. On Linux it replaces the packaged app directory after checking for local changes. The launcher, adjacent data and custom files stay in place. For a read-only location, extract the next release to a writable folder and bring over any adjacent `data/` folder.

To transfer an installed profile, close the app, back it up, and copy its contents into the portable `data/` folder. Installed profiles live in `%LOCALAPPDATA%\WarframeCompanion` on Windows and `~/.local/share/WarframeCompanion` on Linux.
