import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import {
  addCashMovement,
  closeCashDay,
  getCurrentCashDay,
  openCashDay,
  requireOpenCashDay,
} from "../src/main/cash.ts";
import { addTradePayment, createTradeDocument } from "../src/main/trade.ts";

const SCHEMA = readFileSync(new URL("../src/main/schema.ts", import.meta.url), "utf8").match(
  /`([\s\S]*?)`/,
)?.[1];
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
  db.prepare("INSERT INTO partners (kind, name) VALUES ('supplier', 'Fournisseur')").run();
  db.prepare("INSERT INTO partners (kind, name) VALUES ('customer', 'Client')").run();
  return db;
}

function seedSaleWithPayment(db, paidAt, amount) {
  const doc = createTradeDocument(db, {
    kind: "sale",
    partner_id: 2,
    location_id: 1,
    date: paidAt,
    lines: [{ article_id: 1, packaging_id: null, quantity: 1, unit_price: amount }],
  });
  addTradePayment(db, { document_id: doc.id, amount, paid_at: paidAt });
  return doc;
}

function seedPurchaseWithPayment(db, paidAt, amount) {
  const doc = createTradeDocument(db, {
    kind: "purchase",
    partner_id: 1,
    location_id: 1,
    date: paidAt,
    lines: [{ article_id: 1, packaging_id: null, quantity: 1, unit_price: amount }],
  });
  addTradePayment(db, { document_id: doc.id, amount, paid_at: paidAt });
  return doc;
}

test("ouverture de journée : une seule journée ouverte à la fois", () => {
  const db = createDb();
  const day = openCashDay(db, { business_date: "2026-12-04", opening_amount: 100 });
  assert.equal(day.status, "open");
  assert.equal(day.business_date, "2026-12-04");
  assert.equal(day.opening_amount, 100);

  assert.throws(
    () => openCashDay(db, { business_date: "2026-12-05", opening_amount: 0 }),
    /déjà ouverte/,
  );
  db.close();
});

test("les paiements de la journée ouverte alimentent le théorique", () => {
  const db = createDb();
  openCashDay(db, { business_date: "2026-12-04", opening_amount: 100 });

  seedSaleWithPayment(db, "2026-12-04", 500);
  seedPurchaseWithPayment(db, "2026-12-04", 200);

  addCashMovement(db, {
    day_id: 1,
    kind: "in",
    amount: 50,
    reason: "Appoint",
  });
  addCashMovement(db, {
    day_id: 1,
    kind: "out",
    amount: 30,
    reason: "Retrait",
  });

  const current = getCurrentCashDay(db);
  assert.equal(current.summary.sales_in, 500);
  assert.equal(current.summary.purchases_out, 200);
  assert.equal(current.summary.manual_in, 50);
  assert.equal(current.summary.manual_out, 30);
  assert.equal(current.summary.expected, 420);

  const closed = closeCashDay(db, 1, { closing_counted: 400, closing_note: "Manque 20" });
  assert.equal(closed.status, "closed");
  assert.equal(closed.closing_theoretical, 420);
  assert.equal(closed.closing_counted, 400);
  assert.equal(closed.difference, -20);
  db.close();
});

test("un paiement ne peut être daté que sur la journée ouverte", () => {
  const db = createDb();
  openCashDay(db, { business_date: "2026-12-04", opening_amount: 0 });
  const doc = createTradeDocument(db, {
    kind: "sale",
    partner_id: 2,
    location_id: 1,
    date: "2026-12-05",
    lines: [{ article_id: 1, packaging_id: null, quantity: 1, unit_price: 10 }],
  });
  assert.throws(
    () => addTradePayment(db, { document_id: doc.id, amount: 10, paid_at: "2026-12-05" }),
    /journée ouverte est celle du 2026-12-04/,
  );
  db.close();
});

test("ventes et paiements sont bloqués sans journée ouverte", () => {
  const db = createDb();
  assert.throws(() => requireOpenCashDay(db), /Aucune journée de caisse n'est ouverte/);
  assert.throws(
    () =>
      createTradeDocument(db, {
        kind: "sale",
        partner_id: 2,
        location_id: 1,
        date: "2026-12-04",
        lines: [{ article_id: 1, packaging_id: null, quantity: 1, unit_price: 10 }],
      }),
    /Aucune journée de caisse n'est ouverte/,
  );
  db.close();
});

test("impossible d'ajouter un mouvement sur une journée clôturée", () => {
  const db = createDb();
  openCashDay(db, { business_date: "2026-12-04", opening_amount: 0 });
  closeCashDay(db, 1, { closing_counted: 0 });
  assert.throws(
    () => addCashMovement(db, { day_id: 1, kind: "in", amount: 10, reason: "Test" }),
    /journée clôturée/,
  );
  db.close();
});
