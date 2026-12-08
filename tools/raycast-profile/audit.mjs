// Compare what is visible in the launcher. A child can be individually enabled
// while its extension is disabled, and an export can retain removed commands.
export function isEnabled(inventory, item) {
  return (
    item.available !== false &&
    item.enabled &&
    (!item.parent || inventory.parents.get(item.parent)?.enabled === true)
  );
}

function canonical(value, key) {
  if (Array.isArray(value)) {
    const items = value.map((v) => canonical(v));
    if (key === "modifiers")
      items.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    return items;
  }
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, canonical(value[k], k)]),
    );
  return value;
}

function hotkeyLabel(hotkey) {
  if (hotkey == null) return "unassigned";
  const kind = hotkey?.kind;
  const shortcut = kind?.shortcut;
  function chord(s) {
    const key = s?.key;
    const modifiers = (s?.modifiers ?? []).map((m) =>
      [m.directionality, m.modifier].filter(Boolean).join(" "),
    );
    const label =
      key?.keyType?.equivalent ??
      key?.keyType?.key ??
      (key?.code != null ? "keycode " + key.code : undefined);
    return [...modifiers, label].filter(Boolean).join("+");
  }
  if (kind?.type === "SingleStep") return chord(shortcut);
  if (kind?.type === "MultiStep")
    return [shortcut.initial, ...shortcut.next].map(chord).join(" then ");
  if (kind?.type === "SingleKey")
    return (
      chord(shortcut) ||
      shortcut.modifier?.modifier ||
      shortcut.modifier ||
      "single key"
    );
  return JSON.stringify(hotkey);
}

function bindingId(record) {
  return JSON.stringify([record.item, record.command ?? null]);
}

function commandsWithSettings(inventory) {
  const items = [...inventory.entries.values()];
  const commands = new Map(
    items.filter((i) => i.table === "commands").map((i) => [i.id, i]),
  );
  const groups = new Map(
    items.filter((i) => i.group === "Features").map((i) => [i.id, i]),
  );
  const records = new Map();
  for (const row of inventory.rows.commands.values()) {
    const item = commands.get(row.id) ?? groups.get(row.extensionId);
    if (!item || item.available === false) continue;
    const member = item.table !== "commands";
    const record = { item: item.key, ...(member && { command: row.id }) };
    // Raycast only falls back to the legacy field if both platform fields are absent.
    const hotkey =
      "macosHotkey" in row || "windowsHotkey" in row
        ? row.macosHotkey
        : row.hotkey;
    if (row.alias?.trim()) record.alias = row.alias.trim();
    if (hotkey != null) record.hotkey = canonical(hotkey);
    records.set(bindingId(record), {
      record,
      enabled: isEnabled(inventory, item) && row.enabled,
      title: member ? item.title + " · " + row.id : item.title,
    });
  }
  return records;
}

export function capture(inventory) {
  const allow = [...inventory.entries.values()]
    .filter((i) => isEnabled(inventory, i))
    .map((i) => i.key)
    .sort();
  const bindings = [...commandsWithSettings(inventory).values()]
    .filter(({ enabled, record }) => enabled && (record.alias || record.hotkey))
    .map(({ record }) => record)
    .sort((a, b) => bindingId(a).localeCompare(bindingId(b)));
  return {
    version: 1,
    allow,
    bindings,
    ...(inventory.launcherHotkey !== undefined && {
      launcherHotkey: canonical(inventory.launcherHotkey),
    }),
  };
}

export function validateBindings(bindings, selected) {
  if (bindings === undefined) return; // Profiles from the original picker track enablement only.
  if (!Array.isArray(bindings))
    throw Error("Profile bindings must be an array.");
  const seen = new Set();
  for (const b of bindings) {
    if (
      !b ||
      !selected.has(b.item) ||
      (b.command !== undefined && typeof b.command !== "string") ||
      (b.alias !== undefined && typeof b.alias !== "string") ||
      (b.hotkey !== undefined &&
        (!b.hotkey ||
          typeof b.hotkey !== "object" ||
          Array.isArray(b.hotkey))) ||
      (!b.alias && !b.hotkey) ||
      seen.has(bindingId(b))
    )
      throw Error("Invalid or duplicate shortcut in profile.");
    seen.add(bindingId(b));
  }
}

