import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import {
  createTradeDocument,
  validateTradeDocument,
} from "../src/main/trade.ts";
import { setLotSalePrice } from "../src/main/lot-prices.ts";
import { receiveStock } from "../src/main/stock.ts";

const SCHEMA = readFileSync(
  new URL("../src/main/schema.ts", import.meta.url),
  "utf8",
).match(/`([\s\S]*?)`/)?.[1];
if (!SCHEMA) throw new Error("SCHEMA introuvable dans schema.ts");

function createDb() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(SCHEMA);

  db.prepare("INSERT INTO units (code, name) VALUES ('u', 'unité')").run();
  db.prepare(
    "INSERT INTO articles (stockable, name, unit_id, min_stock) VALUES (1, 'Papier', 1, 0)",
  ).run();
  db.prepare("INSERT INTO stock_locations (name) VALUES ('Magasin')").run();
  db.prepare(
    "INSERT INTO partners (kind, name) VALUES ('supplier', 'Fournisseur')",
  ).run();
  return db;
}

test("valider un achat date le mouvement au moment réel, jamais dans le futur", () => {
  const db = createDb();
  const doc = createTradeDocument(db, {
    kind: "purchase",
    partner_id: 1,
    location_id: 1,
    date: new Date().toISOString().slice(0, 10),
    lines: [{ article_id: 1, packaging_id: null, quantity: 10, unit_price: 5 }],
  });

  const before = Date.now();
  validateTradeDocument(db, doc.id);
  const after = Date.now();

  const movement = db
    .prepare("SELECT occurred_at FROM stock_movements WHERE note = ?")
    .get(`Achat ${doc.reference}`);
  const occurredAt = new Date(
    `${movement.occurred_at.replace(" ", "T")}Z`,
  ).getTime();

  assert.ok(
    occurredAt >= before - 1000 && occurredAt <= after + 1000,
    `${movement.occurred_at} doit être l'heure de validation, pas une heure future.`,
  );
  db.close();
});

test("une vente peut être encaissée immédiatement à la création", () => {
  const db = createDb();
  const doc = createTradeDocument(db, {
    kind: "sale",
    partner_id: null,
    location_id: 1,
    date: new Date().toISOString().slice(0, 10),
    lines: [{ article_id: 1, packaging_id: null, quantity: 10, unit_price: 5 }],
    payment: { amount: 20, note: "Espèces" },
  });

  assert.equal(doc.total_amount, 50);
  assert.equal(doc.paid_amount, 20);
  assert.equal(doc.payment_status, "partial");
  assert.equal(doc.status, "draft");

  const payment = db
    .prepare("SELECT amount, note FROM trade_payments WHERE document_id = ?")
    .get(doc.id);
  assert.equal(payment.amount, 20);
  assert.equal(payment.note, "Espèces");
  db.close();
});

test("un encaissement supérieur au total est refusé sans créer la vente", () => {
  const db = createDb();
  assert.throws(
    () =>
      createTradeDocument(db, {
        kind: "sale",
        partner_id: null,
        location_id: 1,
        date: new Date().toISOString().slice(0, 10),
        lines: [{ article_id: 1, packaging_id: null, quantity: 1, unit_price: 5 }],
        payment: { amount: 6 },
      }),
    /dépasse le total/,
  );

  const count = db.prepare("SELECT COUNT(*) AS n FROM trade_documents").get().n;
  assert.equal(Number(count), 0);
  db.close();
});

test("un encaissement immédiat « total » suit le total recalculé du découpage FIFO", () => {
  const db = createDb();
  const doc = createTradeDocument(db, {
    kind: "sale",
    partner_id: null,
    location_id: 1,
    date: new Date().toISOString().slice(0, 10),
    lines: [{ article_id: 1, packaging_id: null, quantity: 10, unit_price: 5 }],
    payment: { amount: 0, full: true },
  });

  assert.equal(doc.total_amount, 50);
  assert.equal(doc.paid_amount, 50);
  assert.equal(doc.payment_status, "paid");
  db.close();
});

test("prix par lot et découpage automatique d'une vente FIFO multi-lots", () => {
  const db = createDb();
  // 1 carton = 10 unités de base ; prix catalogue 2 500 Ar.
  db.prepare(
    `INSERT INTO article_packaging
       (article_id, name, quantity_per_parent, base_unit_factor, unit_price)
     VALUES (1, 'Carton', 10, 10, 2500)`,
  ).run();
  const packagingId = 1;

  receiveStock(db, {
    article_id: 1,
    location_id: 1,
    packaging_id: null,
    quantity: 10,
    total_cost: 100,
    reference: "LOT-A",
  });
  receiveStock(db, {
    article_id: 1,
    location_id: 1,
    packaging_id: null,
    quantity: 10,
    total_cost: 120,
    reference: "LOT-B",
  });

  setLotSalePrice(db, {
    article_id: 1,
    reference: "LOT-A",
    packaging_id: packagingId,
    unit_price: 3000,
  });
  setLotSalePrice(db, {
    article_id: 1,
    reference: "LOT-B",
    packaging_id: packagingId,
    unit_price: 4000,
  });

  // 1,5 carton = 15 unités : 10 dans LOT-A, 5 dans LOT-B.
  const doc = createTradeDocument(db, {
    kind: "sale",
    partner_id: null,
    location_id: 1,
    date: new Date().toISOString().slice(0, 10),
    lines: [
      {
        article_id: 1,
        packaging_id: packagingId,
        quantity: 1.5,
        unit_price: 2500,
      },
    ],
  });

  const lines = db
    .prepare("SELECT * FROM trade_lines WHERE document_id = ? ORDER BY id")
    .all(doc.id);

  assert.equal(lines.length, 2, "la vente doit être découpée en deux lots");
  assert.deepEqual(
    lines.map((line) => ({
      reference: line.reference,
      quantity: line.quantity,
      unit_price: line.unit_price,
      line_total: line.line_total,
      locked: line.reference_locked,
    })),
    [
      { reference: "LOT-A", quantity: 1, unit_price: 3000, line_total: 3000, locked: 1 },
      { reference: "LOT-B", quantity: 0.5, unit_price: 4000, line_total: 2000, locked: 1 },
    ],
  );
  assert.equal(doc.total_amount, 5000);

  validateTradeDocument(db, doc.id);

  const remaining = db
    .prepare(
      `SELECT reference, SUM(remaining_base) AS total
       FROM stock_layers GROUP BY reference ORDER BY reference`,
    )
    .all();
  assert.deepEqual(
    remaining.map((row) => [row.reference, row.total]),
    [
      ["LOT-A", 0],
      ["LOT-B", 5],
    ],
  );
  db.close();
});

test("un lot sans prix explicite facture le prix du catalogue", () => {
  const db = createDb();
  db.prepare(
    `INSERT INTO article_packaging
       (article_id, name, quantity_per_parent, base_unit_factor, unit_price)
     VALUES (1, 'Carton', 10, 10, 2500)`,
  ).run();

  receiveStock(db, {
    article_id: 1,
    location_id: 1,
    packaging_id: null,
    quantity: 10,
    total_cost: 100,
    reference: "LOT-C",
  });

  const doc = createTradeDocument(db, {
    kind: "sale",
    partner_id: null,
    location_id: 1,
    date: new Date().toISOString().slice(0, 10),
    lines: [{ article_id: 1, packaging_id: 1, quantity: 1, unit_price: 2500 }],
  });

  const line = db
    .prepare("SELECT * FROM trade_lines WHERE document_id = ?")
    .get(doc.id);
  assert.equal(line.unit_price, 2500);
  assert.equal(doc.total_amount, 2500);
  db.close();
});
