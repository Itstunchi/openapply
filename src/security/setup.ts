import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const file = resolve(process.cwd(), ".env.local");
const keyName = "OPENAPPLY_MASTER_KEY";

if (process.env[keyName]) {
  console.log(`${keyName} is already supplied in the environment. No file was changed.`);
} else {
  const existing = existsSync(file) ? readFileSync(file, "utf8") : "";
  if (new RegExp(`^\\s*${keyName}\\s*=`, "m").test(existing)) {
    console.log(`A key already exists in ${file}. It was left unchanged.`);
  } else {
    const line = `${keyName}=${randomBytes(32).toString("base64")}\n`;
    if (existsSync(file)) appendFileSync(file, `${existing && !existing.endsWith("\n") ? "\n" : ""}${line}`, { mode: 0o600 });
    else writeFileSync(file, line, { flag: "wx", mode: 0o600 });
    console.log(`Created ${file}. Keep this file private; the key is not printed.`);
  }
}
