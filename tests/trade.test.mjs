import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import {
  addTradePayment,
  cancelTradeDocument,
  convertTradeDocument,
  createTradeDocument,
  quickSale,
  removeTradeDocument,
  removeTradePayment,
  validateTradeDocument,
} from "../src/main/trade.ts";
import { setLotSalePrice } from "../src/main/lot-prices.ts";
import { receiveStock } from "../src/main/stock.ts";

const SCHEMA = readFileSync(new URL("../src/main/schema.ts", import.meta.url), "utf8").match(
  /`([\s\S]*?)`/,
)?.[1];
if (!SCHEMA) throw new Error("SCHEMA introuvable dans schema.ts");

const TODAY = new Date().toISOString().slice(0, 10);

function openDay(db, businessDate = TODAY) {
  db.prepare(
    "INSERT INTO cash_days (business_date, status, opening_amount) VALUES (?, 'open', 0)",
  ).run(businessDate);
}

function createDb() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(SCHEMA);
  openDay(db);

  db.prepare("INSERT INTO units (code, name) VALUES ('u', 'unité')").run();
  db.prepare(
    "INSERT INTO articles (stockable, name, unit_id, min_stock) VALUES (1, 'Papier', 1, 0)",
  ).run();
  db.prepare("INSERT INTO stock_locations (name) VALUES ('Magasin')").run();
  db.prepare("INSERT INTO partners (kind, name) VALUES ('supplier', 'Fournisseur')").run();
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
  const occurredAt = new Date(`${movement.occurred_at.replace(" ", "T")}Z`).getTime();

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

  const line = db.prepare("SELECT * FROM trade_lines WHERE document_id = ?").get(doc.id);
  assert.equal(line.unit_price, 2500);
  assert.equal(doc.total_amount, 2500);
  db.close();
});

function addPartner(db, kind, name) {
  const info = db.prepare("INSERT INTO partners (kind, name) VALUES (?, ?)").run(kind, name);
  return Number(info.lastInsertRowid);
}

function createSale(db, options = {}) {
  return createTradeDocument(db, {
    kind: "sale",
    partner_id: options.partner_id ?? null,
    location_id: 1,
    date: new Date().toISOString().slice(0, 10),
    lines: [
      {
        article_id: 1,
        packaging_id: null,
        quantity: options.quantity ?? 10,
        unit_price: options.unit_price ?? 5,
      },
    ],
  });
}

function createPurchase(db, partnerId = 1) {
  return createTradeDocument(db, {
    kind: "purchase",
    partner_id: partnerId,
    location_id: 1,
    date: new Date().toISOString().slice(0, 10),
    lines: [{ article_id: 1, packaging_id: null, quantity: 10, unit_price: 2 }],
  });
}

test("un achat exige un fournisseur et le bon type de tiers", () => {
  const db = createDb();
  assert.throws(
    () =>
      createTradeDocument(db, {
        kind: "purchase",
        partner_id: null,
        location_id: 1,
        date: new Date().toISOString().slice(0, 10),
        lines: [{ article_id: 1, packaging_id: null, quantity: 1, unit_price: 1 }],
      }),
    /fournisseur est obligatoire/,
  );

  const customer = addPartner(db, "customer", "Client");
  assert.throws(() => createPurchase(db, customer), /type de tiers/);

  const both = addPartner(db, "both", "Mixte");
  const purchase = createPurchase(db, both);
  assert.equal(purchase.partner_id, both);
  db.close();
});

test("une vente sans client reste possible, mais refuse un fournisseur", () => {
  const db = createDb();
  const sale = createSale(db);
  assert.equal(sale.partner_id, null);

  assert.throws(() => createSale(db, { partner_id: 1 }), /type de tiers/);

  const customer = addPartner(db, "customer", "Client");
  const namedSale = createSale(db, { partner_id: customer });
  assert.equal(namedSale.partner_id, customer);
  db.close();
});

test("un brouillon validé ne peut plus être validé une seconde fois", () => {
  const db = createDb();
  const purchase = createPurchase(db);
  validateTradeDocument(db, purchase.id);

  assert.throws(() => validateTradeDocument(db, purchase.id), /Seul un brouillon/);
  db.close();
});

