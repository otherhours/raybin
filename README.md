# Raytchet

Raytchet is the Otherhours repository for Raycast tools on macOS. Commands are grouped by what you want to do.

| Area | Commands | Package |
| --- | --- | --- |
| Files | **Rename Files** previews, applies, and undoes filename changes. | [Files](extensions/files/) |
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

### Rename Files

By default, Files uses your signed-in local Codex CLI. Run `codex login` once. Raycast checks your PATH, common macOS install locations and the bundled Codex CLI. The CLI runs in a temporary directory and returns a structured suggestion list.

If a signed-in CLI is unavailable, Automatic uses your **OpenAI API Key** preference or `OPENAI_API_KEY` from Raycast’s environment. API usage is billed to that key. You can also explicitly select **Codex CLI**, **OpenAI API key** or **Local Ollama** in **Rename Provider**. The form shows the selected provider before you submit. Failed previews stay on the selected provider.

Codex and OpenAI receive relative filenames, sizes and your naming instructions. Enable **Include text excerpts** on the form to also send up to 400 bytes per supported text file. The Ollama option retains its existing excerpt behavior and uses the configured local model.

Review the old and new names, then choose **Apply Reviewed Renames** in the action panel. Files applies eligible entries from that saved plan. **Saved Plans** lets you reopen an earlier review and undo completed changes while the files still match the journal. Each preview covers up to 50 files at the top level of the folder.

## Install Open Atlas

In Raycast choose **Settings → Script Commands → Add Script Directory** and select this repository's `scripts` directory. Configure either destination.

- **Hosted Atlas.** Put your full HTTPS URL on one line in `~/.config/otherhours/atlas-url`. An exported `ATLAS_URL` takes precedence when available to Raycast.
- **Local Atlas.** Install the configured Atlas launcher at `~/.local/bin/atlas`, keep an Infra checkout with `~/repos/infra/bin/atlas`, or supply its executable path in `ATLAS_LAUNCHER`. If these are absent, the script also recognizes the older Wick checkout's Atlas launcher.

## Verify and package

From the repo root, run `node --test tests/atlas.test.mjs` for the standalone script. In each extension directory, run `npm ci`, `npm test`, `npm run typecheck`, and `npm run build`. Run `npm run bundle` to produce `raytchet-files.rayext` or `raytchet-system.rayext` in that directory. GitLab CI verifies each package independently and retains its bundle.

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
