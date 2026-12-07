import type { DatabaseSync } from "node:sqlite";
import type {
  CreateExpenseInput,
  Expense,
  ExpenseView,
  PaymentMethod,
  UpdateExpenseInput,
} from "../shared/types";
import { assertPaymentDayNotClosed, requireOpenCashDayForDate } from "./cash.ts";
import { domainError } from "./errors.ts";

/**
 * Dépenses d'exploitation et catégories personnalisables.
 *
 * Une dépense réglée en espèces appartient à la journée de caisse de sa date :
 * elle ne peut être saisie que sur la journée ouverte et se verrouille dès que
 * cette journée est clôturée. Les autres modes de paiement n'impactent pas la
 * caisse mais restent comptabilisés dans le tableau de bord.
 */

function roundMoney(value: number): number {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

function normalizeDate(value: unknown): string {
  const raw = String(value ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    throw domainError("VALIDATION", "La date de la dépense est invalide (AAAA-MM-JJ attendu).");
  }
  const date = new Date(`${raw}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== raw) {
    throw domainError("VALIDATION", "La date de la dépense est invalide.");
  }
  return raw;
}

function normalizeAmount(value: unknown): number {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw domainError("VALIDATION", "Le montant de la dépense doit être supérieur à 0.");
  }
  return roundMoney(amount);
}

function normalizeMethod(value: unknown): PaymentMethod {
  return value === "mobile_money" ||
    value === "bank_transfer" ||
    value === "check" ||
    value === "other"
    ? value
    : "cash";
}

function optionalText(value: unknown): string | null {
  const text = String(value ?? "").trim();
  return text || null;
}

function requireCategory(db: DatabaseSync, categoryId: unknown): number {
  const id = Number(categoryId);
  if (!Number.isInteger(id) || id <= 0) {
    throw domainError("VALIDATION", "La catégorie de dépense est obligatoire.");
  }
  const row = db.prepare("SELECT id FROM expense_categories WHERE id = ?").get(id);
  if (!row) throw domainError("NOT_FOUND", "Catégorie de dépense introuvable.");
  return id;
}

function getExpenseRow(db: DatabaseSync, id: number): Expense {
  const row = db.prepare("SELECT * FROM expenses WHERE id = ?").get(id) as unknown as
    Expense | undefined;
  if (!row) throw domainError("NOT_FOUND", "Dépense introuvable.");
  return row;
}

function toView(row: Expense & { category_name: string }): ExpenseView {
  return {
    ...row,
    amount: roundMoney(Number(row.amount) || 0),
  };
}

const SELECT_VIEW = `SELECT e.*, c.name AS category_name
                     FROM expenses e
                     JOIN expense_categories c ON c.id = e.category_id`;

export function listExpenses(db: DatabaseSync): ExpenseView[] {
  const rows = db
    .prepare(`${SELECT_VIEW} ORDER BY e.date DESC, e.id DESC`)
    .all() as unknown as (Expense & { category_name: string })[];
  return rows.map(toView);
}

export function getExpense(db: DatabaseSync, id: number): ExpenseView {
  const row = db.prepare(`${SELECT_VIEW} WHERE e.id = ?`).get(id) as unknown as
    (Expense & { category_name: string }) | undefined;
  if (!row) throw domainError("NOT_FOUND", "Dépense introuvable.");
  return toView(row);
}

function assertCashRules(
  db: DatabaseSync,
  method: PaymentMethod,
  date: string,
  previous?: Expense,
): void {
  if (previous?.method === "cash") {
    assertPaymentDayNotClosed(db, previous.date);
  }
  if (method === "cash") {
    requireOpenCashDayForDate(db, date);
  }
}

export function createExpense(db: DatabaseSync, input: CreateExpenseInput): ExpenseView {
  const date = normalizeDate(input.date);
  const categoryId = requireCategory(db, input.category_id);
  const amount = normalizeAmount(input.amount);
  const method = normalizeMethod(input.method);
  assertCashRules(db, method, date);

  const info = db
    .prepare(
      `INSERT INTO expenses (date, category_id, amount, method, payee, reference, note)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      date,
      categoryId,
      amount,
      method,
      optionalText(input.payee),
      optionalText(input.reference),
      optionalText(input.note),
    );
  return getExpense(db, Number(info.lastInsertRowid));
}

export function updateExpense(db: DatabaseSync, id: number, input: UpdateExpenseInput): void {
  const before = getExpenseRow(db, id);
  const date = input.date !== undefined ? normalizeDate(input.date) : before.date;
  const categoryId =
    input.category_id !== undefined ? requireCategory(db, input.category_id) : before.category_id;
  const amount = input.amount !== undefined ? normalizeAmount(input.amount) : before.amount;
  const method = input.method !== undefined ? normalizeMethod(input.method) : before.method;
  const payee = input.payee !== undefined ? optionalText(input.payee) : before.payee;
  const reference =
    input.reference !== undefined ? optionalText(input.reference) : before.reference;
  const note = input.note !== undefined ? optionalText(input.note) : before.note;

  assertCashRules(db, method, date, before);

  db.prepare(
    `UPDATE expenses
     SET date = ?, category_id = ?, amount = ?, method = ?, payee = ?, reference = ?, note = ?
     WHERE id = ?`,
  ).run(date, categoryId, amount, method, payee, reference, note, id);
}

export function removeExpense(db: DatabaseSync, id: number): void {
  const before = getExpenseRow(db, id);
  if (before.method === "cash") {
    assertPaymentDayNotClosed(db, before.date);
  }
  db.prepare("DELETE FROM expenses WHERE id = ?").run(id);
}