test("une vente sans stock suffisant reste un brouillon sans mouvement", () => {
  const db = createDb();
  const sale = createSale(db, { quantity: 10 });

  assert.throws(() => validateTradeDocument(db, sale.id), /Stock insuffisant/);

  const stored = db.prepare("SELECT status FROM trade_documents WHERE id = ?").get(sale.id);
  assert.equal(stored.status, "draft");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM stock_movements").get().n, 0);
  db.close();
});

test("les paiements sont plafonnés au reste à payer et recalculent le statut", () => {
  const db = createDb();
  const sale = createSale(db, { quantity: 10, unit_price: 5 });

  const first = addTradePayment(db, { document_id: sale.id, amount: 20, paid_at: TODAY });
  assert.equal(first.amount, 20);
  assert.equal(
    db.prepare("SELECT payment_status FROM trade_documents WHERE id = ?").get(sale.id)
      .payment_status,
    "partial",
  );

  addTradePayment(db, { document_id: sale.id, amount: 30, paid_at: TODAY });
  assert.equal(
    db.prepare("SELECT payment_status FROM trade_documents WHERE id = ?").get(sale.id)
      .payment_status,
    "paid",
  );

  assert.throws(
    () => addTradePayment(db, { document_id: sale.id, amount: 1, paid_at: TODAY }),
    /dépasse le reste à payer/,
  );
  assert.throws(
    () => addTradePayment(db, { document_id: sale.id, amount: 0, paid_at: TODAY }),
    /supérieur à 0/,
  );

  const payments = db
    .prepare("SELECT amount FROM trade_payments WHERE document_id = ? ORDER BY id")
    .all(sale.id);
  removeTradePayment(db, sale.id, first.id);
  assert.deepEqual(
    db
      .prepare("SELECT amount FROM trade_payments WHERE document_id = ?")
      .all(sale.id)
      .map((row) => row.amount),
    [30],
  );
  assert.equal(
    db.prepare("SELECT payment_status FROM trade_documents WHERE id = ?").get(sale.id)
      .payment_status,
    "partial",
  );
  assert.equal(payments.length, 2);
  assert.throws(() => removeTradePayment(db, sale.id, 999), /Paiement introuvable/);
  db.close();
});

test("un paiement ne peut être daté que sur la journée de caisse ouverte", () => {
  const db = createDb();
  const sale = createSale(db);
  assert.throws(
    () => addTradePayment(db, { document_id: sale.id, amount: 10, paid_at: "2020-01-01" }),
    /journée ouverte est celle du/,
  );
  db.close();
});

test("un paiement d'une journée clôturée est verrouillé", () => {
  const db = createDb();
  const sale = createSale(db);
  const payment = addTradePayment(db, { document_id: sale.id, amount: 10, paid_at: TODAY });

  db.prepare("UPDATE cash_days SET status = 'closed' WHERE business_date = ?").run(TODAY);
  assert.throws(
    () => removeTradePayment(db, sale.id, payment.id),
    /journée de caisse du .* est clôturée/,
  );
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM trade_payments WHERE document_id = ?").get(sale.id).n,
    1,
  );
  db.close();
});

test("un document annulé refuse les paiements et ne peut plus être validé", () => {
  const db = createDb();
  const sale = createSale(db);
  const cancelled = cancelTradeDocument(db, sale.id);
  assert.equal(cancelled.status, "cancelled");

  assert.throws(() => validateTradeDocument(db, sale.id), /Seul un brouillon/);
  assert.throws(
    () => addTradePayment(db, { document_id: sale.id, amount: 1, paid_at: TODAY }),
    /document annulé/,
  );
  db.close();
});

test("seul un brouillon peut être annulé ou supprimé", () => {
  const db = createDb();
  const purchase = createPurchase(db);
  validateTradeDocument(db, purchase.id);

  assert.throws(() => cancelTradeDocument(db, purchase.id), /Seul un brouillon/);
  assert.throws(() => removeTradeDocument(db, purchase.id), /document validé/);
  db.close();
});

