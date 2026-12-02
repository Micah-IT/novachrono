import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import {
  baseQuantity,
  explodeService,
  roundQuantity,
  wouldCreateCycle,
} from "../src/main/consumption.ts";

function dbWithPackaging() {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE article_packaging (
      id INTEGER PRIMARY KEY,
      base_unit_factor REAL NOT NULL
    );
    CREATE TABLE article_consumptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      article_id INTEGER NOT NULL,
      consumed_article_id INTEGER NOT NULL,
      consumed_packaging_id INTEGER,
      quantity REAL NOT NULL
    );
  `);
  db.prepare("INSERT INTO article_packaging (id, base_unit_factor) VALUES (1, 500)").run();
  return db;
}

test("unité de base : la quantité reste telle quelle", () => {
  const db = dbWithPackaging();
  const value = baseQuantity(db, {
    id: 1,
    article_id: 2,
    consumed_article_id: 1,
    consumed_packaging_id: null,
    quantity: 3,
  });
  assert.equal(value, 3);
  db.close();
});

test("conditionnement : conversion en unité de base", () => {
  const db = dbWithPackaging();
  const value = baseQuantity(db, {
    id: 1,
    article_id: 2,
    consumed_article_id: 1,
    consumed_packaging_id: 1,
    quantity: 2,
  });
  assert.equal(value, 1000);
  db.close();
});

test("conditionnement introuvable : erreur explicite", () => {
  const db = dbWithPackaging();
  assert.throws(
    () =>
      baseQuantity(db, {
        id: 1,
        article_id: 2,
        consumed_article_id: 1,
        consumed_packaging_id: 999,
        quantity: 1,
      }),
    /introuvable/,
  );
  db.close();
});

test("explodeService normalise toutes les lignes", () => {
  const db = dbWithPackaging();
  const insert = db.prepare(
    "INSERT INTO article_consumptions (article_id, consumed_article_id, consumed_packaging_id, quantity) VALUES (?,?,?,?)",
  );
  insert.run(2, 1, 1, 2); // 2 rames = 1000 feuilles
  insert.run(2, 3, null, 4); // 4 unités de base

  const lines = explodeService(db, 2);
  assert.equal(lines.length, 2);
  assert.equal(lines[0].base_quantity, 1000);
  assert.equal(lines[1].base_quantity, 4);
  db.close();
});

test("roundQuantity limite les erreurs flottantes", () => {
  assert.equal(roundQuantity(0.1 + 0.2), 0.3);
  assert.equal(roundQuantity(1.23456789), 1.234568);
});

test("détection de cycle de consommation", () => {
  const edges = [
    { article_id: 1, consumed_article_id: 2 },
    { article_id: 2, consumed_article_id: 3 },
  ];
  // 3 -> 1 fermerait la boucle 1 -> 2 -> 3 -> 1.
  assert.equal(wouldCreateCycle(edges, 3, 1), true);
  // 3 -> 4 ne ferme rien.
  assert.equal(wouldCreateCycle(edges, 3, 4), false);
  // Auto-consommation.
  assert.equal(wouldCreateCycle([], 5, 5), true);
  // Arête inverse directe déjà présente.
  assert.equal(wouldCreateCycle([{ article_id: 1, consumed_article_id: 2 }], 2, 1), true);
});
