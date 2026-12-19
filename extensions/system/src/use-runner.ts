import { environment, getPreferenceValues } from "@raycast/api";
import { useEffect, useState } from "react";
import { resolveSetting } from "./config";
import { readRunner } from "./runner";

export function useRunner() {
  const host = resolveSetting(
    getPreferenceValues<{ runnerHost?: string }>().runnerHost,
    "system.runnerSshAlias",
  );
  const [report, setReport] =
    useState<Awaited<ReturnType<typeof readRunner>>>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(Boolean(host));
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!host) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    readRunner(host, environment.assetsPath, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setReport(value);
      })
      .catch((e) => {
        if (!controller.signal.aborted) {
          setReport(undefined);
          setError(e.message);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [host, attempt]);
  return {
    host,
    report,
    error,
    loading,
    refresh: () => setAttempt((n) => n + 1),
  };
}
