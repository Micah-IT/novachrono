import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { backupDir, dbFile } from "./db-path.mjs";

/**
 * Vide la base NovaChrono.
 *
 * - Une sauvegarde est créée dans data/backups avant la suppression.
 * - Toutes les tables sont vidées et les compteurs AUTOINCREMENT remis à zéro.
 * - La base reste vide au démarrage : les unités et conditionnements de base ne
 *   sont plus recréés automatiquement.
 */

const dbPath = dbFile;

if (!existsSync(dbPath)) {
  console.log(`Aucune base à vider : ${dbPath}`);
  process.exit(0);
}

const db = new DatabaseSync(dbPath, { timeout: 5000 });
db.exec("PRAGMA journal_mode = WAL");

const tables = [
  "trade_payments",
  "trade_lines",
  "trade_documents",
  "expenses",
  "expense_categories",
  "cash_movements",
  "cash_days",
  "inventory_lines",
  "inventory_sessions",
  "stock_movement_allocations",
  "stock_layers",
  "stock_movements",
  "lot_sale_prices",
  "article_consumptions",
  "article_packaging",
  "articles",
  "article_categories",
  "stock_locations",
  "partners",
  "packaging",
  "units",
  "audit_log",
  "company_settings",
  "users",
  "roles",
];
const before = {};
for (const table of tables) {
  const row = db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get();
  before[table] = Number(row.n);
}

// Sauvegarde cohérente (WAL inclus) avant la suppression.
const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
mkdirSync(backupDir, { recursive: true });
const backupPath = join(backupDir, `novachrono-${stamp}.db`);
db.exec(`VACUUM INTO '${backupPath.replace(/'/g, "''")}'`);

db.exec("PRAGMA foreign_keys = OFF");
db.exec("BEGIN");
try {
  for (const table of tables) db.exec(`DELETE FROM ${table}`);
  db.exec("DELETE FROM sqlite_sequence");
  db.exec("COMMIT");
} catch (error) {
  db.exec("ROLLBACK");
  throw error;
}
db.exec("PRAGMA foreign_keys = ON");
db.exec("VACUUM");
db.close();

console.log("Base vidée.");
console.log(`  sauvegarde : ${backupPath}`);
for (const table of tables) {
  console.log(`  ${table.padEnd(20)} : ${before[table]} ligne(s) supprimée(s)`);
}
