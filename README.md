# Otherhours for Raycast

Wick brings runner checks and reviewed file renames to Raycast on macOS. Open Atlas is a separate Script Command for launching your personal records dashboard.

| Command | What it does |
| --- | --- |
| Runner Status | Check the runner service, version, root disk and pending upgrades on a Debian or Ubuntu machine over SSH. |
| Runner Menu Bar | Show that same runner's state in the menu bar. Enable this optional command in Raycast to refresh every ten minutes. |
| Rename Files | Choose a folder and review filename suggestions from Ollama. Apply the saved plan or reopen it later to undo it. |
| Open Atlas | Open your hosted Atlas URL or start your existing local Atlas installation. |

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

Run Ollama locally with a downloaded model, then choose its name in Wick preferences. The default is `llama3.2`. Choose a folder and optionally enter your naming instructions. The preview sends names, sizes and up to 400 bytes from supported text files to the Ollama service on loopback. Use a locally installed model for local processing.

Review the old and new names, then choose **Apply Reviewed Renames** in the action panel. Wick applies eligible entries from that saved plan. **Saved Plans** lets you reopen an earlier review and undo completed changes while the files still match the journal. Each preview covers up to 50 files at the top level of the folder.

## Install Open Atlas

In Raycast choose **Settings → Script Commands → Add Script Directory** and select this repository's `scripts` directory. Configure either destination.

- **Hosted Atlas.** Put your full HTTPS URL on one line in `~/.config/otherhours/atlas-url`. An exported `ATLAS_URL` takes precedence when available to Raycast.
- **Local Atlas.** Install the configured Atlas launcher at `~/.local/bin/atlas`, keep an Infra checkout with `~/repos/infra/bin/atlas`, or supply its executable path in `ATLAS_LAUNCHER`. If these are absent, the script also recognizes the older Wick checkout's Atlas launcher.

## Verify and package

In `extensions/wick`, run `npm test`, `npm run typecheck` and `npm run build`. Use `npm run bundle` to produce `otherhours-wick.rayext`. GitLab CI checks the commands and retains that bundle as a job artifact.
