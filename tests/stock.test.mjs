import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import {
  issueStock,
  receiveStock,
  removeStockMovement,
  runService,
  stockLevels,
  stockLotDetails,
  stockLots,
  stockMovements,
  stockReferences,
  toBaseQuantity,
  transferStock,
  updateStockMovement,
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

test("modifier une entrée recalcule la couche et le coût unitaire", () => {
  const db = createDb();
  const entry = receiveStock(db, {
    article_id: PAPER,
    location_id: STORE,
    packaging_id: 1,
    quantity: 1,
    total_cost: 25000,
  });

  const updated = updateStockMovement(db, entry.id, {
    packaging_id: 1,
    quantity: 2,
    total_cost: 60000,
  });

  assert.equal(updated.quantity_base, 1000);
  assert.equal(updated.unit_cost_base, 60);
  const level = stockLevels(db).find(
    (row) => row.article_id === PAPER && row.location_id === STORE,
  );
  assert.equal(level.quantity_base, 1000);
  assert.equal(level.value, 60000);
  db.close();
});

test("modifier une sortie recalcule les allocations FIFO", () => {
  const db = createDb();
  receiveStock(db, {
    article_id: PAPER,
    location_id: STORE,
    packaging_id: null,
    quantity: 500,
    total_cost: 25000,
  });
  receiveStock(db, {
    article_id: PAPER,
    location_id: STORE,
    packaging_id: null,
    quantity: 500,
    total_cost: 30000,
  });
  const out = issueStock(db, {
    article_id: PAPER,
    location_id: STORE,
    packaging_id: null,
    quantity: 600,
  });
  assert.equal(out.total_cost, 31000);

  const updated = updateStockMovement(db, out.id, {
    packaging_id: null,
    quantity: 100,
  });

  assert.equal(updated.quantity_base, 100);
  assert.equal(updated.total_cost, 5000); // 100 × 50, plus ancienne couche
  assert.equal(remaining(db, PAPER), 900);
  db.close();
});

test("supprimer une sortie restaure le stock", () => {
  const db = createDb();
  receiveStock(db, {
    article_id: PAPER,
    location_id: STORE,
    packaging_id: null,
    quantity: 500,
    total_cost: 25000,
  });
  const out = issueStock(db, {
    article_id: PAPER,
    location_id: STORE,
    packaging_id: null,
    quantity: 200,
  });

  removeStockMovement(db, out.id);

  assert.equal(remaining(db, PAPER), 500);
  assert.equal(stockMovements(db).filter((row) => row.kind === "out").length, 0);
  db.close();
});

test("supprimer un transfert supprime les deux mouvements", () => {
  const db = createDb();
  receiveStock(db, {
    article_id: PAPER,
    location_id: STORE,
    packaging_id: null,
    quantity: 100,
    total_cost: 1000,
  });
  const [out, incoming] = transferStock(db, {
    article_id: PAPER,
    from_location_id: STORE,
    to_location_id: WORKSHOP,
    packaging_id: null,
    quantity: 40,
  });
  assert.equal(remaining(db, PAPER, WORKSHOP), 40);

  removeStockMovement(db, out.id);

  assert.equal(remaining(db, PAPER, STORE), 100);
  assert.equal(remaining(db, PAPER, WORKSHOP), 0);
  assert.equal(stockMovements(db).length, 1);
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM stock_movements WHERE id = ?").get(incoming.id).n,
    0,
  );
  db.close();
});

test("supprimer un service restaure tous ses composants", () => {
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
  });
  assert.equal(remaining(db, PAPER), 6);

  removeStockMovement(db, movements[0].id);

  assert.equal(remaining(db, PAPER), 10);
  assert.equal(remaining(db, COVER), 2);
  assert.equal(remaining(db, SPIRAL), 2);
  assert.equal(stockMovements(db).filter((row) => row.kind === "service").length, 0);
  db.close();
});

test("une modification qui rendrait le stock négatif est refusée sans rien changer", () => {
  const db = createDb();
  const entry = receiveStock(db, {
    article_id: PAPER,
    location_id: STORE,
    packaging_id: null,
    quantity: 500,
    total_cost: 25000,
  });
  issueStock(db, {
    article_id: PAPER,
    location_id: STORE,
    packaging_id: null,
    quantity: 400,
  });

  assert.throws(() => removeStockMovement(db, entry.id), /Modification refusée/);

  assert.equal(remaining(db, PAPER), 100);
  assert.equal(stockMovements(db).length, 2);
  db.close();
});

