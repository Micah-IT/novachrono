import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import {
  cancelInventorySession,
  createInventorySession,
  getInventorySession,
  listInventorySessions,
  removeInventorySession,
  startInventorySession,
  updateInventoryLines,
  validateInventorySession,
} from "../src/main/inventory.ts";
import { receiveStock } from "../src/main/stock.ts";

const SCHEMA = readFileSync(new URL("../src/main/schema.ts", import.meta.url), "utf8").match(
  /`([\s\S]*?)`/,
)?.[1];
if (!SCHEMA) throw new Error("SCHEMA introuvable dans schema.ts");

function createDb() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(SCHEMA);

  db.prepare("INSERT INTO units (code, name) VALUES ('u', 'unité')").run();
  const article = db.prepare(
    "INSERT INTO articles (stockable, name, unit_id, min_stock) VALUES (?, ?, 1, 0)",
  );
  article.run(1, "Papier");
  article.run(1, "Couverture");
  article.run(0, "Impression");

  db.prepare("INSERT INTO stock_locations (name) VALUES ('Magasin')").run();
  db.prepare("INSERT INTO stock_locations (name) VALUES ('Atelier')").run();
  return db;
}

const PAPER = 1;
const COVER = 2;
const STORE = 1;

function receive(db, quantity, reference) {
  receiveStock(db, {
    article_id: PAPER,
    location_id: STORE,
    packaging_id: null,
    quantity,
    total_cost: quantity,
    reference,
  });
}

function remaining(db, articleId = PAPER, reference = null) {
  const row = db
    .prepare(
      `SELECT COALESCE(ROUND(SUM(remaining_base), 6), 0) AS qty
       FROM stock_layers
       WHERE article_id = ? AND location_id = ? AND reference IS ? AND remaining_base > 0`,
    )
    .get(articleId, STORE, reference);
  return Number(row.qty);
}

test("créer une session d'inventaire refuse un emplacement inconnu", () => {
  const db = createDb();
  assert.throws(
    () => createInventorySession(db, { location_id: 999, scope: "full" }),
    /Emplacement introuvable/,
  );
  assert.equal(listInventorySessions(db).length, 0);
  db.close();
});

test("démarrer une session photographie les lots du périmètre partiel", () => {
  const db = createDb();
  receive(db, 10, "LOT-A");
  receive(db, 5, "LOT-B");

  const session = createInventorySession(db, { location_id: STORE, scope: "partial" });
  assert.equal(session.status, "draft");

  const started = startInventorySession(db, session.id);
  assert.equal(started.status, "in_progress");

  const detail = getInventorySession(db, session.id);
  assert.deepEqual(
    detail.lines.map((line) => [line.lot_reference, line.expected_base, line.counted_base]),
    [
      ["LOT-A", 10, null],
      ["LOT-B", 5, null],
    ],
  );
  assert.equal(detail.session.line_count, 2);
  assert.equal(detail.session.counted_count, 0);
  db.close();
});

test("le périmètre complet ajoute les articles suivis sans stock", () => {
  const db = createDb();
  receive(db, 10, "LOT-A");

  const session = createInventorySession(db, { location_id: STORE, scope: "full" });
  startInventorySession(db, session.id);

  const detail = getInventorySession(db, session.id);
  const byArticle = new Map(detail.lines.map((line) => [line.article_id, line]));

  assert.equal(byArticle.get(PAPER).expected_base, 10);
  assert.equal(byArticle.get(COVER).expected_base, 0);
  assert.equal(byArticle.has(3), false, "un article non stockable ne doit pas être inventorié");
  db.close();
});

test("une session ne peut pas être démarrée deux fois", () => {
  const db = createDb();
  const session = createInventorySession(db, { location_id: STORE, scope: "partial" });
  startInventorySession(db, session.id);

  assert.throws(() => startInventorySession(db, session.id), /Action impossible/);
  db.close();
});

