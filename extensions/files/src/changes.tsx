import {
  Action,
  ActionPanel,
  Form,
  LocalStorage,
  showToast,
  Toast,
  useNavigation,
} from "@raycast/api";
import { readdir } from "node:fs/promises";
import { basename, dirname } from "node:path";
import { useEffect, useState } from "react";
import {
  documentHelper,
  finderSelection,
  stateDir,
  useFilesCommand,
} from "./command";
import { History, Review } from "./review";
import { scanFiles } from "./rename/walk";
import {
  defaultSettings,
  preview,
  safeFolder,
  withLock,
} from "./rename/plans.mjs";

type Preset = { name: string; instruction: string };
const initialPresets = [
  { name: "Readable filenames", instruction: defaultSettings.prompt },
  {
    name: "Receipts",
    instruction:
      "Use Date – Merchant – Document Type. Omit unknown fields and keep the extension.",
  },
];
const defaultMove =
  "Sort these files into the chosen folders according to their purpose.";
function SavePreset({
  instruction,
  onSave,
}: {
  instruction: string;
  onSave: (name: string) => Promise<void>;
}) {
  const { pop } = useNavigation();
  return (
    <Form
      actions={
        <ActionPanel>
          <Action.SubmitForm
            title="Save Preset"
            onSubmit={async ({ name }: { name: string }) => {
              if (!name.trim()) {
                await showToast(Toast.Style.Failure, "Enter a preset name");
                return;
              }
              await onSave(name.trim());
              pop();
            }}
          />
        </ActionPanel>
      }
    >
      <Form.TextField id="name" title="Preset Name" />
      <Form.Description text={instruction} />
    </Form>
  );
}

