import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { humanBytes, parseAdGuardCsv } from "../src/adguard";
import { parseBrewOutdated } from "../src/brew";
import { resolveSetting } from "../src/config";
import { parseDefaultInterface, parseNetstat, parseVpnInterface, protocolFor } from "../src/proton";

test("parses AdGuard CSV rows and computes block rates", () => {
  const rows = parseAdGuardCsv(
    "2026-12-19 12:00:00,42,200,50,10,1,2048\n2026-12-19 11:00:00,0,0,0,0,0,0\n",
  );
  assert.equal(rows.length, 2);
  assert.equal(rows[0].blockRate, 25);
  assert.equal(rows[1].blockRate, 0);
  assert.equal(humanBytes(2048), "2.0 KB");
  assert.throws(() => parseAdGuardCsv("bad,row"), /Expected 7 CSV columns/);
});

test("parses Proton interface, default route, and netstat counters", () => {
  const ifconfig = [
    "en0: flags=8863<UP,BROADCAST>",
    "\tinet 198.51.100.10 netmask 0xffffff00",
    "utun4: flags=8051<UP,POINTOPOINT>",
    "\tinet 192.0.2.2 --> 192.0.2.1 netmask 0xffffffff",
    "\tagent domain:ProtonVPN type:PacketTunnel",
  ].join("\n");
  assert.deepEqual(parseVpnInterface(ifconfig, "Proton"), {
    name: "utun4",
    ipv4: "192.0.2.2",
  });
  assert.equal(protocolFor("utun4"), "WireGuard");
  assert.equal(protocolFor("ipsec0"), "IKEv2");
  assert.equal(parseDefaultInterface("   gateway: 192.0.2.1\n  interface: utun4\n"), "utun4");

  const netstat = [
    "Name  Mtu   Network       Address     Ipkts Ierrs Ibytes Opkts Oerrs Obytes Coll",
    "utun4 1420  <Link#18>     -           100   0     50000  80    0     12000  0",
    "utun4 1420  192.0.2/24    192.0.2.2   100   0     50000  80    0     12000  0",
  ].join("\n");
  const { links, addrs } = parseNetstat(netstat);
  assert.deepEqual(links.get("utun4"), { rx: 50000, tx: 12000 });
  assert.equal(addrs.get("utun4"), "192.0.2.2");
});

test("parses brew outdated --json=v2 formulae and casks", () => {
  const items = parseBrewOutdated(
    JSON.stringify({
      formulae: [
        { name: "jq", installed_versions: ["1.7"], current_version: "1.8", pinned: true },
      ],
      casks: [
        { name: "example-app", installed_versions: "1.0", current_version: "1.1" },
      ],
    }),
  );
  assert.deepEqual(items, [
    { name: "jq", kind: "formula", installedVersions: ["1.7"], currentVersion: "1.8", pinned: true },
    { name: "example-app", kind: "cask", installedVersions: ["1.0"], currentVersion: "1.1", pinned: false },
  ]);
});

test("resolveSetting prefers Raycast pref over config.json and expands home", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "raybin-sys-cfg-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(
    join(dir, "config.json"),
    JSON.stringify({ schemaVersion: 1, system: { runnerSshAlias: "from-cfg", adguardDbPath: "~/db.sqlite" } }),
  );
  const env = { HOME: "/mock/home", RAYBIN_CONFIG_DIR: dir };
  assert.equal(resolveSetting("from-pref", "system.runnerSshAlias", "", { env }), "from-pref");
  assert.equal(resolveSetting("", "system.runnerSshAlias", "", { env }), "from-cfg");
  assert.equal(
    resolveSetting("", "system.adguardDbPath", "", { env, shouldExpandHome: true }),
    join("/mock/home", "db.sqlite"),
  );
});
