import { appendFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import type { EventType, TraceEvent } from "./types.js";

export class EventWriter {
  private sequence = 0;

  constructor(
    private readonly runId: string,
    private readonly eventPath: string,
    private readonly source: string
  ) {}

  async init(): Promise<void> {
    await mkdir(dirname(this.eventPath), { recursive: true });
  }

  async write(type: EventType, data: Record<string, unknown>, phase?: string): Promise<TraceEvent> {
    this.sequence += 1;
    const event: TraceEvent = {
      schemaVersion: 1,
      id: `${this.runId}:${String(this.sequence).padStart(5, "0")}`,
      runId: this.runId,
      ts: new Date().toISOString(),
      source: this.source,
      type,
      ...(phase ? { phase } : {}),
      data
    };
    await appendFile(this.eventPath, `${JSON.stringify(event)}\n`, "utf8");
    return event;
  }
}

