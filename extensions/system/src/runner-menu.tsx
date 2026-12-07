import {
  Icon,
  LaunchType,
  MenuBarExtra,
  launchCommand,
  openExtensionPreferences,
} from "@raycast/api";
import { useRunner } from "./use-runner";

export default function Command() {
  const { host, report, error, loading, refresh } = useRunner();
  const state =
    report?.state || (error ? "unreachable" : host ? "checking" : "setup");
  return (
    <MenuBarExtra
      icon={Icon.Terminal}
      title={state}
      tooltip={host || "Runner status"}
      isLoading={loading}
    >
      {report && (
        <MenuBarExtra.Item title={report.hostname + " · " + report.disk} />
      )}
      {error && <MenuBarExtra.Item title="Runner check failed" />}
      <MenuBarExtra.Item
        title="Open Runner Status"
        onAction={() =>
          launchCommand({
            name: "runner-status",
            type: LaunchType.UserInitiated,
          })
        }
      />
      {host && <MenuBarExtra.Item title="Refresh" onAction={refresh} />}
      <MenuBarExtra.Item
        title="Configure System"
        onAction={openExtensionPreferences}
      />
    </MenuBarExtra>
  );
}
