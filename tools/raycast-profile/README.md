# Check your Raycast setup

Requires Node 22.22.2+ and Raycast for Mac 2.15.x. Configure your primary Mac in Raycast Settings, then run **Export Settings & Data** and include **Settings, Aliases & Hotkeys**. Use each export on the Mac that produced it. Raytchet combines exported overrides with local app discovery and extension manifest defaults.

```sh
./raytchet capture ~/Downloads/reference.rayconfig
./raytchet check ~/Downloads/current.rayconfig
```

Capture lists every supported enabled item, including defaults, and the shortcuts it will remember. Type `save` to approve the list or press Enter to cancel. To adjust it, change your choices in Raycast, make a new export and capture again. Review a replacement on your reference Mac. The default profile is `~/.config/raytchet/profile.json`. Copy it to another Mac and check that Mac’s own fresh export. Use `--profile PATH` on both commands to choose a different file. The profile contains item IDs (which can include paths), shortcut targets and bindings. Settings exports and import files can contain private data.

| Check | What it covers |
| --- | --- |
| Launcher | Unexpectedly enabled apps, commands, whole features and supported settings. Approved items that are disabled, outside their search scopes or missing locally. Child commands inherit the parent’s enabled state. |
| Shortcuts | Added, changed or missing macOS command hotkeys and aliases, the Raycast launcher hotkey, duplicate bindings on enabled commands and aliases on disabled commands. Older picker profiles gain a shortcut baseline on their first capture. Comparisons use exported bindings and preserve the order of multi-step shortcuts. |
| Files | The Files resolver checks Codex sign-in, the Antigravity executable, or the local Ollama daemon and selected model. For OpenAI and legacy Automatic, the check can see a key in its environment. A key kept only in Raycast requires verification there. |
| System and Open Atlas | Validates the configured runner alias format and local SSH executable. Atlas resolves its configured HTTPS destination or executable launcher in check mode. |

Dependency checks run for approved commands that are enabled on the target. They use the terminal process’s environment, which can differ from Raycast’s. The checks skip model inference, remote SSH sessions and opening Atlas. A configured hosted Atlas URL is checked locally. A fresh `check` reads the export and profile without applying settings.

| Check exit code | Meaning |
| --- | --- |
| 0 | All covered checks passed. |
| 1 | One or more differences or dependency failures. Any unverified items are also listed. |
| 2 | Invalid input, unsupported Raycast version, or checks that could not be verified when no other findings were found. |

## Optional terminal picker

Run the picker on the Mac you want to configure. New profiles start empty. Existing profiles reopen with your previous choices. Saving a profile changes only its JSON file.

```sh
node tools/raycast-profile.mjs pick
```

Type `/apps`, `/clipboard`, `/rename`, or any part of a name. Toggle rows by number, switch pages with `n` and `p`, and use `selected` to review your choices. Type `save` to keep them or `quit` to discard edits. Unknown selections from another Mac remain visible and removable.

## Preview and apply

1. Use **Export Settings & Data** in Raycast on the target Mac. Use a fresh export to avoid restoring older aliases, hotkeys or general settings. Password-protected exports are supported. The script prompts privately and protects the generated files with the same password.
2. To select registered scripts, apps in custom search scopes, and settings specific to this installation, reopen the picker with that export.
3. Preview the changes, then generate and open the settings import. Confirm it in Raycast. To inspect the generated pair without launching Raycast, use `build` in place of `apply`.

```sh
node tools/raycast-profile.mjs pick ~/Downloads/current.rayconfig
node tools/raycast-profile.mjs plan ~/Downloads/current.rayconfig
node tools/raycast-profile.mjs apply ~/Downloads/current.rayconfig
```

Each run prints its private directory. Use `node tools/raycast-profile.mjs undo "/path/to/run-directory"` to open the inverse import. Undo reflects the source export. Verify by exporting again and running `plan`. Exit codes for plan are 0 for a match, 1 for differences, and 2 for a missing selection or an error.

## What the profile controls

- **Apps** control visibility in Raycast. The picker discovers application bundles in standard and exported custom search folders, plus app entries already present in the export. App IDs are paths; home-relative paths travel across Macs.
- **Extension commands** cover installed Store and local development manifests. An extension is enabled when it has a selected command. Its other managed commands are disabled. Selecting nothing in an extension disables the parent and preserves the child choices.
- **Built-in commands** can be selected individually for static features. Features such as File Search, Quicklinks, and Contacts also generate entries dynamically. Selecting their explicit **whole feature** row allows the group with its existing per-command settings. Script Commands and Applications have individual rows for discovered files.
- **Settings** covers the displayed launcher, menu bar, gesture, and Finder-tab toggles. General settings required by the importer are copied from the source export. Appearance, credentials, network configuration and global shortcuts have no picker rows. Capture and check can compare the launcher hotkey and command bindings. The generated import manages enablement only. The output contains only the settings category. Keep the export and generated files private.
- Raycast's internal, transient, Windows-only, and nonconfigurable entries are outside the profile. This is a point-in-time configuration for **Raycast for Mac 2.15.x**. Rerun after installing apps or commands. It does not continuously enforce policy.

Copy `~/.config/raytchet/profile.json` to reuse your choices on another Mac. Each Mac needs its own export. Use `--profile PATH` to manage multiple named profiles and `--output DIRECTORY` to choose where generated import and undo files go. Missing selections block generation so a typo cannot silently disable the intended app.
