import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { closeCashDay, getCurrentCashDay, openCashDay } from "../src/main/cash.ts";
import {
  createExpense,
  getExpense,
  listExpenses,
  removeExpense,
  updateExpense,
} from "../src/main/expenses.ts";

const SCHEMA = readFileSync(new URL("../src/main/schema.ts", import.meta.url), "utf8").match(
  /`([\s\S]*?)`/,
)?.[1];
if (!SCHEMA) throw new Error("SCHEMA introuvable dans schema.ts");

function createDb() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(SCHEMA);
  db.prepare("INSERT INTO expense_categories (name) VALUES ('Loyer'), ('Transport')").run();
  return db;
}

test("une dépense en espèces alimente le théorique de caisse", () => {
  const db = createDb();
  openCashDay(db, { business_date: "2026-12-04", opening_amount: 100 });

  const cash = createExpense(db, {
    date: "2026-12-04",
    category_id: 1,
    amount: 40,
    method: "cash",
    payee: "Bailleur",
  });
  createExpense(db, {
    date: "2026-12-04",
    category_id: 2,
    amount: 25,
    method: "mobile_money",
    payee: "Taxi",
  });

  assert.equal(cash.amount, 40);
  assert.equal(cash.method, "cash");
  assert.equal(cash.category_name, "Loyer");

  const current = getCurrentCashDay(db);
  assert.equal(current.summary.expenses_out, 40);
  assert.equal(current.summary.expected, 60);

  const rows = listExpenses(db);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].category_name, "Transport");
  assert.equal(rows[0].method, "mobile_money");
  db.close();
});

test("une dépense en espèces exige la journée ouverte et se verrouille à la clôture", () => {
  const db = createDb();
  assert.throws(
    () =>
      createExpense(db, {
        date: "2026-12-04",
        category_id: 1,
        amount: 10,
        method: "cash",
      }),
    /Aucune journée de caisse n'est ouverte/,
  );

  openCashDay(db, { business_date: "2026-12-04", opening_amount: 0 });
  const expense = createExpense(db, {
    date: "2026-12-04",
    category_id: 1,
    amount: 10,
    method: "cash",
  });

  assert.throws(
    () =>
      createExpense(db, {
        date: "2026-12-05",
        category_id: 1,
        amount: 10,
        method: "cash",
      }),
    /journée ouverte est celle du 2026-12-04/,
  );

  closeCashDay(db, 1, { closing_counted: 0 });
  assert.throws(() => updateExpense(db, expense.id, { amount: 20 }), /clôturée/);
  assert.throws(() => removeExpense(db, expense.id), /clôturée/);
  db.close();
});

test("dépenses hors espèces : validation et modification libres", () => {
  const db = createDb();
  assert.throws(
    () =>
      createExpense(db, {
        date: "2026-12-04",
        category_id: 1,
        amount: 0,
        method: "bank_transfer",
      }),
    /supérieur à 0/,
  );
  assert.throws(
    () =>
      createExpense(db, {
        date: "2026-02-31",
        category_id: 1,
        amount: 10,
        method: "bank_transfer",
      }),
    /date de la dépense est invalide/,
  );
  assert.throws(
    () =>
      createExpense(db, {
        date: "2026-12-04",
        category_id: 99,
        amount: 10,
        method: "bank_transfer",
      }),
    /Catégorie de dépense introuvable/,
  );

  const expense = createExpense(db, {
    date: "2026-12-04",
    category_id: 2,
    amount: 12.345,
    method: "check",
    reference: "CHQ-1",
  });
  assert.equal(expense.amount, 12.35);

  updateExpense(db, expense.id, {
    amount: 30,
    method: "bank_transfer",
    note: "Réglé par virement",
  });
  const updated = getExpense(db, expense.id);
  assert.equal(updated.amount, 30);
  assert.equal(updated.method, "bank_transfer");
  assert.equal(updated.note, "Réglé par virement");
  assert.equal(updated.reference, "CHQ-1");

  removeExpense(db, expense.id);
  assert.equal(listExpenses(db).length, 0);
  db.close();
});