export function Changes({ kind }: { kind: "rename" | "move" }) {
  const move = kind === "move";
  const title = move ? "Organize Folder" : "Rename Files";
  const task = useFilesCommand(title);
  const { push } = useNavigation();
  const [folder, setFolder] = useState<string[]>([]);
  const [selected, setSelected] = useState<string[]>();
  const [recursive, setRecursive] = useState(false);
  const [limit, setLimit] = useState("50");
  const [choices, setChoices] = useState<string[]>([]);
  const [destinations, setDestinations] = useState<string[]>([]);
  const [excerpts, setExcerpts] = useState(false);
  const [inventory, setInventory] = useState<{
    key: string;
    files: string[];
    omitted: number;
  }>();
  const [error, setError] = useState("");
  const [instruction, setInstruction] = useState(
    move ? defaultMove : defaultSettings.prompt,
  );
  const [presets, setPresets] = useState<Preset[]>(initialPresets);
  const [refresh, setRefresh] = useState(0);
  const root = folder[0];
  const key = JSON.stringify([root, selected, recursive, limit, refresh]);
  useEffect(() => {
    let active = true;
    finderSelection()
      .then((items) => {
        if (!active || !items.length) return;
        if (items.length === 1 && items[0].info.isDirectory())
          setFolder([items[0].path]);
        else if (
          !move &&
          items.every(
            (i) =>
              i.info.isFile() && dirname(i.path) === dirname(items[0].path),
          )
        ) {
          setSelected(items.map((i) => basename(i.path)));
          setFolder([dirname(items[0].path)]);
        }
      })
      .catch(() => {});
    LocalStorage.getItem<string>("renamePresets")
      .then((value) => {
        if (active && value) setPresets(JSON.parse(value));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [move]);
  useEffect(() => {
    const controller = new AbortController();
    setInventory(undefined);
    setError("");
    if (!root) return;
    Promise.resolve()
      .then(() =>
        scanFiles({
          folderPath: safeFolder(root),
          selected,
          recursive,
          maxFiles: Number(limit),
          signal: controller.signal,
        }),
      )
      .then(({ files, omitted }) => {
        if (!controller.signal.aborted)
          setInventory({ key, files: files.map((f) => f.relative), omitted });
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [key]);
  useEffect(() => {
    let active = true;
    setDestinations([]);
    setChoices([]);
    if (move && root)
      readdir(root, { withFileTypes: true })
        .then((entries) => {
          if (active)
            setChoices(
              entries
                .filter(
                  (e) =>
                    e.isDirectory() &&
                    !e.name.startsWith(".") &&
                    !/\.(app|bundle|photoslibrary)$/i.test(e.name),
                )
                .map((e) => e.name)
                .sort(),
            );
        })
        .catch((e) => {
          if (active) setError(e.message);
        });
    return () => {
      active = false;
    };
  }, [move, root, refresh]);
  const ready =
    !!task.provider &&
    inventory?.key === key &&
    !!inventory.files.length &&
    (!move || !!destinations.length);
  async function submit() {
    if (!ready || !task.provider || !inventory) return;
    const provider = task.provider;
    await task.run(async (signal) => {
      const saved = await withLock(stateDir, () =>
        preview(root, stateDir, {
          kind,
          provider,
          selected,
          expectedFiles: inventory.files,
          settings: {
            ...defaultSettings,
            recursive,
            maxFiles: Number(limit),
            prompt:
              instruction.trim() ||
              (move ? defaultMove : defaultSettings.prompt),
          },
          destinations,
          includeExcerpts: excerpts,
          helper: documentHelper,
          signal,
        }),
      );
      if (!signal.aborted) push(<Review initial={saved} />);
    });
  }
  return (
    <Form
      navigationTitle={title}
      isLoading={task.busy}
      actions={
        <ActionPanel>
          {ready && !task.busy && (
            <Action.SubmitForm
              title={move ? "Preview Moves" : "Preview Renames"}
              onSubmit={submit}
            />
          )}
          <Action.Push title="Saved Plans" target={<History kind={kind} />} />
          {selected && (
            <Action
              title="Choose a Folder Instead"
              onAction={() => {
                setSelected(undefined);
                setFolder([]);
              }}
            />
          )}
          {!move && instruction.trim() && (
            <Action.Push
              title="Save Instruction as Preset"
              target={
                <SavePreset
                  instruction={instruction}
                  onSave={async (name) => {
                    const updated = [
                      ...presets.filter((p) => p.name !== name),
                      { name, instruction },
                    ];
                    await LocalStorage.setItem(
                      "renamePresets",
                      JSON.stringify(updated),
                    );
                    setPresets(updated);
                  }}
                />
              }
            />
          )}
          <Action
            title="Refresh File List"
            onAction={() => setRefresh((v) => v + 1)}
          />
          {task.actions}
          <Action.ShowInFinder
            title="Show Plans Folder in Finder"
            path={stateDir}
          />
        </ActionPanel>
      }
    >
      {selected ? (
        <Form.Description title="Finder Selection" text={selected.join(", ")} />
      ) : (
        <Form.FilePicker
          id="folder"
          title="Folder"
          value={folder}
          onChange={setFolder}
          canChooseDirectories
          canChooseFiles={false}
          allowMultipleSelection={false}
        />
      )}
      {!move && !selected && (
        <Form.Checkbox
          id="recursive"
          label="Include subfolders"
          value={recursive}
          onChange={setRecursive}
        />
      )}
      <Form.Dropdown
        id="limit"
        title="File Limit"
        value={limit}
        onChange={setLimit}
      >
        {["25", "50", "100", "200"].map((n) => (
          <Form.Dropdown.Item key={n} value={n} title={n} />
        ))}
      </Form.Dropdown>
      {move && (
        <Form.TagPicker
          id="destinations"
          title="Allowed Folders"
          value={destinations}
          onChange={setDestinations}
        >
          {choices.map((n) => (
            <Form.TagPicker.Item key={n} value={n} title={n} />
          ))}
        </Form.TagPicker>
      )}
      {move && root && !choices.length && (
        <Form.Description text="Create destination folders inside the selected folder, then refresh the file list." />
      )}
      {!move && (
        <Form.Dropdown
          id="preset"
          title="Preset"
          value={presets.find((p) => p.instruction === instruction)?.name || ""}
          onChange={(name) => {
            const p = presets.find((p) => p.name === name);
            if (p) setInstruction(p.instruction);
          }}
        >
          <Form.Dropdown.Item title="Custom" value="" />
          {presets.map((p) => (
            <Form.Dropdown.Item key={p.name} title={p.name} value={p.name} />
          ))}
        </Form.Dropdown>
      )}
      <Form.TextArea
        id="instruction"
        title="Instructions"
        value={instruction}
        onChange={setInstruction}
      />
      <Form.Checkbox
        id="excerpts"
        label="Include short text excerpts (text, PDF, image OCR)"
        value={excerpts}
        onChange={setExcerpts}
      />
      <Form.Description
        title="Preview"
        text={[
          task.status,
          error ||
            (inventory
              ? inventory.files.length +
                " files · " +
                inventory.omitted +
                " omitted"
              : root
                ? "Reading file list…"
                : "Choose a folder"),
          excerpts
            ? "Names, sizes and up to 400 bytes of text per file"
            : "Names and sizes only",
        ].join("\n")}
      />
    </Form>
  );
}