test("service : la quantité n'est pas modifiable", () => {
  const db = createDb();
  receiveStock(db, {
    article_id: COVER,
    location_id: STORE,
    packaging_id: null,
    quantity: 1,
    total_cost: 1000,
  });
  receiveStock(db, {
    article_id: SPIRAL,
    location_id: STORE,
    packaging_id: null,
    quantity: 1,
    total_cost: 500,
  });
  receiveStock(db, {
    article_id: PAPER,
    location_id: STORE,
    packaging_id: null,
    quantity: 2,
    total_cost: 100,
  });
  const [movement] = runService(db, {
    service_article_id: PRINT,
    location_id: STORE,
    quantity: 1,
  });

  assert.throws(
    () => updateStockMovement(db, movement.id, { quantity: 2 }),
    /recette/,
  );
  db.close();
});

test("la date choisie pilote l'ordre FIFO", () => {
  const db = createDb();
  receiveStock(db, {
    article_id: PAPER,
    location_id: STORE,
    packaging_id: null,
    quantity: 100,
    total_cost: 2000,
    occurred_at: "2026-01-02T10:00",
  }); // 20 l'unité
  receiveStock(db, {
    article_id: PAPER,
    location_id: STORE,
    packaging_id: null,
    quantity: 100,
    total_cost: 1000,
    occurred_at: "2026-01-01T10:00",
  }); // antidatée : 10 l'unité, doit sortir en premier

  const out = issueStock(db, {
    article_id: PAPER,
    location_id: STORE,
    packaging_id: null,
    quantity: 100,
    occurred_at: "2026-01-03T10:00",
  });

  assert.equal(out.total_cost, 1000);
  assert.equal(remaining(db, PAPER), 100);
  db.close();
});

test("modifier la date d'une entrée replace sa couche dans le FIFO", () => {
  const db = createDb();
  const first = receiveStock(db, {
    article_id: PAPER,
    location_id: STORE,
    packaging_id: null,
    quantity: 100,
    total_cost: 1000,
    occurred_at: "2026-01-01T10:00",
  });
  receiveStock(db, {
    article_id: PAPER,
    location_id: STORE,
    packaging_id: null,
    quantity: 100,
    total_cost: 2000,
    occurred_at: "2026-01-02T10:00",
  });
  issueStock(db, {
    article_id: PAPER,
    location_id: STORE,
    packaging_id: null,
    quantity: 100,
    occurred_at: "2026-01-03T10:00",
  });

  updateStockMovement(db, first.id, { occurred_at: "2026-01-04T10:00" });

  const out = stockMovements(db).find((row) => row.kind === "out");
  assert.equal(out.total_cost, 2000); // la couche du 1er janvier est passée après
  assert.equal(remaining(db, PAPER), 100);
  db.close();
});

test("les références forment des lots consommés en FIFO", () => {
  const db = createDb();
  receiveStock(db, {
    article_id: PAPER,
    location_id: STORE,
    packaging_id: null,
    quantity: 100,
    total_cost: 1000,
    reference: "Lot A",
    occurred_at: "2026-01-01T10:00",
  });
  receiveStock(db, {
    article_id: PAPER,
    location_id: STORE,
    packaging_id: null,
    quantity: 100,
    total_cost: 2000,
    reference: "Lot B",
    occurred_at: "2026-02-01T10:00",
  });
  receiveStock(db, {
    article_id: PAPER,
    location_id: STORE,
    packaging_id: null,
    quantity: 50,
    total_cost: 750,
    reference: "Lot A",
    occurred_at: "2026-03-01T10:00",
  });

  assert.deepEqual(stockReferences(db, PAPER), ["Lot A", "Lot B"]);

  const out = issueStock(db, {
    article_id: PAPER,
    location_id: STORE,
    packaging_id: null,
    quantity: 120,
    occurred_at: "2026-04-01T10:00",
  });

  // Le lot A (plus ancienne couche) est épuisé avant le lot B.
  assert.equal(out.total_cost, 1300); // 100 × 10 + 20 × 15
  assert.equal(out.reference, null);
  assert.equal(out.reference_locked, 0);

  const lots = stockLots(db, STORE).filter((lot) => lot.article_id === PAPER);
  assert.deepEqual(
    lots.map((lot) => ({ ...lot })),
    [
      { article_id: PAPER, location_id: STORE, reference: "Lot A", quantity_base: 30 },
      { article_id: PAPER, location_id: STORE, reference: "Lot B", quantity_base: 100 },
    ],
  );
  db.close();
});

