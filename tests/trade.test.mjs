import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import {
  createTradeDocument,
  validateTradeDocument,
} from "../src/main/trade.ts";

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
