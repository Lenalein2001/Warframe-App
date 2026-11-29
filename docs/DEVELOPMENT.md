# Warframe Companion C# replacement

The desktop application hosts the `web/` interface through Photino, with C# services and native C/C++ process reading, image processing, fuzzy matching and export decoding. Interface changes include the settings icon correction and inventory crafting-use filters. Platform-specific validation limits are recorded separately.

## Repository layout

`src/Core` defines validated inventory data, `src/Persistence` owns SQLite transactions, and `src/Services` implements catalog and game features. `src/Host` exposes the local HTTP API; `src/Desktop` hosts the window, hotkeys and overlays. `src/App` is the inventory administration CLI. `src/Native` contains C/C++ libraries and their public ABI.

Managed tests live in `tests/WarframeCompanion.Tests`; native tests live in `tests/native`. Windows and Linux packaging files live in `packaging`. Build output, private screenshots, account data, local configuration and agent files must not be committed. Maintained tests and repeatable build tools belong in the repository.

## Performance checks

Run `python tools/benchmark-api.py --url http://127.0.0.1:8642 --data-dir PATH_TO_ISOLATED_PROFILE --output artifacts/latency.json` against an isolated, populated instance. It warms each route and reports median/p95 latency and payload size, without exporting account content. Compare identical data, edition and background load. A live game can materially change timing; API latency is not a game frame-time measurement.

Crafting uses are indexed once per catalog load, then looked up by item ID. Cached thumbnails bypass the network download queue. Account summaries reuse their already-read snapshot. Avoid process-wide caches of mutable account data unless invalidation and account isolation are covered by tests.

## Build and run

Windows requires .NET SDK 10, Visual Studio C++ Build Tools with CMake, and WebView2. OCR requires English Tesseract, either installed or bundled under `tools/tesseract` beside the application.

```powershell
./tools/build-native.ps1
dotnet restore src/Desktop --locked-mode
dotnet build src/Desktop -c Release --no-restore
dotnet run --project tests/WarframeCompanion.Tests -c Release -- --ocr
python tools/migration-contracts.py --check
dotnet run --project src/Desktop -c Release
```

Linux additionally requires GTK3, WebKitGTK 4.1, gtk-layer-shell, Tesseract English data, a supported screenshot utility, and libnotify for notifications. Build the native libraries with CMake before building .NET. Linux runtime and compositor verification remain separate release gates.

On Nix, `nix-build` creates the packaged application; launch `./result/bin/WarframeCompanion.Desktop`. The development launcher `./run.sh` enters the Nix shell when needed. On other Linux distributions, install the dependencies above, then run:

```sh
cmake -S src/Native -B src/Native/build -DCMAKE_BUILD_TYPE=Release
cmake --build src/Native/build --parallel
ctest --test-dir src/Native/build --output-on-failure
dotnet run --project src/Desktop -c Release
```

The native Linux app runs alongside the game in Proton. Steam library discovery and screenshot selection have regression coverage. `tools/smoke-linux-desktop.py` runs under `dbus-run-session` and Xvfb with dunst to exercise a GTK window, native notification delivery and an X11 screenshot/overlay. It does not substitute for a real Proton game session or Wayland compositor checks.

## Storage and migration

Normal desktop startup uses `WarframeCompanion` in the OS local application-data directory. On first startup it copies existing Rust accounts, inventory, profile, manual counts, mastery, pins, farming tasks, settings and reward history. It never changes the Rust files. Account-specific data and settings use `state.sqlite`; normalized inventory observations and confirmed pointers use `companion.sqlite`.

`--portable` uses `data` beside the executable. `--data-dir PATH` selects an isolated location. Neither copies legacy data unless `--migrate-legacy` is also supplied. `--offline` disables network fetches and uses cached data. `--headless` runs only the HTTP services; `--no-game` disables game-log watching and automatic game integrations, useful for isolated tests. `--port NUMBER` overrides the saved port.

Partial inventory observations cannot replace confirmed inventory. Older or unordered source timestamps cannot roll it back. Clearing inventory clears its current pointer while retaining audit history. Unknown payload fields are excluded from normalized storage. Memory scanning is read-only and disabled by default. Actual capture depends on game state and OS access.

## Command-line use

`run` is the default command. `--browser` opens the interface in the system browser. `trigger`, `riven` and `quit` contact the running app using its saved port, or `--port NUMBER`. They also accept `--data-dir PATH` to select the settings directory.

`replay IMAGE... [--riven] [--scale PERCENT] [--offline] [--data-dir PATH] [--output JSONL]` reads saved screenshots through the same recognition pipeline without recording reward history or opening overlays. It needs a populated catalog cache or network access. `--output` is useful when invoking the Windows GUI executable from a terminal.

## Packaging

```powershell
./tools/build-ocr.ps1 -OutputDirectory artifacts/ocr
python tools/package-ocr.py artifacts/ocr artifacts/optional-ocr/WarframeCompanion-OCR-win-x64.zip --descriptor src/Services/ocr-package.json
./tools/publish-companion.ps1 -Runtime win-x64
```

