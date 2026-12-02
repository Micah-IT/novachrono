import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import {
  issueStock,
  receiveStock,
  runService,
  stockLevels,
  stockMovements,
  toBaseQuantity,
  transferStock,
} from "../src/main/stock.ts";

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
  const article = db.prepare(
    "INSERT INTO articles (stockable, name, unit_id, min_stock) VALUES (?,?,?,?)",
  );
  article.run(1, "Papier", 1, 10);
  article.run(0, "Impression", 1, 0);
  article.run(1, "Couverture", 1, 0);
  article.run(1, "Spirale", 1, 0);

  db.prepare("INSERT INTO stock_locations (name) VALUES ('Magasin')").run();
  db.prepare("INSERT INTO stock_locations (name) VALUES ('Atelier')").run();

  db.prepare(
    "INSERT INTO article_packaging (article_id, name, quantity_per_parent, base_unit_factor) VALUES (1, 'Rame', 500, 500)",
  ).run();
  db.prepare(
    "INSERT INTO article_consumptions (article_id, consumed_article_id, quantity) VALUES (2, 1, 2)",
  ).run();
  db.prepare(
    "INSERT INTO article_consumptions (article_id, consumed_article_id, quantity) VALUES (2, 3, 1)",
  ).run();
  db.prepare(
    "INSERT INTO article_consumptions (article_id, consumed_article_id, quantity) VALUES (2, 4, 1)",
  ).run();

  return db;
}

const PAPER = 1;
const PRINT = 2;
const COVER = 3;
const SPIRAL = 4;
const STORE = 1;
const WORKSHOP = 2;

function remaining(db, articleId, locationId = STORE) {
  return db
    .prepare(
      `SELECT COALESCE(SUM(remaining_base), 0) AS total
       FROM stock_layers WHERE article_id = ? AND location_id = ?`,
    )
    .get(articleId, locationId).total;
}

