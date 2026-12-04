import "../src/lib/load-env";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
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
  const dir = process.env.BACKUP_DIR ?? path.join(process.cwd(), "backups");
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const file = path.join(dir, `pulsewatch-${stamp}.dump`);
  console.log(`Backing up database to ${file}`);
  await run("pg_dump", [
    "--format=custom",
    "--no-owner",
    "--no-privileges",
    "--file",
    file,
    "--dbname",
    url,
  ]);
  const hash = crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  fs.writeFileSync(`${file}.sha256`, `${hash}  ${path.basename(file)}\n`);
  console.log(`✓ Backup complete (${(fs.statSync(file).size / 1024 / 1024).toFixed(2)} MB)`);
  console.log(`SHA-256: ${hash}`);

  const retention = Number(process.env.BACKUP_RETENTION_DAYS ?? 14);
  const cutoff = Date.now() - retention * 86_400_000;
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    if (!name.endsWith(".dump") && !name.endsWith(".dump.sha256")) continue;
    if (fs.statSync(full).mtimeMs < cutoff) {
      fs.unlinkSync(full);
      console.log(`Pruned old backup ${name}`);
    }
  }
}

main().catch((error) => {
  console.error("Backup failed:", error);
  process.exit(1);
});
