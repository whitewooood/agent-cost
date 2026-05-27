import type { AdapterCapability, AdapterSelection, TraceEvent } from "../types.js";

export interface AdapterDetection {
  confidence: number;
  reason: string;
}

export interface AdapterRunContext {
  command: string[];
  cwd: string;
}

export interface AdapterRunStart {
  events: Array<Omit<TraceEvent, "schemaVersion" | "id" | "runId" | "ts" | "source">>;
  warnings: string[];
}

export interface AgentAdapter {
  id: string;
  displayName: string;
  description: string;
  stability: "stable" | "experimental" | "planned";
  capabilities: AdapterCapability[];
  detect(context: AdapterRunContext): AdapterDetection;
  onRunStart?(context: AdapterRunContext): AdapterRunStart;
}

export interface AdapterResolution {
  adapter: AgentAdapter;
  requested: string;
  fallbackReason?: string;
}

export function toSelection(resolution: AdapterResolution): AdapterSelection {
  return {
    requested: resolution.requested,
    selected: resolution.adapter.id,
    displayName: resolution.adapter.displayName,
    fallbackReason: resolution.fallbackReason,
    capabilities: resolution.adapter.capabilities
  };
}

