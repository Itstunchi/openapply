import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

export function loadLocalEnvFile(file = resolve(process.cwd(), ".env.local")): void {
  if (!existsSync(file)) return;
  for (const rawLine of readFileSync(file, "utf8").replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match || process.env[match[1]] !== undefined) continue;
    const rawValue = match[2].trim();
    const value = /^(['"]).*\1$/.test(rawValue) ? rawValue.slice(1, -1) : rawValue;
    process.env[match[1]] = value;
  }
}