test("une sortie peut forcer une référence précise", () => {
  const db = createDb();
  receiveStock(db, {
    article_id: PAPER,
    location_id: STORE,
    packaging_id: null,
    quantity: 100,
    total_cost: 1000,
    reference: "Lot A",
    occurred_at: "2026-01-01T10:00",
  });
  receiveStock(db, {
    article_id: PAPER,
    location_id: STORE,
    packaging_id: null,
    quantity: 100,
    total_cost: 2000,
    reference: "Lot B",
    occurred_at: "2026-02-01T10:00",
  });

  const out = issueStock(db, {
    article_id: PAPER,
    location_id: STORE,
    packaging_id: null,
    quantity: 50,
    reference: "Lot B",
    lot_locked: true,
    occurred_at: "2026-03-01T10:00",
  });

  assert.equal(out.total_cost, 1000); // 50 × 20, pas le lot A
  assert.equal(out.reference, "Lot B");
  assert.equal(out.reference_locked, 1);
  const lots = stockLots(db, STORE).filter((lot) => lot.article_id === PAPER);
  assert.equal(lots.find((lot) => lot.reference === "Lot A").quantity_base, 100);
  assert.equal(lots.find((lot) => lot.reference === "Lot B").quantity_base, 50);
  db.close();
});

test("une sortie peut cibler explicitement le lot sans référence", () => {
  const db = createDb();
  receiveStock(db, {
    article_id: PAPER,
    location_id: STORE,
    packaging_id: null,
    quantity: 10,
    total_cost: 100,
    reference: "Lot A",
    occurred_at: "2026-01-01T10:00",
  });
  receiveStock(db, {
    article_id: PAPER,
    location_id: STORE,
    packaging_id: null,
    quantity: 10,
    total_cost: 300,
    occurred_at: "2026-02-01T10:00",
  });

  const out = issueStock(db, {
    article_id: PAPER,
    location_id: STORE,
    packaging_id: null,
    quantity: 5,
    reference: null,
    lot_locked: true,
    occurred_at: "2026-03-01T10:00",
  });

  assert.equal(out.total_cost, 150); // 5 × 30, lot sans référence
  const lots = stockLots(db, STORE).filter((lot) => lot.article_id === PAPER);
  assert.equal(lots.find((lot) => lot.reference === null).quantity_base, 5);
  assert.equal(lots.find((lot) => lot.reference === "Lot A").quantity_base, 10);
  db.close();
});

test("un transfert peut déplacer plusieurs lots en une fois", () => {
  const db = createDb();
  receiveStock(db, {
    article_id: PAPER,
    location_id: STORE,
    packaging_id: null,
    quantity: 30,
    total_cost: 60,
    reference: "Lot A",
  });
  receiveStock(db, {
    article_id: PAPER,
    location_id: STORE,
    packaging_id: null,
    quantity: 40,
    total_cost: 120,
    reference: "Lot B",
  });

  const movements = transferStock(db, {
    article_id: PAPER,
    from_location_id: STORE,
    to_location_id: WORKSHOP,
    packaging_id: null,
    quantity: 25,
    lots: [
      { reference: "Lot A", quantity: 10 },
      { reference: "Lot B", quantity: 15 },
    ],
  });

  assert.equal(movements.length, 4);
  assert.equal(new Set(movements.map((movement) => movement.group_id)).size, 2);
  assert.deepEqual(
    stockLots(db, WORKSHOP)
      .filter((lot) => lot.article_id === PAPER)
      .map((lot) => ({ ...lot })),
    [
      { article_id: PAPER, location_id: WORKSHOP, reference: "Lot A", quantity_base: 10 },
      { article_id: PAPER, location_id: WORKSHOP, reference: "Lot B", quantity_base: 15 },
    ],
  );
  assert.deepEqual(
    stockLots(db, STORE)
      .filter((lot) => lot.article_id === PAPER)
      .map((lot) => ({ ...lot })),
    [
      { article_id: PAPER, location_id: STORE, reference: "Lot A", quantity_base: 20 },
      { article_id: PAPER, location_id: STORE, reference: "Lot B", quantity_base: 25 },
    ],
  );
  db.close();
});

test("un service peut consommer un lot choisi par composant", () => {
  const db = createDb();
  receiveStock(db, {
    article_id: PAPER,
    location_id: STORE,
    packaging_id: null,
    quantity: 10,
    total_cost: 100,
    reference: "Papier ancien",
    occurred_at: "2026-01-01T10:00",
  });
  receiveStock(db, {
    article_id: PAPER,
    location_id: STORE,
    packaging_id: null,
    quantity: 10,
    total_cost: 500,
    reference: "Papier récent",
    occurred_at: "2026-02-01T10:00",
  });
  receiveStock(db, {
    article_id: COVER,
    location_id: STORE,
    packaging_id: null,
    quantity: 2,
    total_cost: 200,
  });
  receiveStock(db, {
    article_id: SPIRAL,
    location_id: STORE,
    packaging_id: null,
    quantity: 1,
    total_cost: 100,
  });

  const movements = runService(db, {
    service_article_id: PRINT,
    location_id: STORE,
    quantity: 1,
    lots: [
      { consumed_article_id: PAPER, reference: "Papier récent", locked: true },
    ],
  });

  const paperLine = movements.find((movement) => movement.article_id === PAPER);
  assert.equal(paperLine.total_cost, 100); // 2 × 50, lot choisi
  assert.equal(paperLine.reference, "Papier récent");
  assert.equal(paperLine.reference_locked, 1);
  const lots = stockLots(db, STORE).filter((lot) => lot.article_id === PAPER);
  assert.equal(
    lots.find((lot) => lot.reference === "Papier ancien").quantity_base,
    10,
  );
  assert.equal(
    lots.find((lot) => lot.reference === "Papier récent").quantity_base,
    8,
  );
  db.close();
});