export function describeBinding(b) {
  return [
    b.alias && 'alias "' + b.alias + '"',
    b.hotkey && hotkeyLabel(b.hotkey),
  ]
    .filter(Boolean)
    .join(", ");
}

export function checkLauncher(inventory, profile) {
  const findings = [];
  const approved = new Set(profile.allow);
  for (const key of approved) {
    const item = inventory.entries.get(key);
    if (!item || item.available === false)
      findings.push("Missing · " + (item?.title ?? key));
    else if (!isEnabled(inventory, item))
      findings.push("Disabled · " + item.title);
  }
  for (const item of inventory.entries.values()) {
    if (isEnabled(inventory, item) && !approved.has(item.key))
      findings.push("Unexpectedly enabled · " + item.title);
  }

  const current = commandsWithSettings(inventory);
  const expected = new Map(
    (profile.bindings ?? []).map((b) => [bindingId(b), b]),
  );
  const claims = new Map();
  const launcher = canonical(inventory.launcherHotkey);
  if (
    profile.launcherHotkey !== undefined &&
    JSON.stringify(canonical(profile.launcherHotkey)) !==
      JSON.stringify(launcher)
  ) {
    findings.push(
      "Changed launcher hotkey · " +
        (hotkeyLabel(profile.launcherHotkey) || "unassigned") +
        " → " +
        (hotkeyLabel(launcher) || "unassigned"),
    );
  }
  if (launcher)
    claims.set(JSON.stringify(["hotkey", JSON.stringify(launcher)]), {
      kind: "hotkey",
      label: hotkeyLabel(launcher),
      titles: ["Open Raycast"],
    });
  for (const [id, { record, enabled, title }] of current) {
    if (!enabled) {
      if (record.alias)
        findings.push(
          "Alias on disabled command · " + title + ' · "' + record.alias + '"',
        );
      continue;
    }
    const bindings = [
      ["alias", record.alias?.toLowerCase(), record.alias],
      [
        "hotkey",
        record.hotkey && JSON.stringify(record.hotkey),
        record.hotkey && hotkeyLabel(record.hotkey),
      ],
    ];
    for (const [kind, value, label] of bindings) {
      if (!value) continue;
      const key = JSON.stringify([kind, value]);
      if (!claims.has(key)) claims.set(key, { kind, label, titles: [] });
      claims.get(key).titles.push(title);
    }
    if (
      profile.bindings &&
      !expected.has(id) &&
      approved.has(record.item) &&
      (record.alias || record.hotkey)
    )
      findings.push(
        "Added shortcut · " + title + " · " + describeBinding(record),
      );
  }
  for (const [id, saved] of expected) {
    const item = inventory.entries.get(saved.item);
    if (!item || !isEnabled(inventory, item)) continue; // Already reported above.
    const actual = current.get(id);
    const title = actual?.title ?? (saved.command || item.title);
    if (actual && !actual.enabled) {
      findings.push("Shortcut target disabled · " + title);
      continue;
    }
    for (const kind of ["alias", "hotkey"]) {
      if (
        JSON.stringify(canonical(saved[kind])) ===
        JSON.stringify(actual?.record[kind])
      )
        continue;
      const before = saved[kind] && describeBinding({ [kind]: saved[kind] });
      const after =
        actual?.record[kind] &&
        describeBinding({ [kind]: actual.record[kind] });
      findings.push(
        "Changed " +
          kind +
          " · " +
          title +
          " · " +
          (before || "unassigned") +
          " → " +
          (after || "unassigned"),
      );
    }
  }
  for (const { kind, label, titles } of claims.values()) {
    if (titles.length > 1)
      findings.push(
        "Duplicate " + kind + " · " + label + " · " + titles.sort().join(" / "),
      );
  }
  return findings.sort();
}