The OCR build script compiles pinned Tesseract and Leptonica sources with MSVC into one static executable. It omits network, archive, legacy recognition and external image-codec dependencies. The app decodes screenshots with Skia and passes lossless PPM pixels to OCR; this minimal executable is not a general-purpose PNG/JPEG command-line reader. Tesseract's own tool removes the unused legacy classifier while retaining the original English LSTM model and dictionaries; source archives and model files are checked by SHA-256. Choose a fresh output directory to prevent stale DLLs entering the bundle.

Standard packages include the desktop host, services, native libraries and embedded UI. OCR is optional; `-IncludeOcr -TesseractRoot PATH` retains an offline bundle when explicitly needed. Both formats require .NET 10 and ASP.NET Core 10 runtimes; WebView2 remains a Windows prerequisite.

The OCR descriptor is embedded in Services and pins the archive and every extracted file. Prepare the optional asset and descriptor before publishing the application, then publish the exact asset at the descriptor URL. Until that asset is published, the button reports that the download is unavailable. Do not replace the asset with different bytes. No remote manifest or caller-supplied executable URL is accepted. Linux uses distribution-managed OCR packages.

For a Windows release, run the package and installer smoke tests against the same clean checkout. Then collect the installer, both portables and the pinned OCR archive together:

```text
python tools/stage-windows-release.py PACKAGE_DIR PACKAGE_DIR/single-file PATH/WarframeCompanion-OCR-win-x64.zip NEW_OUTPUT_DIR
```

The release version comes from `VERSION`. The staging tool checks the embedded source revision and the checksums before creating the download directory.

On Ubuntu, run `bash tools/package-linux.sh` to create the portable archive, Debian package and checksums together. Set `COMPANION_LINUX_OUTPUT` to a new directory for another build. If a previous Ubuntu SDK restore cached a repackaged ILLink tool and reports NU1403, set `NUGET_PACKAGES` to a fresh build cache and repeat the locked restore.

Package output goes to a unique directory under `artifacts`. No account data is packaged. Do not infer desktop sizes from the older inventory-only CLI artifacts.

The separate `src/App` CLI remains available for inventory validation, explicit complete imports, current/history inspection, normalized export, SQLite backup and integrity checking. Its data-directory defaults differ from the desktop; supply `--data-dir` when using it against a desktop snapshot database.

Run the regression and package smoke tests before distributing a build. Headless checks do not establish visual or live-game behavior.

On Windows, run `python tools/measure-first-window.py "<local portable ZIP or EXE>" --report timing.json` to time process creation, native window visibility and UI script startup on a private desktop with offline disposable profiles. Each local ZIP run extracts a fresh copy and measures extraction separately. For a downloaded ZIP, use your regular Windows extraction and pass in the resulting executable. Run the benchmark before smoke tests to capture the first execution of a newly built binary. Further runs reuse its hash, and the final restart reuses both the extraction and profile.

## Inspecting the application

Windows packages contain ordinary managed assemblies inside the executable. Open the executable in ILSpy to inspect the bundled assemblies and Host's embedded `web/` resources. The single-file portable extracts only native libraries; managed assemblies load from the bundle. The installed Windows edition keeps native libraries beside its executable.

Publishing uses neither obfuscation nor managed native-AOT compilation. Compression and trimming are disabled. Release builds omit PDB files; local Debug builds retain symbols. Native source is in `src/Native/`; optimized machine code is not equivalent to recoverable original C++ source.

Match source to the build's commit before reviewing it. Check `src/Native/memory.cpp` for OS process access, `src/Services/MemoryProvider.cs` for extraction, `src/Services/CompanionRuntime.Game.cs` for scheduling and persistence, and `src/Host/CompanionServer.cs` / `LocalApiCredential.cs` for local API authentication. Review build scripts and dependencies as well: readable source and passing tests are not a publisher approval or a guarantee against all security defects. Do not share account databases, raw memory, screenshots, or `api-*.auth` credentials when reporting findings.

Published payloads contain `build-manifest.json` recording the source commit, whether source changes were present, the runtime/edition and file hashes. Run `python tools/release-manifest.py PATH_TO_APP --verify` against an extracted, unused payload. Runtime files created after launch are intentionally not release contents. Windows builds emit `SHA256SUMS-windows.txt`; Linux release packaging emits `SHA256SUMS-linux.txt`. Compare checksums from a trusted release download; a manifest is not a digital signature.

The native memory reader validates the opened Windows process image name, or the Linux process name through a pinned `/proc` directory, before reading memory. This prevents accidental reads after PID reuse; it is not binary authentication against deliberate impersonation. Self-process reads remain available for isolated native regression fixtures. Tests reject a disposable non-game child process without reading its memory.

Standard publish output is runtime-dependent. The standard Windows ZIP and the standalone download use the same direct-launch executable; Linux Debian packages depend on `aspnetcore-runtime-10.0`. Do not add shared .NET or ASP.NET runtime files to release payloads.
