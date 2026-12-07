import {
  Action,
  ActionPanel,
  Icon,
  List,
  openExtensionPreferences,
} from "@raycast/api";
import { useRunner } from "./use-runner";

export default function Command() {
  const { host, report, error, loading, refresh } = useRunner();
  const actions = (
    <ActionPanel>
      {host && (
        <Action
          title="Refresh Report"
          icon={Icon.ArrowClockwise}
          onAction={refresh}
        />
      )}
      <Action
        title="Configure System"
        icon={Icon.Gear}
        onAction={openExtensionPreferences}
      />
    </ActionPanel>
  );
  return (
    <List isLoading={loading} navigationTitle="Runner Status">
      {report ? (
        <List.Section title={report.hostname}>
          <List.Item
            title="GitLab Runner"
            subtitle={report.state}
            accessories={[{ text: report.version }]}
            actions={actions}
          />
          <List.Item
            title="Root disk"
            subtitle={report.disk}
            actions={actions}
          />
          <List.Item
            title="Pending package upgrades"
            subtitle={report.pending}
            accessories={[{ text: "Cached APT lists" }]}
            actions={actions}
          />
        </List.Section>
      ) : (
        <List.EmptyView
          title={
            error
              ? "Runner check failed"
              : host
                ? "Checking runner…"
                : "Choose a runner host"
          }
          description={
            error || (host ? host : "Set the SSH alias in System preferences.")
          }
          actions={actions}
        />
      )}
    </List>
  );
}
