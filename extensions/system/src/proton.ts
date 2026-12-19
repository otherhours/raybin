import { execFile } from "node:child_process";

export interface TunnelStatus {
  connected: boolean;
  iface: string;
  innerIp: string;
  protocol: string;
  rxBytes: number;
  txBytes: number;
}

const IFACE_HEADER = /^([a-z][a-zA-Z0-9]*):/;
const INET4 = /\binet (\d+\.\d+\.\d+\.\d+)\b/;
const DEFAULT_IF = /^\s*interface:\s+(\S+)/m;

export function parseDefaultInterface(output: string): string {
  return DEFAULT_IF.exec(output)?.[1] ?? "";
}

export function protocolFor(iface: string): string {
  if (iface.startsWith("ipsec")) return "IKEv2";
  if (iface.startsWith("utun")) return "WireGuard";
  return iface || "Unknown";
}

export function parseVpnInterface(
  ifconfigOutput: string,
  agentMatch = "Proton",
): { name: string; ipv4: string } | null {
  const needle = agentMatch.toLowerCase();
  let current = "";
  let currentIp = "";
  for (const line of ifconfigOutput.split(/\r?\n/)) {
    const header = IFACE_HEADER.exec(line);
    if (header) {
      current = header[1];
      currentIp = "";
      continue;
    }
    if (!current) continue;
    const ipMatch = INET4.exec(line);
    if (ipMatch) currentIp = ipMatch[1];
    if (line.toLowerCase().includes(needle)) {
      return { name: current, ipv4: currentIp };
    }
  }
  return null;
}

export function parseNetstat(output: string): {
  links: Map<string, { rx: number; tx: number }>;
  addrs: Map<string, string>;
} {
  const links = new Map<string, { rx: number; tx: number }>();
  const addrs = new Map<string, string>();
  for (const line of output.split(/\r?\n/)) {
    const fields = line.trim().split(/\s+/);
    if (fields.length < 6 || fields[0] === "Name") continue;
    const name = fields[0];
    if (line.includes("<Link")) {
      if (fields.length >= 10) {
        const rx = Number(fields[fields.length - 5]);
        const tx = Number(fields[fields.length - 2]);
        if (Number.isFinite(rx) && Number.isFinite(tx)) {
          links.set(name, { rx, tx });
        }
      }
      continue;
    }
    const ipv4 = fields.find((f) => /^\d{1,3}(?:\.\d{1,3}){3}$/.test(f));
    if (ipv4) addrs.set(name, ipv4);
  }
  return { links, addrs };
}

function runCmd(bin: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: 8000, maxBuffer: 512 * 1024 }, (err, stdout) => {
      if (err) reject(err);
      else resolve(stdout);
    });
  });
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(2)} GB`;
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(2)} MB`;
  if (bytes >= 1e3) return `${(bytes / 1e3).toFixed(1)} KB`;
  return `${bytes} B`;
}

export async function readProtonStatus({
  interfacePrefix = "utun",
  agentMatch = "Proton",
}: {
  interfacePrefix?: string;
  agentMatch?: string;
} = {}): Promise<TunnelStatus> {
  let matched: { name: string; ipv4: string } | null = null;
  try {
    const ifconfigOut = await runCmd("/sbin/ifconfig", ["-v"]);
    matched = parseVpnInterface(ifconfigOut, agentMatch);
  } catch {
    matched = null;
  }

  if (!matched) {
    try {
      const routeOut = await runCmd("/sbin/route", ["-n", "get", "default"]);
      const def = parseDefaultInterface(routeOut);
      if (
        def &&
        (def.startsWith(interfacePrefix) || def.startsWith("ipsec"))
      ) {
        matched = { name: def, ipv4: "" };
      }
    } catch {
      return {
        connected: false,
        iface: "",
        innerIp: "",
        protocol: "",
        rxBytes: 0,
        txBytes: 0,
      };
    }
  }

  if (!matched) {
    return {
      connected: false,
      iface: "",
      innerIp: "",
      protocol: "",
      rxBytes: 0,
      txBytes: 0,
    };
  }

  const netstatOut = await runCmd("/usr/sbin/netstat", ["-ibn"]);
  const { links, addrs } = parseNetstat(netstatOut);
  const counters = links.get(matched.name) ?? { rx: 0, tx: 0 };
  return {
    connected: true,
    iface: matched.name,
    innerIp: addrs.get(matched.name) || matched.ipv4 || "—",
    protocol: protocolFor(matched.name),
    rxBytes: counters.rx,
    txBytes: counters.tx,
  };
}
