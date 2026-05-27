import { codexAdapter } from "./codex.js";
import { genericAdapter } from "./generic.js";
import type { AdapterResolution, AdapterRunContext, AgentAdapter } from "./types.js";

const adapters: AgentAdapter[] = [genericAdapter, codexAdapter];

export function listAdapters(): AgentAdapter[] {
  return adapters;
}

export function getAdapter(id: string): AgentAdapter | undefined {
  return adapters.find((adapter) => adapter.id === id);
}

export function resolveAdapter(context: AdapterRunContext, requested = "auto"): AdapterResolution {
  if (requested !== "auto") {
    const adapter = getAdapter(requested);
    if (adapter) {
      return { adapter, requested };
    }
    return {
      adapter: genericAdapter,
      requested,
      fallbackReason: `Unknown adapter "${requested}"; fell back to generic.`
    };
  }

  const detected = adapters
    .filter((adapter) => adapter.id !== "generic")
    .map((adapter) => ({ adapter, detection: adapter.detect(context) }))
    .sort((a, b) => b.detection.confidence - a.detection.confidence)[0];

  if (detected && detected.detection.confidence >= 0.75) {
    return { adapter: detected.adapter, requested };
  }

  return {
    adapter: genericAdapter,
    requested,
    fallbackReason: detected?.detection.reason
  };
}

export function detectAdapterHint(command: string[]): string {
  return resolveAdapter({ command, cwd: process.cwd() }, "auto").adapter.id;
}

