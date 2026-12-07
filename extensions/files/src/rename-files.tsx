import {
  Action,
  ActionPanel,
  Alert,
  Form,
  Icon,
  List,
  confirmAlert,
  environment,
  getPreferenceValues,
  openExtensionPreferences,
  showToast,
  Toast,
} from "@raycast/api";
import { resolveProvider, type Provider } from "./rename/provider";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { useEffect, useRef, useState } from "react";
import {
  defaultSettings,
  executeSaved,
  loadRecord,
  preview,
  withLock,
  type SavedPlan,
} from "./rename/plans.mjs";

const stateDir = join(environment.supportPath, "plans");
const recordName = /^[a-f0-9-]{36}\.json$/;
type FolderForm = { folder: string[]; instruction: string; excerpts?: boolean };

export default function Command() {
  const [plan, setPlan] = useState<SavedPlan>();
  const [history, setHistory] = useState<SavedPlan[]>([]);
  const [screen, setScreen] = useState<"folder" | "history" | "review">(
    "folder",
  );
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [provider, setProvider] = useState<Provider>();
  const [providerError, setProviderError] = useState("");
  useEffect(() => {
    let active = true;
    resolveProvider(getPreferenceValues())
      .then((value) => {
        if (active) setProvider(value);
      })
      .catch((error) => {
        if (active) setProviderError(error.message);
      });
    return () => {
      active = false;
    };
  }, []);
  const providerLabel =
    provider?.kind === "codex"
      ? "Codex CLI"
      : provider?.kind === "openai"
        ? "OpenAI API (" + provider.model + ")"
        : provider?.kind === "ollama"
          ? "Local Ollama (" + provider.model + ")"
          : "";
  async function run(work: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      await work();
    } catch (e) {
      await showToast({
        style: Toast.Style.Failure,
        title: "Rename Files",
        message: e instanceof Error ? e.message : String(e),
      });
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function readHistory() {
    const records = await withLock(stateDir, async () => {
      const files = (await readdir(stateDir)).filter((name) =>
        recordName.test(name),
      );
      return files.map((name) => loadRecord(stateDir, name.slice(0, -5)));
    });
    setHistory(records.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
  }
  useEffect(() => {
    void run(readHistory);
  }, []);

  async function create(values: FolderForm) {
    const folder = values.folder?.[0];
    if (!folder) {
      await showToast(Toast.Style.Failure, "Choose a folder");
      return;
    }
    if (!provider) {
      await showToast(
        Toast.Style.Failure,
        providerError || "Checking available providers…",
      );
      return;
    }
    await run(async () => {
      const settings = {
        ...defaultSettings,
        model:
          provider.kind === "ollama" ? provider.model : defaultSettings.model,
        prompt: values.instruction.trim() || defaultSettings.prompt,
      };
      const saved = await withLock(stateDir, () =>
        preview(folder, stateDir, {
          settings,
          provider,
          includeExcerpts:
            provider.kind === "ollama" || values.excerpts === true,
        }),
      );
      setPlan(saved);
      setScreen("review");
      await readHistory();
    });
  }

  async function change(operation: "apply" | "undo") {
    if (!plan) return;
    await run(async () => {
      const title =
        operation === "apply"
          ? "Apply " + plan.eligible + " reviewed changes?"
          : "Restore the original filenames?";
      if (
        !(await confirmAlert({
          title,
          message: plan.folder,
          primaryAction: {
            title: operation === "apply" ? "Apply" : "Undo",
            style: Alert.ActionStyle.Destructive,
          },
        }))
      )
        return;
      try {
        setPlan(
          await withLock(stateDir, () =>
            executeSaved(operation, plan.id, stateDir),
          ),
        );
      } finally {
        setPlan(await withLock(stateDir, () => loadRecord(stateDir, plan.id)));
        await readHistory();
      }
    });
  }

  const historyAction = (
    <Action
      title="Saved Plans"
      icon={Icon.Clock}
      onAction={() =>
        run(async () => {
          await readHistory();
          setScreen("history");
        })
      }
    />
  );
  const newAction = (
    <Action
      title="Choose Another Folder"
      icon={Icon.Folder}
      onAction={() => setScreen("folder")}
    />
  );
  if (screen === "history")
    return (
      <List isLoading={busy} navigationTitle="Saved Rename Plans">
        {history.map((record) => (
          <List.Item
            key={record.id}
            title={record.folder}
            subtitle={new Date(record.updatedAt).toLocaleString()}
            accessories={[{ text: record.state }]}
            actions={
              <ActionPanel>
                <Action
                  title="Review Plan"
                  onAction={() => {
                    setPlan(record);
                    setScreen("review");
                  }}
                />
                {newAction}
              </ActionPanel>
            }
          />
        ))}
        <List.EmptyView
          title="No saved plans"
          actions={<ActionPanel>{newAction}</ActionPanel>}
        />
      </List>
    );

  if (screen === "review" && plan) {
    const actions = (
      <ActionPanel>
        {plan.canApply && (
          <Action
            title="Apply Reviewed Renames"
            onAction={() => change("apply")}
          />
        )}
        {plan.canUndo && (
          <Action title="Undo This Plan" onAction={() => change("undo")} />
        )}
        {newAction}
        {historyAction}
      </ActionPanel>
    );
    return (
      <List
        isLoading={busy}
        navigationTitle="Review Renames"
        searchBarPlaceholder="Filter filenames"
      >
        <List.Section title={plan.folder} subtitle={plan.state}>
          {plan.items.map((item, i) => (
            <List.Item
              key={i}
              title={item.from}
              subtitle={item.to}
              accessories={[
                {
                  text: item.status === "ok" ? undefined : item.status,
                  tooltip: item.message || item.reason,
                },
              ]}
              actions={actions}
            />
          ))}
        </List.Section>
        <List.EmptyView
          title="No filename changes"
          description={plan.message}
          actions={actions}
        />
      </List>
    );
  }

  return (
    <Form
      isLoading={busy}
      navigationTitle="Rename Files"
      actions={
        <ActionPanel>
          {provider && (
            <Action.SubmitForm title="Preview Renames" onSubmit={create} />
          )}
          <Action
            title="Configure Rename Provider"
            icon={Icon.Gear}
            onAction={openExtensionPreferences}
          />
          {historyAction}
          <Action.ShowInFinder title="Show Plans Folder in Finder" path={stateDir} />
        </ActionPanel>
      }
    >
      <Form.FilePicker
        id="folder"
        title="Folder"
        canChooseDirectories
        canChooseFiles={false}
        allowMultipleSelection={false}
      />
      <Form.TextArea
        id="instruction"
        title="Instructions"
        placeholder={defaultSettings.prompt}
      />
      {provider && provider.kind !== "ollama" && (
        <Form.Checkbox
          id="excerpts"
          label="Include up to 400 bytes from each supported text file"
          defaultValue={false}
        />
      )}
      <Form.Description
        text={
          provider
            ? `Preview with ${providerLabel}. ${provider.kind === "ollama" ? "The local model receives filenames, sizes and short text excerpts." : "Filenames, sizes and your instructions are sent for model processing. Text excerpts are optional."} Up to 50 files. Review the suggested names before applying.`
            : providerError || "Checking available providers…"
        }
      />
    </Form>
  );
}
