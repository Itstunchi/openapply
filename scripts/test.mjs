import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const tests = readdirSync("test")
  .filter(name => name.endsWith(".test.ts"))
  .sort()
  .map(name => join("test", name));

if (tests.length === 0) {
  console.error("No test files found under test/.");
  process.exitCode = 1;
} else {
  const result = spawnSync(process.execPath, ["--import", "tsx", "--test", ...tests], { stdio: "inherit" });
  if (result.error) {
    console.error(result.error.message);
    process.exitCode = 1;
  } else {
    process.exitCode = result.status ?? 1;
  }
}
