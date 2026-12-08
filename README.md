# Raytchet

Raytchet is the Otherhours repository for Raycast tools on macOS. Commands are grouped by what you want to do.

| Area | Commands | Package |
| --- | --- | --- |
| Files | **Rename Files**, **Organize Folder**, and **Summarize Selected Files** use your selected LLM provider. | [Files](extensions/files/) |
| System | **Runner Status** checks a runner over SSH. **Runner Menu Bar** optionally refreshes its status every ten minutes. | [System](extensions/system/) |
| Workflows | Reserved for the first named routine that coordinates multiple steps. Create its folder and package when that routine exists. | — |

**Open Atlas** is a standalone [Script Command](scripts/open-atlas.sh) that launches your personal records dashboard.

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

Choose **Settings → Extensions → Files → LLM Provider**. New installs default to **Codex CLI**. Run `codex login` once on the Mac. To use Gemini, choose **Antigravity CLI** and sign in with `agy`. Both CLIs support a separate optional model override. **Local Ollama** uses an installed model and the daemon at `127.0.0.1:11434`. **OpenAI API key** uses your saved password preference or the Raycast environment’s `OPENAI_API_KEY`.

The provider preference retains its original key. Explicit selections carry over. If you previously relied on the default Automatic behavior, select **Automatic (legacy)** to restore startup fallback from Codex to a billed API key. A failed model request stays on the chosen provider. Saved plans can be applied or undone offline.

### Rename Files

Select files from one folder in Finder, or choose a folder in Raycast. Set a file limit, optionally include subfolders, and pick a naming preset or enter instructions. **Save Instruction as Preset** stores a named instruction on this Mac. The preview shows the file count, omitted count, provider, and content scope. Excerpts are opt-in with every provider.

Review each suggested name and reason. Use **Edit Filename** and **Skip File** to adjust the selection, then apply the eligible rows. **Saved Plans** reopens a review and lets you undo completed changes while the files still match their recorded identities. Previous Files rename journals remain readable.

### Organize Folder

Select a folder and choose one or more existing child folders as allowed destinations. Files proposes moves for top-level files, preserving their names. Review the suggested destinations and skip any unwanted moves. The command keeps a move journal for undo and interrupted batches. Destination folders must be on the same volume.

### Summarize Selected Files

Select up to 20 files in Finder or the command’s picker. Review the provider and submit to receive a summary per readable file. **Copy Summary** copies the selected result. The command sends filenames and extracted text, up to 8 KiB per file and 64 KiB total. Unsupported files, extraction failures, and files beyond the text budget are identified individually.

Text and Markdown are read directly. PDFKit reads the first three PDF pages, and Apple Vision performs local OCR on scanned pages and supported images. PDF and image inputs are limited to 24 MiB each. Rename and Organize can use the same extraction with a 400-byte excerpt limit per file. The provider receives only the extracted text and requested metadata.

## Install Open Atlas

In Raycast choose **Settings → Script Commands → Add Script Directory** and select this repository's `scripts` directory. Configure either destination.

- **Hosted Atlas.** Put your full HTTPS URL on one line in `~/.config/otherhours/atlas-url`. An exported `ATLAS_URL` takes precedence when available to Raycast.
- **Local Atlas.** Install the configured Atlas launcher at `~/.local/bin/atlas`, keep an Infra checkout with `~/repos/infra/bin/atlas`, or supply its executable path in `ATLAS_LAUNCHER`. If these are absent, the script also recognizes the older Wick checkout's Atlas launcher.

## Verify and package

From the repo root, run `node --test tests/atlas.test.mjs` for the standalone script. In each extension directory, run `npm ci`, `npm test`, `npm run typecheck`, and `npm run build`. Run `npm run bundle` to produce `raytchet-files.rayext` or `raytchet-system.rayext` in that directory. GitLab CI verifies each package independently and retains its bundle.

## Check your Raycast setup

Configure your launcher in Raycast Settings. Run **Export Settings & Data** with **Settings, Aliases & Hotkeys** on that Mac. From the repo root, review and save its enabled apps, commands, supported settings and shortcuts.

```sh
./raytchet capture ~/Downloads/reference.rayconfig
```

Copy the resulting `~/.config/raytchet/profile.json` to the second Mac. Make a fresh export there and check it against the approved profile.

```sh
./raytchet check ~/Downloads/current.rayconfig
```

The report lists launcher and shortcut differences and checks dependencies for enabled Raytchet commands. Both commands use Node 22.22.2+ and Raycast for Mac 2.15.x. For check exit codes, managed items and optional settings imports, see the [profile guide](tools/raycast-profile/README.md).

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

The inventory covers files on disk. Command enablement, registered Script Command directories, aliases, hotkeys, and preference values are outside its scope. To transfer Store extensions and shortcuts, run **Export Settings & Data** on the reference Mac and **Import Settings & Data** on the other. Select the categories you want. For Files, System, and Open Atlas, follow the installation steps above on each Mac. [Raycast import and export guide](https://manual.raycast.com/import-export)