test("supprimer un brouillon supprime ses lignes et paiements", () => {
  const db = createDb();
  const sale = createSale(db);
  addTradePayment(db, { document_id: sale.id, amount: 10, paid_at: TODAY });

  removeTradeDocument(db, sale.id);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM trade_documents").get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM trade_lines").get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM trade_payments").get().n, 0);
  db.close();
});

test("annuler un brouillon reste possible", () => {
  const db = createDb();
  const sale = createSale(db);
  const cancelled = cancelTradeDocument(db, sale.id);
  assert.equal(cancelled.status, "cancelled");
  removeTradeDocument(db, sale.id);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM trade_documents").get().n, 0);
  db.close();
});

test("un devis ne nécessite pas d'engagement de caisse et accepte une remise et une TVA", () => {
  const db = createDb();
  const customerId = addPartner(db, "customer", "Client");

  const quote = createTradeDocument(db, {
    kind: "quote",
    partner_id: customerId,
    location_id: 1,
    date: TODAY,
    tva_rate: 20,
    lines: [{ article_id: 1, packaging_id: null, quantity: 2, unit_price: 10, discount_amount: 2 }],
  });

  assert.equal(quote.kind, "quote");
  assert.equal(quote.status, "draft");
  assert.equal(quote.tva_rate, 20);
  assert.equal(quote.total_amount, 18);
  assert.equal(Math.round(quote.total_amount * (1 + quote.tva_rate / 100) * 100) / 100, 21.6);

  // Un bon de commande (achat) est également possible sans caisse engagée.
  const order = createTradeDocument(db, {
    kind: "purchase_order",
    partner_id: 1,
    location_id: 1,
    date: TODAY,
    lines: [{ article_id: 1, packaging_id: null, quantity: 5, unit_price: 3 }],
  });
  assert.equal(order.kind, "purchase_order");
  assert.equal(order.status, "draft");
  db.close();
});

test("un devis se convertit en vente brouillon puis peut être annulé", () => {
  const db = createDb();
  const customerId = addPartner(db, "customer", "Client");
  const quote = createTradeDocument(db, {
    kind: "quote",
    partner_id: customerId,
    location_id: 1,
    date: TODAY,
    lines: [{ article_id: 1, packaging_id: null, quantity: 2, unit_price: 10 }],
  });

  const converted = convertTradeDocument(db, quote.id);
  assert.equal(converted.kind, "sale");
  assert.equal(converted.status, "draft");
  assert.equal(converted.source_document_id, quote.id);
  assert.equal(converted.partner_id, customerId);
  assert.equal(converted.total_amount, 20);

  assert.throws(() => convertTradeDocument(db, converted.id), /devis ou un bon de commande/);
  const cancelled = cancelTradeDocument(db, quote.id);
  assert.equal(cancelled.status, "cancelled");
  db.close();
});

test("un bon de commande se convertit en achat brouillon", () => {
  const db = createDb();
  const order = createTradeDocument(db, {
    kind: "purchase_order",
    partner_id: 1,
    location_id: 1,
    date: TODAY,
    lines: [{ article_id: 1, packaging_id: null, quantity: 5, unit_price: 3 }],
  });

  const converted = convertTradeDocument(db, order.id);
  assert.equal(converted.kind, "purchase");
  assert.equal(converted.status, "draft");
  assert.equal(converted.source_document_id, order.id);
  db.close();
});

test("les remises de ligne en pourcentage et en montant se cumulent", () => {
  const db = createDb();
  const customerId = addPartner(db, "customer", "Client");
  const quote = createTradeDocument(db, {
    kind: "quote",
    partner_id: customerId,
    location_id: 1,
    date: TODAY,
    lines: [
      {
        article_id: 1,
        packaging_id: null,
        quantity: 2,
        unit_price: 100,
        discount_rate: 10,
        discount_amount: 5,
      },
    ],
  });

  // 2 × 100 = 200 ; remise 10 % (20) + 5 = 25 ; net 175.
  assert.equal(quote.total_amount, 175);
  const line = db.prepare("SELECT * FROM trade_lines WHERE document_id = ?").get(quote.id);
  assert.equal(line.discount_rate, 10);
  assert.equal(line.discount_amount, 5);
  assert.equal(line.line_total, 175);
  db.close();
});

