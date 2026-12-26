# Raybin

Raybin is the Otherhours repository for Raycast tools on macOS. Commands are grouped by what you want to do.

| Area | Commands | Package |
| --- | --- | --- |
| Files | **Rename Files**, **Organize Folder**, and **Summarize Selected Files** use your selected LLM provider. | [Files](extensions/files/) |
| System | **Runner Status**, **Runner Menu Bar**, **AdGuard Stats**, **Proton VPN Status**, and **Brew Status**. | [System](extensions/system/) |
| Music | **Discover Music**, **Favorite Flows**, and **Hidden Tracks** (feeds from KEXP, Bandcamp Daily, and NTS). | [Music](extensions/music/) |
| Workflows | Reserved for the first named routine that coordinates multiple steps. Create its folder and package when that routine exists. | — |

Standalone Script Commands in [scripts/](scripts/) share private configuration from `~/.config/raybin/raycast/` (override with `RAYBIN_CONFIG_DIR`) via [lib/config.mjs](lib/config.mjs):

- **Raybin:** [Configure Raybin](scripts/configure-raybin.sh) (or `bin/raybin` / `bin/raybin-config`), [Open Atlas](scripts/open-atlas.sh), [Upgrade Homebrew Packages](scripts/upgrade-homebrew.sh), [Raybin Doctor](scripts/doctor.sh), [Update Raybin](scripts/update-raybin.sh)
- **System:** [Cursor Settings](scripts/repair-cursor.sh), [Karabiner Drift](scripts/karabiner-drift.sh), [Apply App Icons](scripts/apply-app-icons.sh)
- **Security:** [Scan Secrets](scripts/scan-secrets.sh) (preset dropdown backed by [tools/scanner](tools/scanner/))
- **Media:** [Download Video](scripts/download-video.sh), [Download Watch Later](scripts/download-watch-later.sh) (backed by [tools/youtube-dl](tools/youtube-dl/)), [Music Tools](scripts/music.sh) (backed by [tools/music](tools/music/))
- **Tools:** [Desktop Cleanup](scripts/desktop-cleanup.sh) (backed by [tools/cleanup](tools/cleanup/)), [Review ChatGPT Export](scripts/review-chatgpt.sh) (backed by [tools/chatgpt](tools/chatgpt/)), [Open Ledger Lens](scripts/open-ledger-lens.sh) (backed by [tools/ledger-lens](tools/ledger-lens/))

All Script Commands support `--check` for non-mutating validation. Mutating commands default to safe check/dry-run modes.

## Install Files or System

With Raycast running and Node 22.22.2 or newer installed, open a terminal in the package you want (`extensions/files` or `extensions/system`) and run:

```sh
npm ci
npm run dev
```

Search for **Rename Files** under Files or **Runner Status** under System. You can stop the watcher after importing. Repeat in the other package to install both.

### Upgrade from Wick

Files and System have new extension IDs. Re-enter your provider preferences in Files and your runner SSH alias in System. Reassign any command aliases, hotkeys, or menu bar enablement you used in the previous extension.

If you have saved rename plans, keep the old extension installed until you verify the transfer on the same Mac. Open **Rename Files** in Files and use **Show Plans Folder in Finder** to locate its destination. The old extension stores its own `plans` directory under its Raycast extension support directory. Finish any running rename, quit Raycast, and back up that entire old directory. Copy its contents, including the operation journals, into the empty Files plans directory. If Files already contains plans, keep the two histories separate. Reopen **Saved Plans** in Files and check the transferred records before retiring Wick. Use Files for subsequent changes to the transferred plans.

### Runner Status

Set **Runner SSH Alias** in System’s extension preferences. Use an alias already configured in your SSH config that connects non-interactively with a known host key. The check uses the current APT package lists and displays an unavailable count if the query fails. It runs on demand unless you enable **Runner Menu Bar**.

### Files provider

Choose **Settings → Extensions → Files → LLM Provider**. Each CLI has its own optional model override. The CLIs run on your Mac and usually send requests to a cloud service. Choose **Local Ollama** to run inference locally.

| Provider | Setup |
| --- | --- |
| Codex CLI (default) | Run `codex login` once on the Mac. |
| Claude Code CLI | Install a recent Claude Code with `--safe-mode` and `--json-schema`. Run `claude auth login`. Files disables built-in tools and session persistence. Managed policies can still apply. |
| Antigravity CLI (Gemini) | Sign in with `agy`. |
| Local Ollama | Start Ollama at `127.0.0.1:11434` and select an installed local model. |
| OpenAI API key | Set the password preference or the Raycast environment’s `OPENAI_API_KEY`. |

