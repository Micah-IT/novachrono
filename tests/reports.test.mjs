import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { getMarginReport } from "../src/main/reports.ts";
import { receiveStock } from "../src/main/stock.ts";
import { createTradeDocument, validateTradeDocument } from "../src/main/trade.ts";

const SCHEMA = readFileSync(new URL("../src/main/schema.ts", import.meta.url), "utf8").match(
  /`([\s\S]*?)`/,
)?.[1];
if (!SCHEMA) throw new Error("SCHEMA introuvable dans schema.ts");

function createDb() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(SCHEMA);
  db.prepare(
    "INSERT INTO cash_days (business_date, status, opening_amount) VALUES (date('now'), 'open', 0)",
  ).run();
  db.prepare("INSERT INTO units (code, name) VALUES ('u', 'unité')").run();
  db.prepare(
    "INSERT INTO articles (stockable, name, unit_id, min_stock) VALUES (1, 'Papier', 1, 0)",
  ).run();
  db.prepare(
    "INSERT INTO articles (stockable, name, unit_id, min_stock) VALUES (1, 'Stylo', 1, 0)",
  ).run();
  db.prepare("INSERT INTO stock_locations (name) VALUES ('Magasin')").run();
  db.prepare("INSERT INTO stock_locations (name) VALUES ('Dépôt')").run();
  return db;
}

function receive(db, articleId, quantity, totalCost, locationId = 1, reference = null) {
  receiveStock(db, {
    article_id: articleId,
    location_id: locationId,
    packaging_id: null,
    quantity,
    total_cost: totalCost,
    reference,
    // Les entrées précèdent les ventes datées de janvier/février 2026.
    occurred_at: "2025-01-01T00:00:00.000Z",
  });
}

function sale(db, options = {}) {
  const document = createTradeDocument(db, {
    kind: "sale",
    partner_id: options.partner_id ?? null,
    location_id: options.location_id ?? 1,
    date: options.date ?? "2026-01-15",
    discount_rate: options.discount_rate ?? 0,
    lines: options.lines ?? [{ article_id: 1, packaging_id: null, quantity: 10, unit_price: 5 }],
  });
  validateTradeDocument(db, document.id);
  return document;
}

function byKey(report, key) {
  return report.rows.find((row) => row.key === key);
}

test("marge réelle : le coût suit les lots FIFO réellement sortis", () => {
  const db = createDb();
  receive(db, 1, 10, 10, 1, "LOT-A"); // 1,00 / unité
  receive(db, 1, 10, 20, 1, "LOT-B"); // 2,00 / unité

  sale(db, {
    lines: [{ article_id: 1, packaging_id: null, quantity: 15, unit_price: 5 }],
  });

  const report = getMarginReport(db, {
    from: "2026-01-01",
    to: "2026-01-31",
    group_by: "article",
  });

  assert.equal(report.totals.revenue, 75);
  assert.equal(report.totals.cost, 20, "10 × 1,00 + 5 × 2,00");
  assert.equal(report.totals.margin, 55);
  assert.equal(report.totals.margin_rate, 55 / 75);
  assert.equal(report.totals.quantity_base, 15);
  assert.equal(report.totals.document_count, 1);
  assert.equal(report.totals.line_count, 2, "la vente est découpée en deux lots");
  assert.equal(report.totals.uncosted_line_count, 0);

  const row = byKey(report, "article:1");
  assert.ok(row);
  assert.equal(row.revenue, 75);
  assert.equal(row.cost, 20);
  assert.equal(row.margin, 55);

  db.close();
});

test("la remise globale est répartie au prorata du CA de chaque ligne", () => {
  const db = createDb();
  receive(db, 1, 10, 10); // 1,00 / unité
  receive(db, 2, 10, 20); // 2,00 / unité

  const document = sale(db, {
    discount_rate: 10,
    lines: [
      { article_id: 1, packaging_id: null, quantity: 10, unit_price: 10 },
      { article_id: 2, packaging_id: null, quantity: 10, unit_price: 5 },
    ],
  });
  assert.equal(document.total_amount, 135);

  const report = getMarginReport(db, {
    from: "2026-01-01",
    to: "2026-01-31",
    group_by: "article",
  });

  assert.equal(report.totals.revenue, 135);
  assert.equal(report.totals.cost, 30);
  assert.equal(report.totals.margin, 105);

  const paper = byKey(report, "article:1");
  const pen = byKey(report, "article:2");
  assert.equal(paper.revenue, 90, "100 − 10 % de remise globale");
  assert.equal(paper.cost, 10);
  assert.equal(paper.margin, 80);
  assert.equal(pen.revenue, 45, "50 − 10 % de remise globale");
  assert.equal(pen.cost, 20);
  assert.equal(pen.margin, 25);

  db.close();
});

