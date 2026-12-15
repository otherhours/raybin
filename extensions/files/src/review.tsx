import {
  Action,
  ActionPanel,
  Alert,
  confirmAlert,
  Form,
  List,
  useNavigation,
} from "@raycast/api";
import { basename, dirname } from "node:path";
import { useEffect, useState } from "react";
import { stateDir, useFilesCommand } from "./command";
import {
  executeSaved,
  loadHistory,
  loadRecord,
  reviseRow,
  withLock,
  type SavedPlan,
} from "./rename/plans.mjs";

export function History({ kind }: { kind: "rename" | "move" }) {
  const [records, setRecords] = useState<SavedPlan[]>([]);
  const [unavailable, setUnavailable] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const retry = (
    <ActionPanel>
      <Action title="Retry Loading Plans" onAction={() => setRefresh((i) => i + 1)} />
    </ActionPanel>
  );
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    setRecords([]);
    setUnavailable([]);
    loadHistory(stateDir, kind)
      .then((history) => {
        if (!active) return;
        setRecords(history.records);
        setUnavailable(history.unavailable);
      })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : "Could not load saved plans.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [kind, refresh]);
  return (
    <List navigationTitle="Saved Plans" isLoading={loading}>
      <List.EmptyView
        title={loading ? "Loading saved plans…" : error || "No saved plans"}
        actions={error ? retry : undefined}
      />
      {unavailable.length > 0 && (
        <List.Section title={`Unavailable plans (${unavailable.length})`}>
          {unavailable.map((id) => (
            <List.Item
              key={id}
              title="Could not confirm plan state"
              subtitle={id}
              actions={retry}
            />
          ))}
        </List.Section>
      )}
      {records.map((r) => (
        <List.Item
          key={r.id}
          title={r.folder}
          subtitle={new Date(r.updatedAt).toLocaleString()}
          accessories={[{ text: r.state }]}
          actions={
            <ActionPanel>
              <Action.Push
                title="Review Plan"
                target={
                  <Review
                    initial={r}
                    onChange={() => setRefresh((i) => i + 1)}
                  />
                }
              />
            </ActionPanel>
          }
        />
      ))}
    </List>
  );
}

function EditPath({
  name,
  folder,
  save,
}: {
  name: string;
  folder?: boolean;
  save: (name: string) => Promise<boolean>;
}) {
  const { pop } = useNavigation();
  return (
    <Form
      actions={
        <ActionPanel>
          <Action.SubmitForm
            title={folder ? "Save Destination" : "Save Name"}
            onSubmit={async ({ name }: { name: string }) => {
              if (await save(name)) pop();
            }}
          />
        </ActionPanel>
      }
    >
      <Form.TextField
        id="name"
        title={folder ? "Destination Folder" : "Filename"}
        defaultValue={folder ? dirname(name) : basename(name)}
        autoFocus
      />
      {folder && (
        <Form.Description
          text={`Enter a relative folder such as Finance/Receipts. The file keeps its name, ${basename(name)}.`}
        />
      )}
    </Form>
  );
}

function sections(plan: SavedPlan) {
  if (!plan.layout)
    return [{ title: plan.folder, subtitle: plan.state, items: plan.items }];
  const groups = new Map<string, SavedPlan["items"]>();
  for (const item of plan.items) {
    const destination = dirname(item.to);
    const group = groups.get(destination) ?? [];
    group.push(item);
    groups.set(destination, group);
  }
  return [...groups]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([title, items]) => {
      const count = items.filter((item) => item.status === "ok").length;
      const target = plan.layout?.create.includes(title)
        ? "New folder"
        : "Existing folder";
      return {
        title,
        items,
        subtitle:
          plan.state !== "preview" ? plan.state : count ? target : "No moves",
      };
    });
}