The provider preference retains its original key. Explicit selections carry over. If you previously relied on the default Automatic behavior, select **Automatic (legacy)** to restore startup fallback from Codex to a billed API key. A failed model request stays on the chosen provider. Saved plans can be applied or undone offline.

### Rename Files

Select files from one folder in Finder, or choose a folder in Raycast. Set a file limit, optionally include subfolders, and pick a naming preset or enter instructions. **Save Instruction as Preset** stores a named instruction on this Mac. The preview shows the file count, omitted count, provider, and content scope. Excerpts are opt-in with every provider.

Review each suggested name and reason. Use **Edit Filename** and **Skip File** to adjust the selection, then apply the eligible rows. **Saved Plans** reopens a review and lets you undo completed changes while the files still match their recorded identities. Previous Files rename journals remain readable.

### Organize Folder

Select one folder in Finder or choose it in Raycast. **Use Chosen Folders** keeps the original behavior, sorting top-level files into existing child folders you select.

To have Files design a layout, choose **Organization → Suggest Layout**.

1. Turn on **Include subfolders** to consider nested files. Pick a file limit and describe your goal. For example, “Group by client, then project. Keep receipts together by year.”
2. Check the provider and counts. **Preview Layout** sends your instructions, relative paths, folder names and file sizes. Text excerpts are optional. Preview saves a plan and leaves the selected folder untouched.
3. Review the moves by destination. Use **Edit Destination** to enter a relative folder such as `Clients/Acme`, or **Skip File** to leave a file in place. Check the list of new folders before confirming **Apply**.
4. Use **Saved Plans → Review Plan → Undo This Plan** to restore moved files, including completed moves from an interrupted batch. Undo leaves existing folders and any new folders containing other items in place.

Files keeps filenames intact and works within the selected folder on one volume. It checks file and folder identities before moving anything and stops on a new collision. Suggest Layout considers up to 200 files and 200 visible folders, up to six levels deep, with a 128 KiB request limit. The file limit defaults to 50. Hidden entries, symlinks, common macOS packages and `node_modules` are skipped. Use a smaller folder if the inventory exceeds the limits. Review changes carefully for files referenced by other apps or projects.

### Summarize Selected Files

Select up to 20 files in Finder or the command’s picker. Review the provider and submit to receive a summary per readable file. **Copy Summary** copies the selected result. The command sends filenames and extracted text, up to 8 KiB per file and 64 KiB total. Unsupported files, extraction failures, and files beyond the text budget are identified individually.

Text and Markdown are read directly. PDFKit reads the first three PDF pages, and Apple Vision performs local OCR on scanned pages and supported images. PDF and image inputs are limited to 24 MiB each. Rename and Organize can use the same extraction with a 400-byte excerpt limit per file. The provider receives only the extracted text and requested metadata.

## Install Script Commands

In Raycast choose **Settings → Script Commands → Add Script Directory** and select this repository's `scripts` directory. Both commands use the same directory.

### Upgrade Homebrew Packages

Run **Upgrade Homebrew Packages** and close Raycast as soon as it says the upgrade started. macOS runs `brew update` followed by `brew upgrade` in a one-time background job. Running the command again while it's active reports that it's already running.

Raybin requests a macOS notification on success or failure. To watch progress or check the latest result, run `tail -f ~/Library/Logs/Raybin/homebrew.log` in Terminal. Each new run replaces the log. If a package requires a password or other interactive input, retry that package in Terminal.

### Open Atlas

Configure `atlas.url` (HTTPS) or `atlas.launcher` in `~/.config/raybin/raycast/config.json`, or put your HTTPS URL on one line in `~/.config/raybin/raycast/atlas-url`. Exported `ATLAS_URL` and `ATLAS_LAUNCHER` take precedence, and `~/.local/bin/atlas` is used as a generic local fallback.

### Open Ledger Lens

Opens [tools/ledger-lens/index.html](tools/ledger-lens/index.html) in your default browser. Ledger Lens is a standalone, zero-dependency, offline financial CSV/TSV visualizer with cash-flow charts, category/account/payee breakdowns, a privacy mask toggle, and clean CSV export (no-descriptions, redacted, or anonymized). No config or network access is required (`connect-src 'none'`).

For terminal or batch use, [tools/scrub-csv/scrub_csv.py](tools/scrub-csv/scrub_csv.py) provides the same scrubbing and pseudonymization logic with only the Python standard library (`python3 tools/scrub-csv/scrub_csv.py input.csv --mode no-descriptions|redacted|dummy`).

### Private configuration (`~/.config/raybin/raycast/`)

