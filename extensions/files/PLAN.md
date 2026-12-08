# Files extension roadmap

Choose an LLM provider once in Raycast’s Files preferences. Start with Codex CLI. Each Files command uses the selected provider to interpret the request. The extension owns file selection, validation, review, and every filesystem change.

## What exists today

Rename Files handles one folder and up to 50 top-level files per preview. It already saves suggestions, checks file identity, detects conflicts, journals applied changes, and supports undo. The review screen applies all eligible rows together. The folder walker already supports recursion internally.

Provider selection exists but is specific to renaming. The manifest defaults to Automatic, which can select the OpenAI API key if Codex is unavailable. The provider module owns the rename schema. The proposal builder branches on the provider, the UI branches again for labeling and excerpts, and the plan settings validate an Ollama host and model even for Codex.

## 1. Make the provider a Files preference

Use **LLM Provider** for the extension-wide dropdown. Default new installs to **Codex CLI**. Keep each provider’s model preference independent so switching back restores the previous choice. Show the active provider, model or “CLI default”, file count, and content scope before submission.

| Choice | Implementation |
| --- | --- |
| Codex CLI | Reuse signed-in binary discovery and the existing ephemeral, restricted `codex exec` call. Accept an optional model override. A blank value uses the model selected by that invocation of Codex. |
| Antigravity CLI (Gemini) | Use the installed `agy` executable and its own sign-in. Use headless print mode, a task schema, an explicit timeout, and a restricted per-run tool policy. Check the CLI status and validate the response inside the JSON envelope. Google identifies Antigravity as the successor to Gemini CLI. Treat legacy `gemini` as an independent compatibility adapter if a second Mac still needs it. |
| Local Ollama | Reuse the existing loopback chat client and the configured installed local model. Pass the task schema in the API’s `format` field. Check daemon availability and model presence separately so the UI can explain which needs attention. |
| OpenAI API key | Preserve the existing opt-in adapter, stored key and model. An explicitly selected provider failure stays on that provider. |

Preserve the existing preference key where practical so explicit Codex, Ollama, and API selections survive an upgrade. If a stored Automatic choice is distinguishable, preserve it as “Automatic (legacy)” with its existing behavior stated in settings. Check how Raycast exposes saved versus default values on upgrade. If the old default cannot be distinguished, disclose the change to Codex and the explicit API option in the upgrade notes.

Move provider resolution and execution from `src/rename/provider.ts` into `src/providers/`. Each adapter exposes a display label, availability check, and one method to generate structured output given instructions, input, schema, optional model, and cancellation signal. Keep the rename schema and domain validation with the rename command. CLI adapters use a temporary working directory and fixed arguments. Only the reviewed input goes to the model. Verify that personal CLI settings, tools, and extensions cannot grant broader file access. Keep credentials in the native CLI or existing password preference.

**Done when** switching the dropdown changes the next preview, a missing CLI gives a provider-specific recovery action, and an existing saved plan can still be applied or undone with the provider offline. Ship the extraction with Codex, Ollama, and the existing API adapter first. Add Antigravity in a separate merge request.

## 2. Make Rename Files useful from Finder

Support selected Finder files in one folder as the first entry point, with the current folder picker available when selection is empty or unsuitable. For example, select four receipts, invoke Rename Files with a hotkey, and choose a saved instruction such as “Date – Merchant – Document Type.” Show how much evidence the model has. Unknown dates and merchants should be left out.

- Start with filenames and sizes. Offer the existing bounded text excerpts explicitly for every provider, including Ollama. Display which file types can contribute text. Scanned PDFs and screenshots need their own extraction step later.
- In review, show old name, new name, and reason. Add actions to edit a name, skip a row, and apply the selected rows. Recompute conflicts across the whole edited selection and save the exact revision being applied. Keep extension preservation and identity checks in the executor.
- Make frequently reused instructions available as named presets. Surface folder recursion as an explicit option with a visible file cap and count of omitted files. Keep Finder file selections limited to what the user selected.

**Done when** one hotkey can rename three of four selected files, including one manually edited suggestion, and Undo restores exactly those three changes after Raycast restarts.

## 3. Add Organize Folder as the second command

Start with a concrete workflow: select Downloads, choose the allowed destinations such as Receipts, Installers, and Reference, then review suggested moves. Give the model an ID for each file and each destination. It returns a file ID, a destination ID, and a reason. Files resolves the paths locally. Allow files to stay where they are.

Use the same provider and review components. Introduce a distinct move operation and a versioned plan reader that still understands every version 1 rename record. Ship moves within one chosen root and volume, into existing folders. Recheck resolved parents and file identities at apply time, handle occupied destinations and symlinks, and record each completed move for recovery and undo.

**Done when** a mixed Downloads folder can be sorted, a destination collision is visible before apply, and an interrupted batch can be reopened and undone without overwriting newer files.

## 4. Add content-aware workflows

Add **Summarize Selected Files** for text and Markdown. Show a short summary per file with its source name and a Copy action. Build one local extraction layer with per-file and total byte limits, explicit content scope, cancellation, and a clear “could not read” state. Reuse that layer for content-based names. Add PDF text extraction next, followed by local OCR for scans and screenshots if those are common inputs.

An example end state is selecting three PDFs, seeing which yielded readable text, and previewing names based on document dates and titles. Preview must distinguish an unreadable scan from a document that contains no date.

## Verification for each release

Run the existing Files tests, typecheck, and build. Exercise adapter contracts with canned results for valid output, malformed output, timeout, and cancellation. Run one deliberate smoke preview with synthetic filenames per supported provider on macOS, including from Raycast’s environment. Verify schema handling and tool restrictions before advertising an adapter. Keep live provider calls outside routine CI. For filesystem changes, cover stale input, collisions, partial completion, undo, and opening a pre-upgrade plan. Check the full Finder-to-review flow in Raycast.

## Provider references

- [Google’s Gemini CLI migration notice](https://geminicli.com/)
- [Antigravity CLI headless mode and permissions](https://antigravity.google/docs/cli/headless/)
- [Ollama structured outputs](https://docs.ollama.com/capabilities/structured-outputs)