test("les quantités comptées doivent être positives ou nulles", () => {
  const db = createDb();
  receive(db, 10, "LOT-A");
  const session = createInventorySession(db, { location_id: STORE, scope: "partial" });
  startInventorySession(db, session.id);
  const [line] = getInventorySession(db, session.id).lines;

  assert.throws(
    () => updateInventoryLines(db, session.id, [{ id: line.id, counted_base: -1 }]),
    /supérieure ou égale à 0/,
  );
  db.close();
});

test("la validation exige que toutes les lignes soient comptées", () => {
  const db = createDb();
  receive(db, 10, "LOT-A");
  const session = createInventorySession(db, { location_id: STORE, scope: "partial" });
  startInventorySession(db, session.id);

  assert.throws(() => validateInventorySession(db, session.id), /non comptée/);
  assert.equal(getInventorySession(db, session.id).session.status, "in_progress");
  db.close();
});

test("valider applique les écarts d'inventaire au stock par lot", () => {
  const db = createDb();
  receive(db, 10, "LOT-A");
  receive(db, 5, "LOT-B");

  const session = createInventorySession(db, { location_id: STORE, scope: "partial" });
  startInventorySession(db, session.id);
  const lines = getInventorySession(db, session.id).lines;

  updateInventoryLines(
    db,
    session.id,
    lines.map((line) =>
      line.lot_reference === "LOT-A"
        ? { id: line.id, counted_base: 12 }
        : { id: line.id, counted_base: 3 },
    ),
  );

  const validated = validateInventorySession(db, session.id);
  assert.equal(validated.status, "validated");
  assert.equal(remaining(db, PAPER, "LOT-A"), 12);
  assert.equal(remaining(db, PAPER, "LOT-B"), 3);

  const movements = db
    .prepare(
      `SELECT kind, quantity_base, reference
       FROM stock_movements
       WHERE note = ? ORDER BY id`,
    )
    .all(`Inventaire ${session.reference}`);
  assert.deepEqual(
    movements.map((movement) => [movement.kind, movement.quantity_base, movement.reference]),
    [
      ["adjustment", 2, "LOT-A"],
      ["out", 2, "LOT-B"],
    ],
  );

  const detail = getInventorySession(db, session.id);
  assert.deepEqual(
    detail.lines.map((line) => [line.lot_reference, line.delta_base]),
    [
      ["LOT-A", 2],
      ["LOT-B", -2],
    ],
  );
  db.close();
});

test("la validation refuse un snapshot devenu obsolète", () => {
  const db = createDb();
  receive(db, 10, "LOT-A");
  const session = createInventorySession(db, { location_id: STORE, scope: "partial" });
  startInventorySession(db, session.id);
  const [line] = getInventorySession(db, session.id).lines;
  updateInventoryLines(db, session.id, [{ id: line.id, counted_base: 10 }]);

  receive(db, 5, "LOT-A");

  assert.throws(
    () => validateInventorySession(db, session.id),
    /Le stock a changé depuis le démarrage/,
  );
  assert.equal(getInventorySession(db, session.id).session.status, "in_progress");
  assert.equal(remaining(db, PAPER, "LOT-A"), 15);
  db.close();
});

test("annuler une session et supprimer une session non validée", () => {
  const db = createDb();
  const session = createInventorySession(db, { location_id: STORE, scope: "partial" });

  const cancelled = cancelInventorySession(db, session.id);
  assert.equal(cancelled.status, "cancelled");
  assert.throws(() => startInventorySession(db, session.id), /Action impossible/);

  removeInventorySession(db, session.id);
  assert.equal(listInventorySessions(db).length, 0);
  db.close();
});

test("une session validée ne peut être ni annulée ni supprimée", () => {
  const db = createDb();
  receive(db, 10, "LOT-A");
  const session = createInventorySession(db, { location_id: STORE, scope: "partial" });
  startInventorySession(db, session.id);
  const [line] = getInventorySession(db, session.id).lines;
  updateInventoryLines(db, session.id, [{ id: line.id, counted_base: 10 }]);
  validateInventorySession(db, session.id);

  assert.throws(() => cancelInventorySession(db, session.id), /Action impossible/);
  assert.throws(() => removeInventorySession(db, session.id), /session validée/);
  assert.equal(listInventorySessions(db)[0].status, "validated");
  db.close();
});
