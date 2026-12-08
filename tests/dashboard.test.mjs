import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { getDashboard } from "../src/main/dashboard.ts";

const SCHEMA = readFileSync(new URL("../src/main/schema.ts", import.meta.url), "utf8").match(
  /`([\s\S]*?)`/,
)?.[1];
if (!SCHEMA) throw new Error("SCHEMA introuvable dans schema.ts");

function createDb() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(SCHEMA);
  return db;
}

function seed(db) {
  db.prepare("INSERT INTO units (id, code, name) VALUES (1, 'u', 'Unité')").run();
  db.prepare("INSERT INTO stock_locations (id, name) VALUES (1, 'Magasin'), (2, 'Dépôt')").run();
  db.prepare(
    `INSERT INTO articles (id, stockable, unit_price, min_stock, name, unit_id)
     VALUES (1, 1, 100, 10, 'Papier', 1), (2, 1, 50, 0, 'Stylo', 1), (3, 0, 20, 0, 'Service', 1)`,
  ).run();
  db.prepare(
    `INSERT INTO partners (id, kind, name) VALUES (1, 'customer', 'Client A'), (2, 'supplier', 'Fournisseur B')`,
  ).run();

  // Stock : Papier 3 au magasin (sous seuil 10), Stylo 5 au dépôt.
  db.prepare(
    `INSERT INTO stock_movements
     (id, occurred_at, kind, article_id, location_id, quantity_base, unit_cost_base, total_cost)
     VALUES
     (1, '2026-12-01 08:00:00', 'in', 1, 1, 3, 10, 30),
     (2, '2026-12-01 08:00:00', 'in', 2, 2, 5, 4, 20)`,
  ).run();
  db.prepare(
    `INSERT INTO stock_layers
     (id, movement_id, article_id, location_id, quantity_base_initial, remaining_base, unit_cost_base, created_at)
     VALUES
     (1, 1, 1, 1, 3, 3, 10, '2026-12-01 08:00:00'),
     (2, 2, 2, 2, 5, 5, 4, '2026-12-01 08:00:00')`,
  ).run();

  // Documents validés.
  db.prepare(
    `INSERT INTO trade_documents
     (id, reference, kind, partner_id, location_id, status, date, total_amount, paid_amount, payment_status)
     VALUES
     (1, 'VTE-001', 'sale', 1, 1, 'validated', '2026-12-04', 1000, 400, 'partial'),
     (2, 'VTE-002', 'sale', 1, 1, 'validated', '2026-12-02', 500, 500, 'paid'),
     (3, 'ACH-001', 'purchase', 2, 1, 'validated', '2026-12-04', 800, 0, 'unpaid'),
     (4, 'VTE-003', 'sale', 1, 1, 'draft', '2026-12-04', 9999, 0, 'unpaid')`,
  ).run();
  db.prepare(
    `INSERT INTO trade_lines (document_id, article_id, packaging_id, quantity, unit_price, line_total)
     VALUES (1, 1, NULL, 2, 500, 1000), (2, 2, NULL, 5, 100, 500)`,
  ).run();

  db.prepare(
    `INSERT INTO audit_log (occurred_at, actor, action, entity, summary)
     VALUES ('2026-12-04 10:00:00', 'local', 'validate', 'trade_document', 'Validation VTE-001')`,
  ).run();

  db.prepare("INSERT INTO expense_categories (id, name) VALUES (1, 'Loyer')").run();
  db.prepare(
    `INSERT INTO expenses (id, date, category_id, amount, method)
     VALUES
     (1, '2026-12-04', 1, 300, 'cash'),
     (2, '2026-12-01', 1, 200, 'bank_transfer'),
     (3, '2026-11-30', 1, 999, 'cash')`,
  ).run();
}

test("le tableau de bord agrège ventes, achats, trésorerie, stock et alertes", () => {
  const db = createDb();
  seed(db);

  const data = getDashboard(db, "2026-12-04");

  assert.equal(data.today, "2026-12-04");
  assert.deepEqual(data.sales_today, { total: 1000, count: 1 });
  assert.deepEqual(data.sales_month, { total: 1500, count: 2 });
  assert.deepEqual(data.purchases_today, { total: 800, count: 1 });
  assert.deepEqual(data.purchases_month, { total: 800, count: 1 });
  assert.deepEqual(data.expenses_today, { total: 300, count: 1 });
  assert.deepEqual(data.expenses_month, { total: 500, count: 2 });
  assert.deepEqual(data.receivables, { total: 600, count: 1 });
  assert.deepEqual(data.payables, { total: 800, count: 1 });

  assert.equal(data.stock.value, 50);
  assert.equal(data.stock.article_count, 2);
  assert.equal(data.stock.low_stock_count, 1);
  assert.equal(data.stock.out_of_stock_count, 0);

  assert.equal(data.low_stock.length, 1);
  assert.equal(data.low_stock[0].article_name, "Papier");
  assert.equal(data.low_stock[0].missing, 7);

  assert.equal(data.top_articles.length, 2);
  assert.equal(data.top_articles[0].article_name, "Papier");
  assert.equal(data.recent_activity[0].summary, "Validation VTE-001");

  db.close();
});

test("le tableau de bord ignore les brouillons et borne les périodes au mois", () => {
  const db = createDb();
  seed(db);
  db.prepare(
    `INSERT INTO trade_documents
     (id, reference, kind, partner_id, location_id, status, date, total_amount, paid_amount, payment_status)
     VALUES (5, 'VTE-OLD', 'sale', 1, 1, 'validated', '2026-11-30', 200, 200, 'paid')`,
  ).run();

  const data = getDashboard(db, "2026-12-04");
  assert.deepEqual(data.sales_month, { total: 1500, count: 2 });

  db.close();
});

test("les restes à encaisser/payer incluent la TVA du document", () => {
  const db = createDb();
  seed(db);
  db.prepare(
    `UPDATE trade_documents SET tva_rate = 20, total_amount = 1000, paid_amount = 400 WHERE id = 1`,
  ).run();

  const data = getDashboard(db, "2026-12-04");
  // 1 000 HT + 20 % − 400 payés = 800 restants.
  assert.deepEqual(data.receivables, { total: 800, count: 1 });
  // Le chiffre d'affaires reste exprimé en HT.
  assert.deepEqual(data.sales_today, { total: 1000, count: 1 });

  db.close();
});
