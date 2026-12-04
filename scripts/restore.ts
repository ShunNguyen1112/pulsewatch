import "../src/lib/load-env";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

function run(command: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: "inherit", env: process.env });
    child.on("error", reject);
    child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${command} exited with ${code}`))));
  });
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is required");
  const file = process.argv[2];
  if (!file) throw new Error("Usage: npm run restore -- <backup-file.dump> [--yes]");
  const confirmed = process.argv.includes("--yes") || process.env.RESTORE_CONFIRM === "yes";
  if (!confirmed) {
    throw new Error("Restore is destructive. Re-run with --yes or RESTORE_CONFIRM=yes after verifying the backup.");
  }
  const resolved = path.resolve(file);
  if (!fs.existsSync(resolved)) throw new Error(`Backup not found: ${resolved}`);
  console.log("⚠ Restoring will drop and recreate objects in the target database.");
  console.log(`Restoring ${resolved}`);
  await run("pg_restore", [
    "--clean",
    "--if-exists",
    "--no-owner",
    "--no-privileges",
    "--single-transaction",
    "--dbname",
    url,
    resolved,
  ]);
  console.log("✓ Restore complete. Restart the web and worker services.");
}

main().catch((error) => {
  console.error("Restore failed:", error);
  process.exit(1);
});
