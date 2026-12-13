import { isSafeBasename } from "./rename/sanitize";

export function excludedLayoutDirectory(name: string) {
  return (
    /^(\.git|node_modules)$/i.test(name) ||
    /\.(app|bundle|framework|plugin|kext|pkg|photoslibrary|photolibrary|musiclibrary|imovielibrary|fcpbundle|rtfd|pages|numbers|key|xcodeproj|xcworkspace)$/i.test(
      name,
    )
  );
}

// Validate each component before joining. Normalizing first would hide ".."
// and repeated separators in a model response or edited destination.
function visibleName(name: string) {
  return (
    isSafeBasename(name) &&
    !name.startsWith(".") &&
    !/[:\p{Cc}\p{Cs}\p{Bidi_Control}\u2028\u2029]/u.test(name) &&
    Buffer.byteLength(name) <= 255
  );
}

export function isLayoutFolder(relative: string): boolean {
  if (typeof relative !== "string") return false;
  const parts = relative.split("/");
  return (
    parts.length <= 6 &&
    parts.every((part) => visibleName(part) && !excludedLayoutDirectory(part))
  );
}

export function isLayoutFile(relative: string): boolean {
  if (typeof relative !== "string") return false;
  const parts = relative.split("/");
  const name = parts.pop()!;
  return (
    visibleName(name) && (!parts.length || isLayoutFolder(parts.join("/")))
  );
}
