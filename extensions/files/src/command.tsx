import {
  Action,
  environment,
  getPreferenceValues,
  getSelectedFinderItems,
  openExtensionPreferences,
  showToast,
  Toast,
} from "@raycast/api";
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { useEffect, useRef, useState } from "react";
import { providerLabel, resolveProvider, type Provider } from "./providers";

export const documentHelper = join(environment.assetsPath, "read-document.js");
export const stateDir = join(environment.supportPath, "plans");

export function useFilesCommand(title: string, needsProvider = true) {
  const [provider, setProvider] = useState<Provider>();
  const [status, setStatus] = useState("Checking provider…");
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | undefined>(undefined);
  useEffect(() => {
    let active = true;
    if (needsProvider)
      resolveProvider(getPreferenceValues())
        .then((p) => {
          if (active) {
            setProvider(p);
            setStatus(providerLabel(p));
          }
        })
        .catch((e) => {
          if (active) setStatus(e.message);
        });
    return () => {
      active = false;
      request.current?.abort();
    };
  }, [needsProvider]);
  async function run(fn: (signal: AbortSignal) => Promise<void>) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    try {
      await fn(controller.signal);
    } catch (e) {
      if (!controller.signal.aborted)
        await showToast(
          Toast.Style.Failure,
          title,
          e instanceof Error ? e.message : "Operation failed",
        );
    } finally {
      request.current = undefined;
      setBusy(false);
    }
  }
  return {
    provider,
    status,
    busy,
    run,
    actions: (
      <>
        {busy && (
          <Action title="Cancel" onAction={() => request.current?.abort()} />
        )}
        <Action
          title="Configure LLM Provider"
          onAction={openExtensionPreferences}
        />
      </>
    ),
  };
}

export async function finderSelection() {
  const items = await getSelectedFinderItems();
  return Promise.all(
    items.map(async ({ path }) => ({ path, info: await lstat(path) })),
  );
}
