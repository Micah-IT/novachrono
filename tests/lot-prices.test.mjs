import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import {
  catalogUnitPrice,
  explicitLotPrice,
  listLotSalePrices,
  lotUnitPrice,
  setLotSalePrice,
} from "../src/main/lot-prices.ts";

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
    "INSERT INTO articles (stockable, name, unit_id, min_stock, unit_price) VALUES (1, 'Papier', 1, 0, 100)",
  ).run();
  db.prepare(
    "INSERT INTO articles (stockable, name, unit_id, min_stock, unit_price) VALUES (1, 'Couverture', 1, 0, 50)",
  ).run();

  const packaging = db.prepare(
    `INSERT INTO article_packaging
       (article_id, name, quantity_per_parent, base_unit_factor, unit_price)
     VALUES (?, ?, ?, ?, ?)`,
  );
  packaging.run(1, "Carton", 12, 12, 0);
  packaging.run(1, "Pack", 6, 6, 90);
  packaging.run(2, "Carton", 10, 10, 0);
  return db;
}

const PAPER = 1;
const COVER = 2;
const CARTON_PAPER = 1;
const PACK_PAPER = 2;
const CARTON_COVER = 3;

test("le prix catalogue d'un conditionnement suit son prix explicite ou le facteur", () => {
  const db = createDb();
  assert.equal(catalogUnitPrice(db, PAPER, null), 100);
  assert.equal(catalogUnitPrice(db, PAPER, CARTON_PAPER), 1200);
  assert.equal(catalogUnitPrice(db, PAPER, PACK_PAPER), 90);
  assert.throws(() => catalogUnitPrice(db, 999, null), /Article introuvable/);
  db.close();
});

test("un prix de lot absent ou nul retombe sur le prix catalogue", () => {
  const db = createDb();
  assert.equal(explicitLotPrice(db, PAPER, "LOT-A", CARTON_PAPER), null);
  assert.equal(lotUnitPrice(db, PAPER, "LOT-A", CARTON_PAPER), 1200);
  assert.equal(lotUnitPrice(db, PAPER, null, null), 100);
  db.close();
});

test("définir puis mettre à jour un prix de lot garde une seule ligne", () => {
  const db = createDb();
  const created = setLotSalePrice(db, {
    article_id: PAPER,
    reference: " LOT-A ",
    packaging_id: CARTON_PAPER,
    unit_price: 2500,
  });
  assert.ok(created);
  assert.equal(created.reference, "LOT-A");

  const updated = setLotSalePrice(db, {
    article_id: PAPER,
    reference: "LOT-A",
    packaging_id: CARTON_PAPER,
    unit_price: 3000,
  });
  assert.equal(updated.id, created.id);
  assert.equal(updated.unit_price, 3000);
  assert.equal(explicitLotPrice(db, PAPER, "LOT-A", CARTON_PAPER), 3000);
  assert.equal(lotUnitPrice(db, PAPER, "LOT-A", CARTON_PAPER), 3000);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM lot_sale_prices").get().n, 1);
  db.close();
});

test("un prix nul supprime le prix explicite du lot", () => {
  const db = createDb();
  setLotSalePrice(db, {
    article_id: PAPER,
    reference: "LOT-A",
    packaging_id: CARTON_PAPER,
    unit_price: 2500,
  });

  const removed = setLotSalePrice(db, {
    article_id: PAPER,
    reference: "LOT-A",
    packaging_id: CARTON_PAPER,
    unit_price: 0,
  });
  assert.equal(removed, null);
  assert.equal(explicitLotPrice(db, PAPER, "LOT-A", CARTON_PAPER), null);
  assert.equal(lotUnitPrice(db, PAPER, "LOT-A", CARTON_PAPER), 1200);
  db.close();
});

test("le prix de lot est indépendant du conditionnement et de la référence", () => {
  const db = createDb();
  setLotSalePrice(db, {
    article_id: PAPER,
    reference: "LOT-A",
    packaging_id: CARTON_PAPER,
    unit_price: 2500,
  });

  assert.equal(explicitLotPrice(db, PAPER, "LOT-A", PACK_PAPER), null);
  assert.equal(explicitLotPrice(db, PAPER, "LOT-B", CARTON_PAPER), null);
  assert.equal(explicitLotPrice(db, COVER, "LOT-A", CARTON_PAPER), null);

  setLotSalePrice(db, {
    article_id: PAPER,
    reference: "LOT-A",
    packaging_id: null,
    unit_price: 120,
  });
  assert.equal(lotUnitPrice(db, PAPER, "LOT-A", null), 120);
  db.close();
});

test("les prix de lot invalides sont refusés", () => {
  const db = createDb();
  assert.throws(
    () =>
      setLotSalePrice(db, {
        article_id: 999,
        reference: "LOT-A",
        packaging_id: null,
        unit_price: 100,
      }),
    /Article introuvable/,
  );
  assert.throws(
    () =>
      setLotSalePrice(db, {
        article_id: PAPER,
        reference: "LOT-A",
        packaging_id: CARTON_COVER,
        unit_price: 100,
      }),
    /n'appartient pas à l'article/,
  );
  assert.throws(
    () =>
      setLotSalePrice(db, {
        article_id: PAPER,
        reference: "LOT-A",
        packaging_id: 999,
        unit_price: 100,
      }),
    /Conditionnement introuvable/,
  );
  assert.throws(
    () =>
      setLotSalePrice(db, {
        article_id: PAPER,
        reference: "LOT-A",
        packaging_id: null,
        unit_price: -1,
      }),
    /supérieur ou égal à 0/,
  );
  db.close();
});

test("lister les prix de lot expose les noms d'article et de conditionnement", () => {
  const db = createDb();
  setLotSalePrice(db, {
    article_id: PAPER,
    reference: "LOT-B",
    packaging_id: PACK_PAPER,
    unit_price: 700,
  });
  setLotSalePrice(db, {
    article_id: PAPER,
    reference: "LOT-A",
    packaging_id: null,
    unit_price: 120,
  });

  const rows = listLotSalePrices(db);
  assert.deepEqual(
    rows.map((row) => [row.article_name, row.reference, row.packaging_name, row.unit_price]),
    [
      ["Papier", "LOT-A", null, 120],
      ["Papier", "LOT-B", "Pack", 700],
    ],
  );
  db.close();
});