test("une remise globale s'applique au sous-total et se combine à la TVA", () => {
  const db = createDb();
  const customerId = addPartner(db, "customer", "Client");
  const quote = createTradeDocument(db, {
    kind: "quote",
    partner_id: customerId,
    location_id: 1,
    date: TODAY,
    tva_rate: 20,
    discount_rate: 10,
    discount_amount: 5,
    lines: [
      { article_id: 1, packaging_id: null, quantity: 2, unit_price: 100 },
      {
        article_id: 1,
        packaging_id: null,
        quantity: 1,
        unit_price: 50,
        discount_rate: 10,
      },
    ],
  });

  // Ligne 1 : 200 ; ligne 2 : 45 ; sous-total 245.
  // Remise globale : 10 % (24,5) + 5 = 29,5 ; net HT 215,5 ; TTC 258,6.
  assert.equal(quote.discount_rate, 10);
  assert.equal(quote.discount_amount, 5);
  assert.equal(quote.total_amount, 215.5);
  assert.equal(Math.round(quote.total_amount * (1 + quote.tva_rate / 100) * 100) / 100, 258.6);
  db.close();
});

test("le découpage FIFO répartit une remise fixe sans la compter deux fois", () => {
  const db = createDb();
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

  const doc = createTradeDocument(db, {
    kind: "sale",
    partner_id: null,
    location_id: 1,
    date: TODAY,
    lines: [
      {
        article_id: 1,
        packaging_id: packagingId,
        quantity: 1.5,
        unit_price: 2500,
        discount_amount: 300,
      },
    ],
  });

  const lines = db
    .prepare("SELECT * FROM trade_lines WHERE document_id = ? ORDER BY id")
    .all(doc.id);
  assert.deepEqual(
    lines.map((line) => ({
      reference: line.reference,
      line_total: line.line_total,
      discount: line.discount_amount,
    })),
    [
      { reference: "LOT-A", line_total: 2800, discount: 200 },
      { reference: "LOT-B", line_total: 1900, discount: 100 },
    ],
  );
  // 5 000 brut − 300 de remise : la remise n'est pas perdue ni doublée.
  assert.equal(doc.total_amount, 4700);
  db.close();
});

test("une remise globale réduit le coût d'entrée en stock", () => {
  const db = createDb();
  const purchase = createTradeDocument(db, {
    kind: "purchase",
    partner_id: 1,
    location_id: 1,
    date: TODAY,
    discount_rate: 10,
    lines: [{ article_id: 1, packaging_id: null, quantity: 10, unit_price: 10 }],
  });

  assert.equal(purchase.total_amount, 90);
  validateTradeDocument(db, purchase.id);
  const layer = db
    .prepare(
      `SELECT sl.quantity_base_initial, sl.unit_cost_base, sm.total_cost
         FROM stock_layers sl
         JOIN stock_movements sm ON sm.id = sl.movement_id
        LIMIT 1`,
    )
    .get();
  assert.equal(layer.quantity_base_initial, 10);
  assert.equal(layer.unit_cost_base, 9);
  assert.equal(layer.total_cost, 90);
  db.close();
});

test("un paiement est plafonné au total TTC du document", () => {
  const db = createDb();
  const sale = createTradeDocument(db, {
    kind: "sale",
    partner_id: null,
    location_id: 1,
    date: TODAY,
    tva_rate: 20,
    lines: [{ article_id: 1, packaging_id: null, quantity: 10, unit_price: 5 }],
  });

  assert.equal(sale.total_amount, 50);
  addTradePayment(db, { document_id: sale.id, amount: 60, paid_at: TODAY });
  assert.equal(
    db.prepare("SELECT payment_status FROM trade_documents WHERE id = ?").get(sale.id)
      .payment_status,
    "paid",
  );
  assert.throws(
    () => addTradePayment(db, { document_id: sale.id, amount: 1, paid_at: TODAY }),
    /dépasse le reste à payer/,
  );
  db.close();
});

