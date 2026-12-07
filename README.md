# Raytchet

Raytchet is the Otherhours repository for Raycast tools on macOS. It contains two things you can install independently.

- **Wick** is the Raycast extension in [`extensions/wick/`](extensions/wick/). Its [package manifest](extensions/wick/package.json) defines the three commands listed below, and [`src/`](extensions/wick/src/) contains their implementations. Run Wick’s npm commands from `extensions/wick/`.
- **Open Atlas** is a standalone [Raycast Script Command](scripts/open-atlas.sh) that launches your personal records dashboard. Add the `scripts/` directory to Raycast to use it.

## Wick commands

| Command | What it does |
| --- | --- |
| Runner Status | Check the runner service, version, root disk and pending upgrades on a Debian or Ubuntu machine over SSH. |
| Runner Menu Bar | Show that same runner's state in the menu bar. Enable this optional command in Raycast to refresh every ten minutes. |
| Rename Files | Choose a folder and review filename suggestions from Codex, OpenAI or Ollama. Apply the saved plan or reopen it later to undo it. |

## Install Wick

With Raycast v2 running and Node 22.22.2 or newer installed, run these commands from the repository root.

```sh
cd extensions/wick
npm ci
npm run dev
```

Search for **Runner Status** or **Rename Files** in Raycast. The development command imports Wick and watches your changes. You can stop the watcher after importing. Pull updates from GitLab and run the development command again to rebuild.

### Runner Status

Set **Runner SSH Alias** in Wick's extension preferences. Use an alias already configured in your SSH config that connects non-interactively with a known host key. The check uses the current APT package lists and displays an unavailable count if the query fails. It runs on demand unless you enable **Runner Menu Bar**.

### Rename Files

By default, Wick uses your signed-in local Codex CLI. Run `codex login` once. Raycast checks your PATH, common macOS install locations and the bundled Codex CLI. The CLI runs in a temporary directory and returns a structured suggestion list.

If a signed-in CLI is unavailable, Automatic uses your **OpenAI API Key** preference or `OPENAI_API_KEY` from Raycast’s environment. API usage is billed to that key. You can also explicitly select **Codex CLI**, **OpenAI API key** or **Local Ollama** in **Rename Provider**. The form shows the selected provider before you submit. Failed previews stay on the selected provider.

Codex and OpenAI receive relative filenames, sizes and your naming instructions. Enable **Include text excerpts** on the form to also send up to 400 bytes per supported text file. The Ollama option retains its existing excerpt behavior and uses the configured local model.

Review the old and new names, then choose **Apply Reviewed Renames** in the action panel. Wick applies eligible entries from that saved plan. **Saved Plans** lets you reopen an earlier review and undo completed changes while the files still match the journal. Each preview covers up to 50 files at the top level of the folder.

## Install Open Atlas

In Raycast choose **Settings → Script Commands → Add Script Directory** and select this repository's `scripts` directory. Configure either destination.

- **Hosted Atlas.** Put your full HTTPS URL on one line in `~/.config/otherhours/atlas-url`. An exported `ATLAS_URL` takes precedence when available to Raycast.
- **Local Atlas.** Install the configured Atlas launcher at `~/.local/bin/atlas`, keep an Infra checkout with `~/repos/infra/bin/atlas`, or supply its executable path in `ATLAS_LAUNCHER`. If these are absent, the script also recognizes the older Wick checkout's Atlas launcher.

## Verify and package

In `extensions/wick`, run `npm test`, `npm run typecheck` and `npm run build`. Use `npm run bundle` to produce `otherhours-wick.rayext`. GitLab CI checks the commands and retains that bundle as a job artifact.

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

The inventory covers files on disk. Command enablement, registered Script Command directories, aliases, hotkeys, and preference values are outside its scope. To transfer Store extensions and shortcuts, run **Export Settings & Data** on the reference Mac and **Import Settings & Data** on the other. Select the categories you want. For Wick and Open Atlas, follow the installation steps above on each Mac. [Raycast import and export guide](https://manual.raycast.com/import-export)