test("modifier un service conserve le lot de chaque composant", () => {
  const db = createDb();
  receiveStock(db, {
    article_id: PAPER,
    location_id: STORE,
    packaging_id: null,
    quantity: 10,
    total_cost: 100,
    reference: "Papier A",
    occurred_at: "2026-01-01T10:00",
  });
  receiveStock(db, {
    article_id: COVER,
    location_id: STORE,
    packaging_id: null,
    quantity: 5,
    total_cost: 100,
    reference: "Couverture B",
    occurred_at: "2026-01-02T10:00",
  });
  receiveStock(db, {
    article_id: SPIRAL,
    location_id: STORE,
    packaging_id: null,
    quantity: 5,
    total_cost: 100,
    occurred_at: "2026-01-03T10:00",
  });

  const movements = runService(db, {
    service_article_id: PRINT,
    location_id: STORE,
    quantity: 1,
    lots: [
      { consumed_article_id: PAPER, reference: "Papier A", locked: true },
      { consumed_article_id: COVER, reference: "Couverture B", locked: true },
    ],
  });
  const paperLine = movements.find((movement) => movement.article_id === PAPER);
  updateStockMovement(db, paperLine.id, {
    note: "service corrigé",
    occurred_at: "2026-05-01T10:00",
  });

  const rows = db
    .prepare(
      `SELECT article_id, reference, reference_locked, note
       FROM stock_movements WHERE kind = 'service' ORDER BY article_id`,
    )
    .all()
    .map((row) => ({ ...row }));
  assert.deepEqual(rows, [
    { article_id: PAPER, reference: "Papier A", reference_locked: 1, note: "service corrigé" },
    { article_id: COVER, reference: "Couverture B", reference_locked: 1, note: "service corrigé" },
    { article_id: SPIRAL, reference: null, reference_locked: 0, note: "service corrigé" },
  ]);
  assert.equal(remaining(db, PAPER), 8);
  assert.equal(remaining(db, COVER), 4);
  assert.equal(remaining(db, SPIRAL), 4);
  db.close();
});

test("détail des lots : un prix distinct par ligne", () => {
  const db = createDb();
  receiveStock(db, {
    article_id: PAPER,
    location_id: STORE,
    packaging_id: null,
    quantity: 100,
    total_cost: 1000,
    reference: "Lot A",
    occurred_at: "2026-01-01T10:00",
  });
  receiveStock(db, {
    article_id: PAPER,
    location_id: STORE,
    packaging_id: null,
    quantity: 50,
    total_cost: 1000,
    reference: "Lot A",
    occurred_at: "2026-02-01T10:00",
  });
  receiveStock(db, {
    article_id: PAPER,
    location_id: STORE,
    packaging_id: null,
    quantity: 40,
    total_cost: 120,
    reference: "Lot B",
    occurred_at: "2026-03-01T10:00",
  });

  const rows = stockLotDetails(db)
    .filter((row) => row.article_id === PAPER)
    .map(({ opened_at: _openedAt, ...row }) => row);

  // Le lot A a deux prix : il forme deux lignes au lieu d'une moyenne.
  assert.deepEqual(rows, [
    {
      article_id: PAPER,
      location_id: STORE,
      reference: "Lot A",
      unit_cost_base: 10,
      quantity_base: 100,
      value: 1000,
      article_name: "Papier",
      unit_name: "unité",
      location_name: "Magasin",
    },
    {
      article_id: PAPER,
      location_id: STORE,
      reference: "Lot A",
      unit_cost_base: 20,
      quantity_base: 50,
      value: 1000,
      article_name: "Papier",
      unit_name: "unité",
      location_name: "Magasin",
    },
    {
      article_id: PAPER,
      location_id: STORE,
      reference: "Lot B",
      unit_cost_base: 3,
      quantity_base: 40,
      value: 120,
      article_name: "Papier",
      unit_name: "unité",
      location_name: "Magasin",
    },
  ]);
  db.close();
});