test("regroupement par client, jour et mois", () => {
  const db = createDb();
  const alice = Number(
    db.prepare("INSERT INTO partners (kind, name) VALUES ('customer', 'Alice')").run()
      .lastInsertRowid,
  );
  const bob = Number(
    db.prepare("INSERT INTO partners (kind, name) VALUES ('customer', 'Bob')").run()
      .lastInsertRowid,
  );
  receive(db, 1, 30, 30);

  sale(db, {
    partner_id: alice,
    date: "2026-01-10",
    lines: [{ article_id: 1, packaging_id: null, quantity: 5, unit_price: 10 }],
  });
  sale(db, {
    partner_id: bob,
    date: "2026-01-10",
    lines: [{ article_id: 1, packaging_id: null, quantity: 10, unit_price: 10 }],
  });
  sale(db, {
    partner_id: alice,
    date: "2026-02-03",
    lines: [{ article_id: 1, packaging_id: null, quantity: 5, unit_price: 10 }],
  });

  const byClient = getMarginReport(db, {
    from: "2026-01-01",
    to: "2026-02-28",
    group_by: "partner",
  });
  assert.equal(byClient.rows.length, 2);
  assert.equal(byKey(byClient, `partner:${alice}`).revenue, 100);
  assert.equal(byKey(byClient, `partner:${bob}`).revenue, 100);

  const byDay = getMarginReport(db, {
    from: "2026-01-01",
    to: "2026-02-28",
    group_by: "day",
  });
  assert.deepEqual(
    byDay.rows.map((row) => [row.key, row.revenue]),
    [
      ["2026-01-10", 150],
      ["2026-02-03", 50],
    ],
  );

  const byMonth = getMarginReport(db, {
    from: "2026-01-01",
    to: "2026-02-28",
    group_by: "month",
  });
  assert.deepEqual(
    byMonth.rows.map((row) => [row.key, row.revenue]),
    [
      ["2026-01", 150],
      ["2026-02", 50],
    ],
  );

  db.close();
});

test("filtres période, client, emplacement et brouillons ignorés", () => {
  const db = createDb();
  const alice = Number(
    db.prepare("INSERT INTO partners (kind, name) VALUES ('customer', 'Alice')").run()
      .lastInsertRowid,
  );
  receive(db, 1, 20, 40, 1);
  receive(db, 1, 20, 40, 2);

  sale(db, {
    partner_id: alice,
    date: "2026-01-05",
    location_id: 1,
    lines: [{ article_id: 1, packaging_id: null, quantity: 5, unit_price: 10 }],
  });
  sale(db, {
    date: "2026-03-05",
    location_id: 2,
    lines: [{ article_id: 1, packaging_id: null, quantity: 10, unit_price: 10 }],
  });

  const draft = createTradeDocument(db, {
    kind: "sale",
    partner_id: null,
    location_id: 1,
    date: "2026-01-20",
    lines: [{ article_id: 1, packaging_id: null, quantity: 5, unit_price: 10 }],
  });
  assert.equal(draft.status, "draft");

  const january = getMarginReport(db, {
    from: "2026-01-01",
    to: "2026-01-31",
    group_by: "article",
  });
  assert.equal(january.totals.revenue, 50, "le brouillon et mars sont exclus");
  assert.equal(january.totals.line_count, 1);

  const filteredByClient = getMarginReport(db, {
    from: "2026-01-01",
    to: "2026-03-31",
    group_by: "article",
    partner_id: alice,
  });
  assert.equal(filteredByClient.totals.revenue, 50);
  assert.equal(filteredByClient.totals.document_count, 1);

  const filteredByLocation = getMarginReport(db, {
    from: "2026-01-01",
    to: "2026-03-31",
    group_by: "article",
    location_id: 2,
  });
  assert.equal(filteredByLocation.totals.revenue, 100);
  assert.equal(filteredByLocation.totals.cost, 20, "les lots du dépôt uniquement");

  db.close();
});

test("les avoirs clients sont signalés mais non déduits de la marge", () => {
  const db = createDb();
  receive(db, 1, 10, 10);

  const document = sale(db, {
    lines: [{ article_id: 1, packaging_id: null, quantity: 5, unit_price: 10 }],
  });
  const credit = createTradeDocument(db, {
    kind: "sale",
    partner_id: null,
    location_id: 1,
    date: "2026-01-20",
    is_return: true,
    source_document_id: document.id,
    lines: [{ article_id: 1, packaging_id: null, quantity: 2, unit_price: 10 }],
  });
  validateTradeDocument(db, credit.id);

  const report = getMarginReport(db, {
    from: "2026-01-01",
    to: "2026-01-31",
    group_by: "article",
  });

  assert.equal(report.totals.revenue, 50, "l'avoir ne réduit pas le CA");
  assert.equal(report.totals.cost, 5);
  assert.equal(report.totals.margin, 45);
  assert.deepEqual(report.returns, { revenue: 20, document_count: 1 });

  db.close();
});

test("une ligne sans coût FIFO est isolée au lieu de fausser la marge", () => {
  const db = createDb();
  receive(db, 1, 20, 20);
  receive(db, 2, 5, 5);

  const document = sale(db, {
    lines: [
      { article_id: 1, packaging_id: null, quantity: 5, unit_price: 10 },
      { article_id: 2, packaging_id: null, quantity: 5, unit_price: 10 },
    ],
  });
  // Simule une vente antérieure au suivi : le mouvement existe mais n'est plus rattaché.
  db.prepare(
    `UPDATE stock_movements SET trade_line_id = NULL
      WHERE trade_line_id IN (SELECT id FROM trade_lines WHERE document_id = ? AND article_id = 2)`,
  ).run(document.id);

  const report = getMarginReport(db, {
    from: "2026-01-01",
    to: "2026-01-31",
    group_by: "article",
  });

  assert.equal(report.totals.revenue, 100);
  assert.equal(report.totals.cost, 5, "seule la ligne correctement liée apporte son coût");
  assert.equal(report.totals.uncosted_line_count, 1);
  assert.equal(report.totals.uncosted_revenue, 50);

  db.close();
});

test("les bornes de dates sont validées", () => {
  const db = createDb();
  assert.throws(
    () => getMarginReport(db, { from: "2026-02-01", to: "2026-01-01", group_by: "article" }),
    /précéder/,
  );
  assert.throws(
    () => getMarginReport(db, { from: "01/01/2026", to: "2026-01-31", group_by: "article" }),
    /AAAA-MM-JJ/,
  );
  db.close();
});