export function Review({
  initial,
  onChange,
}: {
  initial: SavedPlan;
  onChange?: () => void;
}) {
  const [plan, setPlan] = useState(initial);
  const { run, busy } = useFilesCommand("Review Plan", false);
  const newFolders = plan.layout?.create ?? [];
  const layoutSummary =
    plan.state === "preview"
      ? `${plan.eligible} moves · ${newFolders.length} new folders`
      : `${plan.state} · ${plan.applied} moved`;
  async function change(operation: "apply" | "undo") {
    await run(async () => {
      const message = [plan.folder];
      if (operation === "apply" && newFolders.length) {
        message.push(
          "",
          `Create ${newFolders.length} new folder${newFolders.length === 1 ? "" : "s"}`,
          ...newFolders.slice(0, 8),
        );
        if (newFolders.length > 8)
          message.push(
            `… and ${newFolders.length - 8} more in the reviewed layout`,
          );
      }
      if (
        !(await confirmAlert({
          title:
            operation === "apply"
              ? "Apply " + plan.eligible + " reviewed changes?"
              : "Undo these changes?",
          message: message.join("\n"),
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
            executeSaved(operation, plan.id, stateDir, plan.revision),
          ),
        );
      } finally {
        setPlan(await withLock(stateDir, () => loadRecord(stateDir, plan.id)));
        onChange?.();
      }
    });
  }
  async function edit(
    from: string,
    values: { name?: string; destination?: string; included?: boolean },
  ) {
    let saved = false;
    await run(async () => {
      setPlan(
        await withLock(stateDir, () =>
          reviseRow(stateDir, plan.id, plan.revision!, from, values),
        ),
      );
      saved = true;
      onChange?.();
    });
    return saved;
  }
  const editable =
    plan.version === 2 && plan.state === "preview" && !plan.recovered;
  const actions = (
    <>
      {plan.canApply && (
        <Action
          title={"Apply " + plan.eligible + " Reviewed Changes"}
          onAction={() => change("apply")}
        />
      )}
      {plan.canUndo && (
        <Action title="Undo This Plan" onAction={() => change("undo")} />
      )}
    </>
  );
  return (
    <List
      isShowingDetail
      isLoading={busy}
      navigationTitle={
        plan.layout
          ? `Review Layout · ${basename(plan.folder)} · ${layoutSummary}`
          : plan.kind === "move"
            ? "Review Moves"
            : "Review Renames"
      }
    >
      {sections(plan).map((section) => (
        <List.Section
          key={section.title}
          title={section.title}
          subtitle={section.subtitle}
        >
          {section.items.map((item) => (
            <List.Item
              key={item.from}
              title={item.from}
              subtitle={plan.layout ? undefined : item.to}
              detail={
                <List.Item.Detail
                  metadata={
                    <List.Item.Detail.Metadata>
                      <List.Item.Detail.Metadata.Label
                        title="Original"
                        text={item.from}
                      />
                      <List.Item.Detail.Metadata.Label
                        title={plan.layout ? "Destination" : "Proposed"}
                        text={item.to}
                      />
                      {editable &&
                        item.status === "ok" &&
                        newFolders
                          .filter((dir) => item.to.startsWith(dir + "/"))
                          .map((dir) => (
                            <List.Item.Detail.Metadata.Label
                              key={dir}
                              title="Create Folder"
                              text={dir}
                            />
                          ))}
                      <List.Item.Detail.Metadata.Label
                        title="Reason"
                        text={item.reason || "Manually reviewed"}
                      />
                      <List.Item.Detail.Metadata.Label
                        title="Status"
                        text={item.message || item.status}
                      />
                    </List.Item.Detail.Metadata>
                  }
                />
              }
              accessories={[
                {
                  text: item.status === "ok" ? undefined : item.status,
                  tooltip: item.message || item.reason,
                },
              ]}
              actions={
                <ActionPanel>
                  {actions}
                  {editable && (
                    <Action
                      title={item.excluded ? "Include File" : "Skip File"}
                      onAction={() =>
                        edit(item.from, { included: !!item.excluded }).then(
                          () => {},
                        )
                      }
                    />
                  )}
                  {editable && plan.kind === "rename" && (
                    <Action.Push
                      title="Edit Filename"
                      target={
                        <EditPath
                          name={item.to}
                          save={(name) => edit(item.from, { name })}
                        />
                      }
                    />
                  )}
                  {editable && plan.layout && (
                    <Action.Push
                      title="Edit Destination"
                      target={
                        <EditPath
                          folder
                          name={item.to}
                          save={(destination) =>
                            edit(item.from, { destination })
                          }
                        />
                      }
                    />
                  )}
                  <Action.ShowInFinder path={plan.folder} />
                </ActionPanel>
              }
            />
          ))}
        </List.Section>
      ))}
      {!!plan.unreadable?.length && (
        <List.Section title="Content unavailable">
          {plan.unreadable.map((row) => (
            <List.Item key={row.name} title={row.name} subtitle={row.issue} />
          ))}
        </List.Section>
      )}
      <List.EmptyView title="No changes suggested" description={plan.message} />
    </List>
  );
}
