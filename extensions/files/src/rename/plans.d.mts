import type { Provider } from "../providers";
import type { Layout } from "../layout";
export interface SavedPlan {
  id: string;
  version: number;
  kind?: "rename" | "move";
  layout?: Layout;
  revision?: number;
  recovered?: boolean;
  omitted?: number;
  unreadable?: { name: string; issue: string }[];
  provider?: string;
  model?: string;
  folder: string;
  state: string;
  updatedAt: string;
  message: string;
  eligible: number;
  applied: number;
  canApply: boolean;
  canUndo: boolean;
  items: {
    from: string;
    to: string;
    excluded?: boolean;
    reason: string;
    status: string;
    message: string;
  }[];
}
export const defaultSettings: {
  model: string;
  host: string;
  recursive: boolean;
  includeHidden: boolean;
  maxFiles: number;
  prompt: string;
};
export function safeFolder(path: string): string;
export function preview(
  folder: string,
  directory: string,
  options: {
    settings: typeof defaultSettings;
    provider?: Provider;
    includeExcerpts?: boolean;
    kind?: "rename" | "move";
    suggestLayout?: boolean;
    destinations?: string[];
    selected?: string[];
    expectedFiles?: string[];
    expectedFolders?: string[];
    helper?: string;
    signal?: AbortSignal;
  },
): Promise<SavedPlan>;
export function reviseRow(
  directory: string,
  id: string,
  revision: number,
  from: string,
  edit: { name?: string; destination?: string; included?: boolean },
): SavedPlan;
export function loadRecord(directory: string, id: string): SavedPlan;
export function loadHistory(
  directory: string,
  kind: "rename" | "move",
): Promise<{ records: SavedPlan[]; unavailable: string[] }>;
export function executeSaved(
  operation: "apply" | "undo",
  id: string,
  directory: string,
  revision?: number,
): SavedPlan;
export function withLock<T>(
  directory: string,
  action: () => T | Promise<T>,
): Promise<T>;
