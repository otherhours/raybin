# Desktop Cleanup

Local browser tool for reviewing desktop images, detecting exact duplicates, requesting optional Codex CLI suggestions, and moving explicitly approved items to macOS Trash with undo support.

## Launch

Run `scripts/desktop-cleanup.sh` from Raycast, or directly:

```sh
npm ci --prefix tools/cleanup
node tools/cleanup/cleanup.mjs --background
node tools/cleanup/cleanup.mjs --check
```

## Configuration

Configured via `~/.config/raybin/raycast/config.json` (`cleanup.*`) or environment overrides:

| Key | Env override | Purpose |
| --- | --- | --- |
| `cleanup.homeDir` | `RAYBIN_CLEANUP_HOME` | Local state/reviews/journals directory (defaults to `~/.local/state/raybin/cleanup`) |
| `cleanup.codexBin` | `RAYBIN_CLEANUP_CODEX` | Path to the `codex` binary |
| `cleanup.codexModel` | `RAYBIN_CLEANUP_MODEL` | Optional Codex model override |
| `cleanup.defaultTargetDir` | — | Default folder to pre-fill on launch |
| `cleanup.port` | — | Localhost port for background reuse (default `51556`) |
| `cleanup.idleMinutes` | — | Idle shutdown timeout in minutes (default `30`) |

## Tests

```sh
npm test --prefix tools/cleanup
```
