/**
 * Puts missions saved from a running app into a database file, before the app opens it.
 *   LOKI_DB_PATH=/path/to/loki.db npx tsx scripts/import-backup.ts /path/to/prod-backup.json
 */
import fs from "node:fs";
import { getDb } from "@/store/db";
import { importBackup, type Backup } from "@/store/import-backup";

const file = process.argv[2];
if (!file) throw new Error("Give the path to the backup file.");
const backup = JSON.parse(fs.readFileSync(file, "utf8")) as Backup;
const { imported, skipped } = importBackup(getDb(), backup);
console.log(`imported ${imported.length} mission(s)${skipped.length ? `, skipped ${skipped.length} already in the file` : ""}`);
