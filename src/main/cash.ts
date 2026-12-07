import type { DatabaseSync } from "node:sqlite";
import type {
  CashDay,
  CashDayDetail,
  CashDaySummary,
  CashDayView,
  CashMovement,
  CloseCashDayInput,
  CreateCashMovementInput,
  OpenCashDayInput,
} from "../shared/types";
import { domainError } from "./errors.ts";

function roundMoney(value: number): number {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

function pad(part: number): string {
  return String(part).padStart(2, "0");
}

function localDate(value = new Date()): string {
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
}

function normalizeBusinessDate(value: string | undefined | null): string {
  const raw = (value ?? localDate()).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    throw domainError("VALIDATION", "La date de journée est invalide (AAAA-MM-JJ attendu).");
  }
  const date = new Date(`${raw}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== raw) {
    throw domainError("VALIDATION", "La date de journée est invalide.");
  }
  return raw;
}

function normalizeAmount(value: number, label: string): number {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) {
    throw domainError("VALIDATION", `${label} invalide.`);
  }
  return roundMoney(amount);
}

function getDay(db: DatabaseSync, id: number): CashDay {
  const row = db.prepare("SELECT * FROM cash_days WHERE id = ?").get(id) as unknown as
    CashDay | undefined;
  if (!row) throw domainError("NOT_FOUND", "Journée de caisse introuvable.");
  return row;
}

function paymentTotals(
  db: DatabaseSync,
  businessDate: string,
): { sales_in: number; purchases_out: number } {
  const row = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE
           WHEN d.kind = 'sale' AND d.is_return = 0 THEN tp.amount
           WHEN d.kind = 'purchase' AND d.is_return = 1 THEN tp.amount
           ELSE 0 END), 0) AS sales_in,
         COALESCE(SUM(CASE
           WHEN d.kind = 'purchase' AND d.is_return = 0 THEN tp.amount
           WHEN d.kind = 'sale' AND d.is_return = 1 THEN tp.amount
           ELSE 0 END), 0) AS purchases_out
       FROM trade_payments tp
       JOIN trade_documents d ON d.id = tp.document_id
       WHERE d.status <> 'cancelled' AND tp.paid_at = ?`,
    )
    .get(businessDate) as unknown as { sales_in: number; purchases_out: number };
  return {
    sales_in: roundMoney(Number(row.sales_in) || 0),
    purchases_out: roundMoney(Number(row.purchases_out) || 0),
  };
}

/** Dépenses réglées en espèces sur la journée (les autres modes ne touchent pas la caisse). */
function expenseTotals(db: DatabaseSync, businessDate: string): number {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) AS total
       FROM expenses
       WHERE method = 'cash' AND date = ?`,
    )
    .get(businessDate) as unknown as { total: number };
  return roundMoney(Number(row.total) || 0);
}

function movementTotals(
  db: DatabaseSync,
  dayId: number,
): { manual_in: number; manual_out: number } {
  const row = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN kind = 'in' THEN amount ELSE 0 END), 0) AS manual_in,
         COALESCE(SUM(CASE WHEN kind = 'out' THEN amount ELSE 0 END), 0) AS manual_out
       FROM cash_movements
       WHERE day_id = ?`,
    )
    .get(dayId) as unknown as { manual_in: number; manual_out: number };
  return {
    manual_in: roundMoney(Number(row.manual_in) || 0),
    manual_out: roundMoney(Number(row.manual_out) || 0),
  };
}

export function computeCashSummary(db: DatabaseSync, day: CashDay): CashDaySummary {
  const payments = paymentTotals(db, day.business_date);
  const expensesOut = expenseTotals(db, day.business_date);
  const manual = movementTotals(db, day.id);
  const expected = roundMoney(
    Number(day.opening_amount) +
      payments.sales_in -
      payments.purchases_out -
      expensesOut +
      manual.manual_in -
      manual.manual_out,
  );
  return { ...payments, expenses_out: expensesOut, ...manual, expected };
}

function toView(db: DatabaseSync, day: CashDay): CashDayView {
  const countRow = db
    .prepare("SELECT COUNT(*) AS n FROM cash_movements WHERE day_id = ?")
    .get(day.id) as { n: number };
  return {
    ...day,
    opening_amount: roundMoney(Number(day.opening_amount) || 0),
    closing_counted:
      day.closing_counted === null || day.closing_counted === undefined
        ? null
        : roundMoney(Number(day.closing_counted)),
    closing_theoretical:
      day.closing_theoretical === null || day.closing_theoretical === undefined
        ? null
        : roundMoney(Number(day.closing_theoretical)),
    difference:
      day.difference === null || day.difference === undefined
        ? null
        : roundMoney(Number(day.difference)),
    movement_count: Number(countRow.n) || 0,
    summary: computeCashSummary(db, day),
  };
}

export function getOpenCashDay(db: DatabaseSync): CashDay | null {
  return (
    (db
      .prepare("SELECT * FROM cash_days WHERE status = 'open' ORDER BY id DESC LIMIT 1")
      .get() as unknown as CashDay | undefined) ?? null
  );
}

export function requireOpenCashDay(db: DatabaseSync): CashDay {
  const day = getOpenCashDay(db);
  if (!day) {
    throw domainError(
      "CONFLICT",
      "Aucune journée de caisse n'est ouverte. Ouvrez une journée avant de continuer.",
    );
  }
  return day;
}

export function getCashDayByDate(db: DatabaseSync, businessDate: string): CashDay | null {
  return (
    (db
      .prepare("SELECT * FROM cash_days WHERE business_date = ? ORDER BY id DESC LIMIT 1")
      .get(businessDate) as unknown as CashDay | undefined) ?? null
  );
}

