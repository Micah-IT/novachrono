import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { migrate } from "../src/main/migrations.ts";

const SCHEMA = readFileSync(new URL("../src/main/schema.ts", import.meta.url), "utf8").match(
  /`([\s\S]*?)`/,
)?.[1];
if (!SCHEMA) throw new Error("SCHEMA introuvable dans schema.ts");

function withDb(fn) {
  const dir = mkdtempSync(join(tmpdir(), "novachrono-test-"));
  const path = join(dir, "novachrono.db");
  const db = new DatabaseSync(path);
  try {
    db.exec("PRAGMA foreign_keys = ON");
    return fn(db);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

function columns(db, table) {
  return new Set(
    db
      .prepare(`PRAGMA table_info(${table})`)
      .all()
      .map((row) => row.name),
  );
}

function count(db, table) {
  return Number(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n);
}

test("ancienne base : donnÃ©es conservÃ©es, kind migrÃ© vers stockable", () => {
  withDb((db) => {
    db.exec(`
      CREATE TABLE article_categories (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, parent_id INTEGER, description TEXT);
      CREATE TABLE units (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL);
      CREATE TABLE packaging (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL);
      CREATE TABLE articles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kind TEXT NOT NULL DEFAULT 'product' CHECK (kind IN ('product','service')),
        name TEXT NOT NULL, description TEXT, category_id INTEGER, unit_id INTEGER
      );
      CREATE TABLE article_packaging (
        id INTEGER PRIMARY KEY AUTOINCREMENT, article_id INTEGER NOT NULL,
        packaging_id INTEGER, name TEXT NOT NULL, parent_id INTEGER,
        quantity_per_parent REAL NOT NULL DEFAULT 1, base_unit_factor REAL NOT NULL DEFAULT 1,
        UNIQUE(article_id, name)
      );
    `);
    db.prepare("INSERT INTO articles (kind, name) VALUES ('product', 'Papier')").run();
    db.prepare("INSERT INTO articles (kind, name) VALUES ('service', 'Impression')").run();

    let backupLabel = null;
    const result = migrate(db, {
      schema: SCHEMA,
      backup: (label) => {
        backupLabel = label;
        return "backup.db";
      },
    });

    assert.deepEqual(result.applied, [
      "schema-initial",
      "articles-stock-fields",
      "consumption-packaging-level",
      "stock-fifo",
      "stock-lots",
      "inventory-sessions",
      "trade-documents",
      "trade-line-reference",
      "trade-contact-and-optional-client",
      "trade-payments",
      "trade-movement-dates",
      "packaging-sale-price",
      "lot-sale-prices",
      "audit-log",
      "audit-before-after",
      "cash-days",
      "company-settings",
      "auth-users-roles",
      "trade-returns-and-payment-method",
      "expenses",
      "auth-sessions",
      "commercial-documents-quotes",
      "trade-line-and-global-discounts",
      "trade-line-cost-link",
    ]);
    assert.equal(backupLabel, "pre-migration");

    const cols = columns(db, "articles");
    assert.equal(cols.has("kind"), false);
    assert.equal(cols.has("stockable"), true);
    assert.equal(cols.has("unit_price"), true);
    assert.equal(cols.has("min_stock"), true);
    assert.equal(columns(db, "article_consumptions").has("consumed_packaging_id"), true);
    assert.equal(columns(db, "stock_movements").has("service_quantity"), true);

    const paper = db.prepare("SELECT * FROM articles WHERE name = 'Papier'").get();
    const service = db.prepare("SELECT * FROM articles WHERE name = 'Impression'").get();
    assert.equal(paper.stockable, 1);
    assert.equal(service.stockable, 0);
    assert.equal(count(db, "article_consumptions"), 0);
  });
});

test("base dÃ©jÃ  migrÃ©e : aucune perte, versions enregistrÃ©es une fois", () => {
  withDb((db) => {
    db.exec(SCHEMA);
    db.prepare(
      "INSERT INTO articles (name, stockable, unit_price, min_stock) VALUES (?, 1, 100, 2)",
    ).run("Couverture");

    const first = migrate(db, { schema: SCHEMA, backup: () => "backup.db" });
    assert.equal(first.applied.length, 24);
    const row = db.prepare("SELECT * FROM articles WHERE name = 'Couverture'").get();
    assert.equal(row.stockable, 1);
    assert.equal(row.unit_price, 100);

    const second = migrate(db, { schema: SCHEMA });
    assert.deepEqual(second.applied, []);
    assert.equal(second.backupPath, null);
  });
});

test("base neuve : contraintes de consommation actives", () => {
  withDb((db) => {
    const first = migrate(db, { schema: SCHEMA });
    assert.equal(first.applied.length, 24);
    assert.equal(first.backupPath, null);
    assert.equal(count(db, "schema_migrations"), 24);
    assert.equal(columns(db, "articles").has("kind"), false);
    assert.equal(columns(db, "article_consumptions").has("consumed_packaging_id"), true);
    assert.equal(columns(db, "stock_movements").has("service_quantity"), true);
    assert.equal(columns(db, "stock_movements").has("reference_locked"), true);
    assert.equal(columns(db, "stock_layers").has("reference"), true);
    assert.equal(columns(db, "article_packaging").has("unit_price"), true);
    assert.equal(columns(db, "trade_lines").has("reference"), true);
    assert.equal(columns(db, "trade_lines").has("reference_locked"), true);
    assert.equal(columns(db, "trade_documents").has("contact_name"), true);
    assert.equal(columns(db, "trade_documents").has("contact_phone"), true);
    assert.equal(columns(db, "trade_documents").has("paid_amount"), true);
    assert.equal(columns(db, "trade_documents").has("payment_status"), true);
    assert.equal(columns(db, "trade_payments").has("paid_at"), true);
    assert.equal(columns(db, "article_packaging").has("unit_price"), true);
    assert.equal(columns(db, "roles").has("permissions"), true);
    assert.equal(columns(db, "users").has("password_hash"), true);
    assert.equal(columns(db, "users").has("last_login_at"), true);
    assert.equal(columns(db, "expense_categories").has("name"), true);
    assert.equal(columns(db, "expenses").has("category_id"), true);
    assert.equal(columns(db, "expenses").has("method"), true);

    db.prepare("INSERT INTO articles (name) VALUES ('A')").run();
    db.prepare("INSERT INTO articles (name) VALUES ('B')").run();
    const a = db.prepare("SELECT id FROM articles WHERE name = 'A'").get().id;
    const b = db.prepare("SELECT id FROM articles WHERE name = 'B'").get().id;

    assert.throws(() =>
      db
        .prepare(
          "INSERT INTO article_consumptions (article_id, consumed_article_id, quantity) VALUES (?,?,0)",
        )
        .run(a, b),
    );

    db.prepare(
      "INSERT INTO article_consumptions (article_id, consumed_article_id, quantity) VALUES (?,?,1)",
    ).run(a, b);
    assert.throws(() =>
      db
        .prepare(
          "INSERT INTO article_consumptions (article_id, consumed_article_id, quantity) VALUES (?,?,2)",
        )
        .run(a, b),
    );

    db.prepare("DELETE FROM articles WHERE id = ?").run(b);
    assert.equal(count(db, "article_consumptions"), 0);
  });
});

test("migration 3 : conditionnement ajoutÃ© sur une base existante", () => {
  withDb((db) => {
    // Ã‰tat laissÃ© par la version prÃ©cÃ©dente : consommation sans conditionnement.
    db.exec(`
      CREATE TABLE articles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        stockable INTEGER NOT NULL DEFAULT 0 CHECK (stockable IN (0,1)),
        unit_price REAL NOT NULL DEFAULT 0,
        min_stock REAL NOT NULL DEFAULT 0,
        name TEXT NOT NULL, description TEXT, category_id INTEGER, unit_id INTEGER
      );
      CREATE TABLE article_packaging (
        id INTEGER PRIMARY KEY AUTOINCREMENT, article_id INTEGER NOT NULL,
        packaging_id INTEGER, name TEXT NOT NULL, parent_id INTEGER,
        quantity_per_parent REAL NOT NULL DEFAULT 1, base_unit_factor REAL NOT NULL DEFAULT 1,
        UNIQUE(article_id, name)
      );
      CREATE TABLE article_consumptions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        article_id INTEGER NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
        consumed_article_id INTEGER NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
        quantity REAL NOT NULL DEFAULT 1 CHECK (quantity > 0),
        UNIQUE(article_id, consumed_article_id)
      );
    `);
    db.prepare("INSERT INTO articles (name, stockable) VALUES ('Impression', 0)").run();
    db.prepare("INSERT INTO articles (name, stockable) VALUES ('Papier', 1)").run();
    db.prepare(
      "INSERT INTO article_consumptions (article_id, consumed_article_id, quantity) VALUES (1, 2, 1)",
    ).run();

    const result = migrate(db, { schema: SCHEMA });
    assert.deepEqual(result.applied, [
      "schema-initial",
      "articles-stock-fields",
      "consumption-packaging-level",
      "stock-fifo",
      "stock-lots",
      "inventory-sessions",
      "trade-documents",
      "trade-line-reference",
      "trade-contact-and-optional-client",
      "trade-payments",
      "trade-movement-dates",
      "packaging-sale-price",
      "lot-sale-prices",
      "audit-log",
      "audit-before-after",
      "cash-days",
      "company-settings",
      "auth-users-roles",
      "trade-returns-and-payment-method",
      "expenses",
      "auth-sessions",
      "commercial-documents-quotes",
      "trade-line-and-global-discounts",
      "trade-line-cost-link",
    ]);
    assert.equal(columns(db, "article_consumptions").has("consumed_packaging_id"), true);
    assert.equal(columns(db, "stock_layers").has("remaining_base"), true);

    const row = db.prepare("SELECT * FROM article_consumptions WHERE id = 1").get();
    assert.equal(row.quantity, 1);
    assert.equal(row.consumed_packaging_id, null);
  });
});

test("conditionnement consommÃ© : conversion et suppression protÃ©gÃ©e", () => {
  withDb((db) => {
    migrate(db, { schema: SCHEMA });
    db.prepare("INSERT INTO articles (name, stockable) VALUES ('Impression', 0)").run();
    db.prepare("INSERT INTO articles (name, stockable) VALUES ('Papier', 1)").run();
    db.prepare(
      "INSERT INTO article_packaging (article_id, name, quantity_per_parent, base_unit_factor) VALUES (2, 'Rame', 500, 500)",
    ).run();
    db.prepare(
      "INSERT INTO article_consumptions (article_id, consumed_article_id, consumed_packaging_id, quantity) VALUES (1, 2, 1, 2)",
    ).run();

    const line = db
      .prepare(
        `SELECT ac.quantity * ap.base_unit_factor AS base
         FROM article_consumptions ac
         JOIN article_packaging ap ON ap.id = ac.consumed_packaging_id`,
      )
      .get();
    assert.equal(line.base, 1000);

    // Le niveau est retenu par la consommation (ON DELETE RESTRICT).
    assert.throws(() => db.prepare("DELETE FROM article_packaging WHERE id = 1").run());

    db.prepare("DELETE FROM article_consumptions").run();
    db.prepare("DELETE FROM article_packaging WHERE id = 1").run();
  });
});

test("Ã©chec en cours de migration : rollback de la migration fautive", () => {
  withDb((db) => {
    // Base ancienne complÃ¨te, avec un index sur kind qui empÃªchera DROP COLUMN.
    db.exec(`
      CREATE TABLE article_categories (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, parent_id INTEGER, description TEXT);
      CREATE TABLE units (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL);
      CREATE TABLE packaging (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL);
      CREATE TABLE articles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kind TEXT NOT NULL DEFAULT 'product' CHECK (kind IN ('product','service')),
        name TEXT NOT NULL, description TEXT, category_id INTEGER, unit_id INTEGER
      );
      CREATE TABLE article_packaging (
        id INTEGER PRIMARY KEY AUTOINCREMENT, article_id INTEGER NOT NULL,
        packaging_id INTEGER, name TEXT NOT NULL, parent_id INTEGER,
        quantity_per_parent REAL NOT NULL DEFAULT 1, base_unit_factor REAL NOT NULL DEFAULT 1,
        UNIQUE(article_id, name)
      );
      CREATE INDEX idx_kind ON articles(kind);
    `);
    db.prepare("INSERT INTO articles (kind, name) VALUES ('product', 'X')").run();

    assert.throws(() => migrate(db, { schema: SCHEMA }));

    // La migration 1 est validÃ©e, la 2 Ã©choue puis est annulÃ©e intÃ©gralement.
    const versions = db
      .prepare("SELECT version FROM schema_migrations ORDER BY version")
      .all()
      .map((row) => row.version);
    assert.deepEqual(versions, [1]);

    const cols = columns(db, "articles");
    assert.equal(cols.has("kind"), true);
    assert.equal(cols.has("stockable"), false);
    assert.equal(cols.has("unit_price"), false);
    assert.equal(cols.has("min_stock"), false);
  });
});

test("migration 5 : rÃ©fÃ©rence des lots ajoutÃ©e sur une base v4", () => {
  withDb((db) => {
    db.exec(`
      CREATE TABLE stock_movements (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        occurred_at TEXT NOT NULL DEFAULT (datetime('now')),
        kind TEXT NOT NULL,
        article_id INTEGER NOT NULL,
        location_id INTEGER NOT NULL,
        related_location_id INTEGER,
        quantity_base REAL NOT NULL,
        unit_cost_base REAL NOT NULL DEFAULT 0,
        total_cost REAL NOT NULL DEFAULT 0,
        packaging_id INTEGER,
        input_quantity REAL,
        reference TEXT,
        note TEXT,
        group_id TEXT,
        service_article_id INTEGER,
        service_quantity REAL
      );
      CREATE TABLE stock_layers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        movement_id INTEGER NOT NULL,
        article_id INTEGER NOT NULL,
        location_id INTEGER NOT NULL,
        quantity_base_initial REAL NOT NULL,
        remaining_base REAL NOT NULL,
        unit_cost_base REAL NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT INTO schema_migrations (version, name) VALUES
        (1, 'schema-initial'),
        (2, 'articles-stock-fields'),
        (3, 'consumption-packaging-level'),
        (4, 'stock-fifo');
    `);
    db.prepare(
      `INSERT INTO stock_movements (kind, article_id, location_id, quantity_base, reference)
       VALUES ('in', 1, 1, 10, 'F-001')`,
    ).run();
    db.prepare(
      `INSERT INTO stock_layers
         (movement_id, article_id, location_id, quantity_base_initial, remaining_base, unit_cost_base)
       VALUES (1, 1, 1, 10, 10, 2)`,
    ).run();

    const result = migrate(db, { schema: SCHEMA });

    assert.deepEqual(result.applied, [
      "stock-lots",
      "inventory-sessions",
      "trade-documents",
      "trade-line-reference",
      "trade-contact-and-optional-client",
      "trade-payments",
      "trade-movement-dates",
      "packaging-sale-price",
      "lot-sale-prices",
      "audit-log",
      "audit-before-after",
      "cash-days",
      "company-settings",
      "auth-users-roles",
      "trade-returns-and-payment-method",
      "expenses",
      "auth-sessions",
      "commercial-documents-quotes",
      "trade-line-and-global-discounts",
      "trade-line-cost-link",
    ]);
    assert.equal(columns(db, "stock_movements").has("reference_locked"), true);
    assert.equal(columns(db, "stock_layers").has("reference"), true);
    const layer = db.prepare("SELECT reference FROM stock_layers WHERE id = 1").get();
    assert.equal(layer.reference, "F-001");
  });
});

test("migration 11 : mouvement d'achat futur recalÃ© sur la validation", () => {
  withDb((db) => {
    db.exec(SCHEMA);
    db.exec(
      "CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT (datetime('now')))",
    );
    for (let version = 1; version <= 10; version += 1) {
      db.prepare("INSERT INTO schema_migrations (version, name) VALUES (?, ?)").run(
        version,
        `migration-${version}`,
      );
    }

    db.prepare("INSERT INTO stock_locations (name) VALUES ('Magasin')").run();
    db.prepare("INSERT INTO articles (name, stockable) VALUES ('Papier', 1)").run();
    db.prepare("INSERT INTO partners (kind, name) VALUES ('supplier', 'Fournisseur')").run();
    db.prepare(
      `INSERT INTO trade_documents
         (reference, kind, partner_id, location_id, status, date, validated_at)
       VALUES ('ACH-2026-0001', 'purchase', 1, 1, 'validated', '2026-12-04', '2026-12-04 03:00:00')`,
    ).run();
    db.prepare(
      `INSERT INTO stock_movements (kind, article_id, location_id, quantity_base, note, occurred_at)
       VALUES ('in', 1, 1, 10, 'Achat ACH-2026-0001', '2999-01-01 00:00:00')`,
    ).run();

    const result = migrate(db, { schema: SCHEMA });

    assert.deepEqual(result.applied, [
      "trade-movement-dates",
      "packaging-sale-price",
      "lot-sale-prices",
      "audit-log",
      "audit-before-after",
      "cash-days",
      "company-settings",
      "auth-users-roles",
      "trade-returns-and-payment-method",
      "expenses",
      "auth-sessions",
      "commercial-documents-quotes",
      "trade-line-and-global-discounts",
      "trade-line-cost-link",
    ]);
    const movement = db.prepare("SELECT occurred_at FROM stock_movements WHERE id = 1").get();
    assert.equal(movement.occurred_at, "2026-12-04 03:00:00");
  });
});

test("migration 12 : prix de vente ajoutÃ© aux conditionnements existants", () => {
  withDb((db) => {
    db.exec(`
      CREATE TABLE article_packaging (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        article_id INTEGER NOT NULL,
        packaging_id INTEGER,
        name TEXT NOT NULL,
        parent_id INTEGER,
        quantity_per_parent REAL NOT NULL DEFAULT 1,
        base_unit_factor REAL NOT NULL DEFAULT 1,
        UNIQUE(article_id, name)
      );
      CREATE TABLE schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT INTO schema_migrations (version, name) VALUES
        (1, 'schema-initial'),
        (2, 'articles-stock-fields'),
        (3, 'consumption-packaging-level'),
        (4, 'stock-fifo'),
        (5, 'stock-lots'),
        (6, 'inventory-sessions'),
        (7, 'trade-documents'),
        (8, 'trade-line-reference'),
        (9, 'trade-contact-and-optional-client'),
        (10, 'trade-payments'),
        (11, 'trade-movement-dates');
    `);
    db.prepare(
      `INSERT INTO article_packaging (article_id, name, quantity_per_parent, base_unit_factor)
       VALUES (1, 'Carton', 100, 100)`,
    ).run();

    const result = migrate(db, { schema: SCHEMA });

    assert.deepEqual(result.applied, [
      "packaging-sale-price",
      "lot-sale-prices",
      "audit-log",
      "audit-before-after",
      "cash-days",
      "company-settings",
      "auth-users-roles",
      "trade-returns-and-payment-method",
      "expenses",
      "auth-sessions",
      "commercial-documents-quotes",
      "trade-line-and-global-discounts",
      "trade-line-cost-link",
    ]);
    assert.equal(columns(db, "article_packaging").has("unit_price"), true);
    assert.equal(columns(db, "lot_sale_prices").has("unit_price"), true);
    const row = db.prepare("SELECT unit_price FROM article_packaging WHERE id = 1").get();
    assert.equal(row.unit_price, 0);
  });
});
