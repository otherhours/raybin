import {
  Action,
  ActionPanel,
  getPreferenceValues,
  Icon,
  List,
  openExtensionPreferences,
} from "@raycast/api";
import { useEffect, useState } from "react";
import { resolveSetting } from "./config";
import { formatBytes, readProtonStatus, type TunnelStatus } from "./proton";

interface Prefs {
  protonInterfacePrefix?: string;
  protonAgentMatch?: string;
}

export default function Command() {
  const prefs = getPreferenceValues<Prefs>();
  const interfacePrefix = resolveSetting(
    prefs.protonInterfacePrefix,
    "system.protonInterfacePrefix",
    "utun",
  );
  const agentMatch = resolveSetting(
    prefs.protonAgentMatch,
    "system.protonAgentMatch",
    "Proton",
  );
  const [status, setStatus] = useState<TunnelStatus>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    readProtonStatus({ interfacePrefix, agentMatch })
      .then((value) => {
        if (active) setStatus(value);
      })
      .catch((err) => {
        if (active) {
          setStatus(undefined);
          setError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [interfacePrefix, agentMatch, attempt]);

  const actions = (
    <ActionPanel>
      <Action
        title="Refresh Tunnel Status"
        icon={Icon.ArrowClockwise}
        onAction={() => setAttempt((n) => n + 1)}
      />
      <Action
        title="Configure System"
        icon={Icon.Gear}
        onAction={openExtensionPreferences}
      />
    </ActionPanel>
  );

  return (
    <List isLoading={loading} navigationTitle="Proton VPN Status">
      {status?.connected ? (
        <List.Section title={`${status.protocol} · ${status.iface}`}>
          <List.Item
            title="Connection"
            subtitle="Connected"
            accessories={[{ text: status.innerIp }]}
            actions={actions}
          />
          <List.Item
            title="Received (RX)"
            subtitle={formatBytes(status.rxBytes)}
            actions={actions}
          />
          <List.Item
            title="Sent (TX)"
            subtitle={formatBytes(status.txBytes)}
            actions={actions}
          />
        </List.Section>
      ) : (
        <List.EmptyView
          title={error ? "Unable to inspect tunnel" : "VPN Disconnected"}
          description={
            error ||
            `No active interface matched "${agentMatch}" or prefix "${interfacePrefix}".`
          }
          actions={actions}
        />
      )}
    </List>
  );
}