test("conversion d'un conditionnement vers l'unité de base", () => {
  const db = createDb();
  assert.equal(toBaseQuantity(db, PAPER, 1, 2), 1000);
  assert.equal(toBaseQuantity(db, PAPER, null, 3), 3);
  assert.throws(() => toBaseQuantity(db, COVER, 1, 1), /n'appartient pas/);
  db.close();
});

test("entrée : couche FIFO au coût réel", () => {
  const db = createDb();
  const movement = receiveStock(db, {
    article_id: PAPER,
    location_id: STORE,
    packaging_id: 1,
    quantity: 2,
    total_cost: 50000,
  });

  assert.equal(movement.kind, "in");
  assert.equal(movement.quantity_base, 1000);
  assert.equal(movement.unit_cost_base, 50);
  assert.equal(movement.total_cost, 50000);

  const level = stockLevels(db).find(
    (row) => row.article_id === PAPER && row.location_id === STORE,
  );
  assert.equal(level.quantity_base, 1000);
  assert.equal(level.value, 50000);
  db.close();
});

test("sortie FIFO : plus ancienne couche d'abord, stock négatif refusé", () => {
  const db = createDb();
  receiveStock(db, {
    article_id: PAPER,
    location_id: STORE,
    packaging_id: 1,
    quantity: 1,
    total_cost: 25000,
  }); // 500 à 50
  receiveStock(db, {
    article_id: PAPER,
    location_id: STORE,
    packaging_id: 1,
    quantity: 1,
    total_cost: 30000,
  }); // 500 à 60

  const first = issueStock(db, {
    article_id: PAPER,
    location_id: STORE,
    packaging_id: null,
    quantity: 600,
  });
  assert.equal(first.total_cost, 31000); // 500 × 50 + 100 × 60

  const layers = db
    .prepare("SELECT * FROM stock_layers ORDER BY id")
    .all();
  assert.equal(layers[0].remaining_base, 0);
  assert.equal(layers[1].remaining_base, 400);

  issueStock(db, {
    article_id: PAPER,
    location_id: STORE,
    packaging_id: null,
    quantity: 400,
  });
  assert.equal(remaining(db, PAPER), 0);
  assert.equal(
    stockLevels(db).find(
      (row) => row.article_id === PAPER && row.location_id === STORE,
    ).quantity_base,
    0,
  );

  assert.throws(
    () =>
      issueStock(db, {
        article_id: PAPER,
        location_id: STORE,
        packaging_id: null,
        quantity: 1,
      }),
    /Stock insuffisant/,
  );
  db.close();
});

test("transfert : conserve les coûts et les couches", () => {
  const db = createDb();
  receiveStock(db, {
    article_id: PAPER,
    location_id: STORE,
    packaging_id: null,
    quantity: 100,
    total_cost: 1000,
  });

  const movements = transferStock(db, {
    article_id: PAPER,
    from_location_id: STORE,
    to_location_id: WORKSHOP,
    packaging_id: null,
    quantity: 60,
  });

  assert.equal(movements.length, 2);
  assert.equal(movements[0].kind, "transfer_out");
  assert.equal(movements[1].kind, "transfer_in");
  assert.equal(movements[0].group_id, movements[1].group_id);
  assert.equal(remaining(db, PAPER, STORE), 40);
  assert.equal(remaining(db, PAPER, WORKSHOP), 60);

  const targetLayer = db
    .prepare("SELECT * FROM stock_layers WHERE location_id = ?")
    .get(WORKSHOP);
  assert.equal(targetLayer.unit_cost_base, 10);
  db.close();
});

test("service : sorties groupées et refus global si un composant manque", () => {
  const db = createDb();
  receiveStock(db, {
    article_id: COVER,
    location_id: STORE,
    packaging_id: null,
    quantity: 2,
    total_cost: 2000,
  });
  receiveStock(db, {
    article_id: SPIRAL,
    location_id: STORE,
    packaging_id: null,
    quantity: 2,
    total_cost: 1000,
  });
  // Papier manquant : rien ne doit être écrit.
  assert.throws(
    () =>
      runService(db, {
        service_article_id: PRINT,
        location_id: STORE,
        quantity: 1,
      }),
    /Stock insuffisant/,
  );
  assert.equal(
    stockMovements(db).filter((movement) => movement.kind === "service").length,
    0,
  );
  assert.equal(remaining(db, COVER), 2);

  receiveStock(db, {
    article_id: PAPER,
    location_id: STORE,
    packaging_id: null,
    quantity: 10,
    total_cost: 500,
  });

  const movements = runService(db, {
    service_article_id: PRINT,
    location_id: STORE,
    quantity: 2,
    reference: "Commande 12",
  });

  assert.equal(movements.length, 3);
  assert.ok(movements.every((movement) => movement.kind === "service"));
  assert.ok(movements.every((movement) => movement.service_article_id === PRINT));
  assert.equal(new Set(movements.map((movement) => movement.group_id)).size, 1);
  assert.equal(movements.every((movement) => movement.service_quantity === 2), true);
  assert.equal(remaining(db, PAPER), 6);
  assert.equal(remaining(db, COVER), 0);
  assert.equal(remaining(db, SPIRAL), 0);
  db.close();
});

test("niveaux : les articles stockables apparaissent à zéro par emplacement", () => {
  const db = createDb();
  const levels = stockLevels(db);
  assert.equal(levels.length, 3 * 2); // 3 articles stockables × 2 emplacements
  assert.ok(levels.every((row) => row.quantity_base === 0));
  assert.ok(levels.every((row) => row.value === 0));
  db.close();
});

test("journal enrichi : noms d'articles, emplacements et conditionnements", () => {
  const db = createDb();
  receiveStock(db, {
    article_id: PAPER,
    location_id: STORE,
    packaging_id: 1,
    quantity: 1,
    total_cost: 25000,
    reference: "Facture 1",
  });

  const [movement] = stockMovements(db);
  assert.equal(movement.article_name, "Papier");
  assert.equal(movement.location_name, "Magasin");
  assert.equal(movement.packaging_name, "Rame");
  assert.equal(movement.reference, "Facture 1");
  db.close();
});
