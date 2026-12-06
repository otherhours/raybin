import type { Provider } from "./provider";
export interface SavedPlan {
  id: string;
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
export function preview(
  folder: string,
  directory: string,
  options: {
    settings: typeof defaultSettings;
    provider?: Provider;
    includeExcerpts?: boolean;
  },
): Promise<SavedPlan>;
export function loadRecord(directory: string, id: string): SavedPlan;
export function executeSaved(
  operation: "apply" | "undo",
  id: string,
  directory: string,
): SavedPlan;
export function withLock<T>(
  directory: string,
  action: () => T | Promise<T>,
): Promise<T>;