test("la conversion reprend les remises de ligne, la remise globale et la TVA", () => {
  const db = createDb();
  const customerId = addPartner(db, "customer", "Client");
  const quote = createTradeDocument(db, {
    kind: "quote",
    partner_id: customerId,
    location_id: 1,
    date: TODAY,
    tva_rate: 20,
    discount_rate: 5,
    discount_amount: 2,
    lines: [
      {
        article_id: 1,
        packaging_id: null,
        quantity: 2,
        unit_price: 100,
        discount_rate: 10,
      },
    ],
  });

  const converted = convertTradeDocument(db, quote.id);
  assert.equal(converted.tva_rate, 20);
  assert.equal(converted.discount_rate, 5);
  assert.equal(converted.discount_amount, 2);
  assert.equal(converted.total_amount, quote.total_amount);
  const line = db.prepare("SELECT * FROM trade_lines WHERE document_id = ?").get(converted.id);
  assert.equal(line.discount_rate, 10);
  db.close();
});

test("une vente rapide valide, encaisse et rend la monnaie en une seule opération", () => {
  const db = createDb();
  receiveStock(db, {
    article_id: 1,
    location_id: 1,
    packaging_id: null,
    quantity: 5,
    total_cost: 5000,
    occurred_at: `${TODAY}T08:00:00.000Z`,
  });

  const result = quickSale(db, {
    partner_id: null,
    location_id: 1,
    date: TODAY,
    lines: [{ article_id: 1, packaging_id: null, quantity: 2, unit_price: 1500 }],
    payment: { received: 5000, method: "cash" },
  });

  assert.equal(result.document.status, "validated");
  assert.equal(result.document.payment_status, "paid");
  assert.equal(result.document.total_amount, 3000);
  assert.equal(result.document.paid_amount, 3000);
  assert.equal(result.change, 2000);

  const level = db
    .prepare(
      "SELECT COALESCE(SUM(remaining_base), 0) AS qty FROM stock_layers WHERE article_id = 1 AND location_id = 1",
    )
    .get();
  assert.equal(level.qty, 3);
});

test("une vente rapide refuse un montant remis insuffisant sans créer de document", () => {
  const db = createDb();
  receiveStock(db, {
    article_id: 1,
    location_id: 1,
    packaging_id: null,
    quantity: 5,
    total_cost: 5000,
    occurred_at: `${TODAY}T08:00:00.000Z`,
  });

  assert.throws(
    () =>
      quickSale(db, {
        partner_id: null,
        location_id: 1,
        date: TODAY,
        lines: [{ article_id: 1, packaging_id: null, quantity: 2, unit_price: 1500 }],
        payment: { received: 1000, method: "cash" },
      }),
    /ne couvre pas le total exact/,
  );

  const docs = db.prepare("SELECT COUNT(*) AS count FROM trade_documents").get();
  const payments = db.prepare("SELECT COUNT(*) AS count FROM trade_payments").get();
  const movements = db
    .prepare("SELECT COUNT(*) AS count FROM stock_movements WHERE kind = 'out'")
    .get();
  assert.equal(docs.count, 0);
  assert.equal(payments.count, 0);
  assert.equal(movements.count, 0);
});

test("une vente rapide refuse la vente quand la caisse n'est pas ouverte", () => {
  const db = createDb();
  db.prepare("UPDATE cash_days SET status = 'closed' WHERE business_date = ?").run(TODAY);
  receiveStock(db, {
    article_id: 1,
    location_id: 1,
    packaging_id: null,
    quantity: 5,
    total_cost: 5000,
    occurred_at: `${TODAY}T08:00:00.000Z`,
  });

  assert.throws(
    () =>
      quickSale(db, {
        partner_id: null,
        location_id: 1,
        date: TODAY,
        lines: [{ article_id: 1, packaging_id: null, quantity: 1, unit_price: 1500 }],
        payment: { method: "cash" },
      }),
    /Aucune journée de caisse/,
  );
});