This repository is public and contains no personal paths, hostnames, secrets, or vendor team IDs. Put machine-specific settings in `~/.config/raybin/raycast/`:

- `config.json` (`schemaVersion: 1`) for non-secret settings (`atlas`, `homebrew`, `system`, `dotfiles`, `scanner`, `media`, `cleanup`, `chatgpt`, `music`, `files`).
- `scanner-presets.json` and `apps-icons.map.json` for directory presets and icon mappings.
- `secrets.env` (`chmod 600`, untracked) or 1Password `op://` references for credentials (`LASTFM_API_KEY`, `SPOTIFY_*`, optional `OPENAI_API_KEY`).

Run `bin/raybin` (or `bin/raybin-config`, or **Configure Raybin** in Raycast) to open a local guided web UI for editing these files, or run `scripts/doctor.sh` (or `node lib/config.mjs check`) to validate your local setup without mutating files or printing secrets. To invoke `raybin` from anywhere, symlink it onto your `PATH`:

```sh
ln -s "$(pwd)/bin/raybin" ~/.local/bin/raybin
```

## Clean up Raycast search

Use [raycast-cleanup.mjs](tools/raycast-cleanup.mjs) on **macOS with Raycast 2.16.x and Node 22.22.2 or newer**. It uses built-in Node modules and macOS dialogs. No package install or Raycast Pro subscription is needed.

1. In Raycast run **Export Settings & Data**. Keep this fresh, encrypted export as your backup.
2. From the repository root run `node tools/raycast-cleanup.mjs`.
3. Select the export and enter its passphrase in the Mac dialog. The app picker starts with the apps enabled in the export. Command-click to toggle individual apps, or click one to start over and Command-click to add others. Choose **Build files**.
4. In Raycast run **Import Settings & Data**. Select only **Settings, Aliases & Hotkeys** and use `Minimal.rayconfig` from the new `Raycast-cleanup-*` folder in Downloads. Both files use the original passphrase.

The preset keeps the selected apps, Clipboard History, calculator math, Search Files, Script Commands, Settings, Import and Export. It switches to compact mode with high search sensitivity and keeps file results out of ordinary searches. It hides built-in AI, Window Management, System Actions, individual settings panes and other extra commands. Third-party and local extensions stay untouched.

The picker scans standard Mac app folders. It may include helper bundles Raycast already filters out. Apps in custom search folders stay untouched. New apps follow Raycast defaults until the next run.

### Verify or undo

After importing, **export again** with the same passphrase. Run the following command with the path to the generated file, then choose the new export in the dialog.

```sh
node tools/raycast-cleanup.mjs --check /path/to/Minimal.rayconfig
```

The check compares the requested changes. Exit status 0 means they match, 1 means some could not be confirmed, and 2 indicates an error. You can also supply the current export as the last argument to either command.

To reverse a run, import its matching `Undo.rayconfig` using the same category. Both imports include the general settings from the source export, so use a current backup to avoid rolling back later edits. The script uses Raycast’s version-specific archive format and leaves the original file and live settings alone. Keep all exports private. See [Raycast’s import and export guide](https://manual.raycast.com/import-export).

## Verify and package

From the repo root, run `node --test tests/*.test.mjs` for the standalone scripts. In each extension directory, run `npm ci`, `npm test`, `npm run typecheck`, and `npm run build`. Run `npm run bundle` to produce `raybin-files.rayext` or `raybin-system.rayext` in that directory. GitLab CI verifies each package independently and retains its bundle.

## Compare two Macs without Cloud Sync

From the repository root on your reference Mac, create a baseline with Node. This script uses built-in Node modules and the macOS `plutil` command.

```sh
node tools/raycast-setup.mjs --save raycast-setup.jsonl
```

Copy the file to the other Mac, or commit it to a shared private repo. From the second checkout, run the command below with the path to that baseline.

```sh
node tools/raycast-setup.mjs --check raycast-setup.jsonl
```

The diff marks baseline entries with `-` and this Mac’s entries with `+`. The check exits with 0 for a match, 1 for differences, and 2 for an error. Run the script without arguments to print the inventory. Each record comes from the Raycast app version or an extension manifest in `~/.config/raycast/extensions/` and lists the extension, its declared commands, and its version when available.

The inventory covers files on disk. Command enablement, registered Script Command directories, aliases, hotkeys, and preference values are outside its scope. To transfer Store extensions and shortcuts, run **Export Settings & Data** on the reference Mac and **Import Settings & Data** on the other. Select the categories you want. For Files, System, and Script Commands, follow the installation steps above on each Mac. [Raycast import and export guide](https://manual.raycast.com/import-export)
