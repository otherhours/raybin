import { Action, ActionPanel, Form, List } from "@raycast/api";
import { basename } from "node:path";
import { useEffect, useState } from "react";
import { documentHelper, finderSelection, useFilesCommand } from "./command";
import { maxSummaryFiles, summarize, type Summary } from "./summaries";

export default function Summarize() {
  const task = useFilesCommand("Summarize Selected Files");
  const [files, setFiles] = useState<string[]>([]);
  const [results, setResults] = useState<Summary[]>();
  useEffect(() => {
    let active = true;
    finderSelection()
      .then((items) => {
        if (active && items.every((i) => i.info.isFile()))
          setFiles(items.map((i) => i.path));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  if (results)
    return (
      <List navigationTitle="File Summaries" isShowingDetail>
        {results.map((row) => (
          <List.Item
            key={row.path}
            title={basename(row.path)}
            subtitle={row.issue}
            detail={
              <List.Item.Detail
                markdown={(row.text || row.issue || "").replace(
                  /[\\`*_{}\[\]()<>#+.!|~-]/g,
                  "\\$&",
                )}
                metadata={
                  <List.Item.Detail.Metadata>
                    <List.Item.Detail.Metadata.Label
                      title="Source"
                      text={row.path}
                    />
                  </List.Item.Detail.Metadata>
                }
              />
            }
            actions={
              <ActionPanel>
                {row.text && (
                  <Action.CopyToClipboard
                    title="Copy Summary"
                    content={row.text}
                  />
                )}
                <Action
                  title="Choose Files"
                  onAction={() => setResults(undefined)}
                />
                <Action.ShowInFinder path={row.path} />
              </ActionPanel>
            }
          />
        ))}
      </List>
    );
  const valid = files.length > 0 && files.length <= maxSummaryFiles;
  return (
    <Form
      navigationTitle="Summarize Selected Files"
      isLoading={task.busy}
      actions={
        <ActionPanel>
          {valid && task.provider && !task.busy && (
            <Action.SubmitForm
              title="Summarize Files"
              onSubmit={() =>
                task.run(async (signal) => {
                  const rows = await summarize(
                    files,
                    task.provider!,
                    documentHelper,
                    signal,
                  );
                  if (!signal.aborted) setResults(rows);
                })
              }
            />
          )}
          {task.actions}
        </ActionPanel>
      }
    >
      <Form.FilePicker
        id="files"
        title="Files"
        canChooseDirectories={false}
        canChooseFiles
        allowMultipleSelection
        value={files}
        onChange={setFiles}
      />
      <Form.Description title="Provider" text={task.status} />
      <Form.Description
        title="Content"
        text={
          files.length +
          " files selected (maximum 20). Sends names and extracted text, up to 8 KiB per file and 64 KiB total. PDFs use the first three pages. Images and scanned pages use local OCR."
        }
      />
    </Form>
  );
}
