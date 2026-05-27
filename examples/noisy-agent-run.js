#!/usr/bin/env node
import { appendFileSync, existsSync, writeFileSync } from "node:fs";

if (!existsSync("example-output.txt")) {
  writeFileSync("example-output.txt", "start\n", "utf8");
}

for (let index = 0; index < 5; index += 1) {
  console.log("Repeated diagnostic line: example agent retried the same failing command");
}

appendFileSync("example-output.txt", "agent-cost example edit\n", "utf8");