/**
 * Un paiement appartient à la journée de caisse de sa date d'encaissement.
 * Il ne peut être enregistré que si cette journée est celle qui est ouverte.
 */
export function requireOpenCashDayForDate(db: DatabaseSync, businessDate: string): CashDay {
  const open = requireOpenCashDay(db);
  if (open.business_date !== businessDate) {
    throw domainError(
      "CONFLICT",
      `La journée ouverte est celle du ${open.business_date}. Un paiement ne peut être daté que sur la journée ouverte.`,
    );
  }
  return open;
}

/**
 * Un paiement reste modifiable/supprimable tant que sa journée n'est pas clôturée.
 * Les paiements orphelins (antérieurs à la caisse) restent supprimables.
 */
export function assertPaymentDayNotClosed(db: DatabaseSync, businessDate: string): void {
  const day = getCashDayByDate(db, businessDate);
  if (day && day.status !== "open") {
    throw domainError(
      "CONFLICT",
      `La journée de caisse du ${businessDate} est clôturée : ce paiement est verrouillé. Passez un mouvement correctif sur la journée ouverte.`,
    );
  }
}

export function listCashDays(db: DatabaseSync, limit = 30): CashDayView[] {
  const requested = Number.isFinite(limit) ? Math.floor(limit) : 30;
  const safeLimit = Math.max(1, Math.min(200, requested));
  const rows = db
    .prepare("SELECT * FROM cash_days ORDER BY business_date DESC, id DESC LIMIT ?")
    .all(safeLimit) as unknown as CashDay[];
  return rows.map((row) => toView(db, row));
}

export function getCashDay(db: DatabaseSync, id: number): CashDayDetail {
  const day = getDay(db, id);
  const movements = db
    .prepare("SELECT * FROM cash_movements WHERE day_id = ? ORDER BY occurred_at DESC, id DESC")
    .all(id) as unknown as CashMovement[];
  return { day: toView(db, day), movements };
}

export function getCurrentCashDay(db: DatabaseSync): CashDayView | null {
  const day = getOpenCashDay(db);
  return day ? toView(db, day) : null;
}

export function openCashDay(db: DatabaseSync, input: OpenCashDayInput): CashDayView {
  const open = getOpenCashDay(db);
  if (open) {
    throw domainError(
      "CONFLICT",
      `Une journée de caisse est déjà ouverte (${open.business_date}). Clôturez-la avant d'en ouvrir une autre.`,
    );
  }

  const businessDate = normalizeBusinessDate(input.business_date);
  const openingAmount = normalizeAmount(input.opening_amount, "Le fond de caisse");
  const note = input.note?.trim() || null;

  const existing = db
    .prepare("SELECT id, status FROM cash_days WHERE business_date = ?")
    .get(businessDate) as { id: number; status: string } | undefined;
  if (existing) {
    throw domainError(
      "CONFLICT",
      existing.status === "closed"
        ? "Cette journée de caisse est déjà clôturée."
        : "Cette journée de caisse existe déjà.",
    );
  }

  const info = db
    .prepare(
      `INSERT INTO cash_days (business_date, status, opening_amount, note)
       VALUES (?, 'open', ?, ?)`,
    )
    .run(businessDate, openingAmount, note);
  return toView(db, getDay(db, Number(info.lastInsertRowid)));
}

export function closeCashDay(db: DatabaseSync, id: number, input: CloseCashDayInput): CashDayView {
  const day = getDay(db, id);
  if (day.status !== "open") {
    throw domainError("CONFLICT", "Seule une journée ouverte peut être clôturée.");
  }
  const counted = normalizeAmount(input.closing_counted, "Le montant compté");
  const summary = computeCashSummary(db, day);
  const difference = roundMoney(counted - summary.expected);
  const closingNote = input.closing_note?.trim() || null;
  db.prepare(
    `UPDATE cash_days
     SET status = 'closed', closing_counted = ?, closing_theoretical = ?, difference = ?,
         closed_at = datetime('now'), closed_by = 'local', closing_note = ?
     WHERE id = ?`,
  ).run(counted, summary.expected, difference, closingNote, id);
  return toView(db, getDay(db, id));
}

export function addCashMovement(db: DatabaseSync, input: CreateCashMovementInput): CashMovement {
  const day = getDay(db, input.day_id);
  if (day.status !== "open") {
    throw domainError("CONFLICT", "Impossible d'ajouter un mouvement sur une journée clôturée.");
  }
  if (input.kind !== "in" && input.kind !== "out") {
    throw domainError("VALIDATION", "Type de mouvement de caisse invalide.");
  }
  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw domainError("VALIDATION", "Le montant doit être supérieur à 0.");
  }
  const reason = String(input.reason ?? "").trim();
  if (!reason) {
    throw domainError("VALIDATION", "Le motif est obligatoire.");
  }
  const note = input.note?.trim() || null;
  const occurredAt = input.occurred_at?.trim() || null;
  const info = occurredAt
    ? db
        .prepare(
          `INSERT INTO cash_movements (day_id, occurred_at, kind, amount, reason, note)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(day.id, occurredAt, input.kind, roundMoney(amount), reason, note)
    : db
        .prepare(
          `INSERT INTO cash_movements (day_id, kind, amount, reason, note)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(day.id, input.kind, roundMoney(amount), reason, note);

  return db
    .prepare("SELECT * FROM cash_movements WHERE id = ?")
    .get(Number(info.lastInsertRowid)) as unknown as CashMovement;
}
