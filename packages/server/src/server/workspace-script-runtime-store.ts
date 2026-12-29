import { readFileSync } from "node:fs";
import type { PreviewState } from "./managed-preview-gateway.js";
import { writePrivateFileAtomicSync } from "./private-files.js";

export interface ManagedPreviewControl {
  wake(): Promise<void>;
  close(): Promise<void>;
  setAlwaysActive(value: boolean): Promise<void>;
}

export interface ScriptRuntimeEntry {
  workspaceId: string;
  scriptName: string;
  type: "script" | "service";
  lifecycle: "running" | "stopped";
  terminalId: string;
  exitCode: number | null;
  previewState?: PreviewState;
}

interface RuntimeEntryKey {
  workspaceId: string;
  scriptName: string;
}

export class WorkspaceScriptRuntimeStore {
  private readonly entries = new Map<string, ScriptRuntimeEntry>();
  private readonly scriptsByWorkspace = new Map<string, Set<string>>();

  private readonly previews = new Map<string, ManagedPreviewControl>();
  private preferences: Set<string> | undefined;

  constructor(private readonly preferencesPath?: string) {}

  getPreview(key: RuntimeEntryKey): ManagedPreviewControl | undefined {
    return this.previews.get(this.toEntryKey(key));
  }

  setPreview(key: RuntimeEntryKey, preview: ManagedPreviewControl): void {
    this.previews.set(this.toEntryKey(key), preview);
  }

  async removePreview(key: RuntimeEntryKey): Promise<void> {
    const id = this.toEntryKey(key);
    const preview = this.previews.get(id);
    if (!preview) return;
    try {
      await preview.close();
    } finally {
      if (this.previews.get(id) === preview) this.previews.delete(id);
    }
  }

  async closePreviews(): Promise<void> {
    await Promise.allSettled([...this.previews.values()].map((preview) => preview.close()));
    this.previews.clear();
  }

  getAlwaysActive(key: RuntimeEntryKey): boolean {
    return this.getPreferences().has(this.toEntryKey(key));
  }

  async setAlwaysActive(key: RuntimeEntryKey, value: boolean): Promise<void> {
    const next = new Set(this.getPreferences());
    const id = this.toEntryKey(key);
    if (value) next.add(id);
    else next.delete(id);
    if (this.preferencesPath) {
      writePrivateFileAtomicSync(this.preferencesPath, JSON.stringify([...next]));
    }
    this.preferences = next;
    await this.previews.get(id)?.setAlwaysActive(value);
  }

  private getPreferences(): Set<string> {
    if (!this.preferences) {
      let entries: unknown = [];
      if (this.preferencesPath) {
        try {
          entries = JSON.parse(readFileSync(this.preferencesPath, "utf8"));
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        }
      }
      this.preferences = new Set(
        Array.isArray(entries) ? entries.filter((entry) => typeof entry === "string") : [],
      );
    }
    return this.preferences;
  }

  get(key: RuntimeEntryKey): ScriptRuntimeEntry | null {
    const entry = this.entries.get(this.toEntryKey(key));
    return entry ? { ...entry } : null;
  }

  set(entry: ScriptRuntimeEntry): void {
    const workspaceKey = this.toWorkspaceKey(entry.workspaceId);
    const entryKey = this.toEntryKey(entry);
    const previous = this.entries.get(entryKey);
    if (previous) {
      this.removeScriptFromWorkspaceIndex(previous.workspaceId, previous.scriptName);
    }

    this.entries.set(entryKey, { ...entry });
    this.addScriptToWorkspaceIndex(workspaceKey, entry.scriptName);
  }

  remove(key: RuntimeEntryKey): void {
    const entryKey = this.toEntryKey(key);
    const existing = this.entries.get(entryKey);
    if (!existing) {
      return;
    }

    this.entries.delete(entryKey);
    this.removeScriptFromWorkspaceIndex(existing.workspaceId, existing.scriptName);
  }

  listForWorkspace(workspaceId: string): ScriptRuntimeEntry[] {
    const scriptNames = this.scriptsByWorkspace.get(this.toWorkspaceKey(workspaceId));
    if (!scriptNames) {
      return [];
    }

    const entries: ScriptRuntimeEntry[] = [];
    for (const scriptName of scriptNames) {
      const entry = this.entries.get(
        this.toEntryKey({
          workspaceId,
          scriptName,
        }),
      );
      if (entry) {
        entries.push({ ...entry });
      }
    }
    return entries;
  }

  removeForWorkspace(workspaceId: string): void {
    for (const entry of this.listForWorkspace(workspaceId)) {
      void this.removePreview(entry).catch(() => undefined);
      this.entries.delete(this.toEntryKey(entry));
    }
    this.scriptsByWorkspace.delete(this.toWorkspaceKey(workspaceId));
  }

  isRunning(key: RuntimeEntryKey): boolean {
    return this.get(key)?.lifecycle === "running";
  }

  private addScriptToWorkspaceIndex(workspaceKey: string, scriptName: string): void {
    const scripts = this.scriptsByWorkspace.get(workspaceKey) ?? new Set<string>();
    scripts.add(scriptName);
    this.scriptsByWorkspace.set(workspaceKey, scripts);
  }

  private removeScriptFromWorkspaceIndex(workspaceId: string, scriptName: string): void {
    const workspaceKey = this.toWorkspaceKey(workspaceId);
    const scripts = this.scriptsByWorkspace.get(workspaceKey);
    if (!scripts) {
      return;
    }

    scripts.delete(scriptName);
    if (scripts.size === 0) {
      this.scriptsByWorkspace.delete(workspaceKey);
    }
  }

  private toEntryKey(key: RuntimeEntryKey): string {
    return `${this.toWorkspaceKey(key.workspaceId)}::${key.scriptName}`;
  }

  private toWorkspaceKey(workspaceId: string): string {
    return workspaceId;
  }
}
