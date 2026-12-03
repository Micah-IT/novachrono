import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  CreateInventorySessionInput,
  InventoryLineInput,
  InventoryLineView,
  InventorySession,
  InventorySessionView,
  InventoryStatus,
} from "../shared/types";
import { roundQuantity } from "./consumption.ts";
import { rebuildStockState } from "./stock.ts";

function now(): string {
  return new Date().toISOString().slice(0, 19).replace("T", " ");
}

function withSavepoint<T>(db: DatabaseSync, fn: () => T): T {
  db.exec("SAVEPOINT inventory_change");
  try {
    const result = fn();
    db.exec("RELEASE inventory_change");
    return result;
  } catch (error) {
    db.exec("ROLLBACK TO inventory_change");
    db.exec("RELEASE inventory_change");
    throw error;
  }
}

function getSession(db: DatabaseSync, id: number): InventorySession {
  const row = db
    .prepare("SELECT * FROM inventory_sessions WHERE id = ?")
    .get(id) as unknown as InventorySession | undefined;
  if (!row) throw new Error("Session d'inventaire introuvable.");
  return row;
}

function assertStatus(session: InventorySession, expected: InventoryStatus[]): void {
  if (!expected.includes(session.status)) {
    throw new Error(
      `Action impossible : la session est « ${session.status} ».`,
    );
  }
}

function nextReference(db: DatabaseSync): string {
  const year = new Date().getFullYear();
  const prefix = `INV-${year}-`;
  const row = db
    .prepare(
      "SELECT reference FROM inventory_sessions WHERE reference LIKE ? ORDER BY reference DESC LIMIT 1",
    )
    .get(`${prefix}%`) as { reference: string } | undefined;
  let next = 1;
  if (row) {
    const parsed = Number(row.reference.slice(prefix.length));
    if (Number.isFinite(parsed)) next = parsed + 1;
  }
  return `${prefix}${String(next).padStart(4, "0")}`;
}

function lotKey(reference: string | null): string {
  return reference ?? "";
}

export function listInventorySessions(db: DatabaseSync): InventorySessionView[] {
  return db
    .prepare(
      `SELECT
         s.*,
         l.name AS location_name,
         COUNT(il.id) AS line_count,
         SUM(CASE WHEN il.counted_base IS NOT NULL THEN 1 ELSE 0 END) AS counted_count,
         SUM(CASE WHEN il.counted_base IS NOT NULL AND ROUND(il.counted_base - il.expected_base, 6) <> 0 THEN 1 ELSE 0 END) AS discrepancy_count
       FROM inventory_sessions s
       JOIN stock_locations l ON l.id = s.location_id
       LEFT JOIN inventory_lines il ON il.session_id = s.id
       GROUP BY s.id
       ORDER BY s.created_at DESC, s.id DESC`,
    )
    .all() as unknown as InventorySessionView[];
}

export function getInventorySession(
  db: DatabaseSync,
  id: number,
): { session: InventorySessionView; lines: InventoryLineView[] } {
  const session = db
    .prepare(
      `SELECT
         s.*,
         l.name AS location_name,
         COUNT(il.id) AS line_count,
         SUM(CASE WHEN il.counted_base IS NOT NULL THEN 1 ELSE 0 END) AS counted_count,
         SUM(CASE WHEN il.counted_base IS NOT NULL AND ROUND(il.counted_base - il.expected_base, 6) <> 0 THEN 1 ELSE 0 END) AS discrepancy_count
       FROM inventory_sessions s
       JOIN stock_locations l ON l.id = s.location_id
       LEFT JOIN inventory_lines il ON il.session_id = s.id
       WHERE s.id = ?
       GROUP BY s.id`,
    )
    .get(id) as unknown as InventorySessionView | undefined;
  if (!session) throw new Error("Session d'inventaire introuvable.");

  const lines = db
    .prepare(
      `SELECT
         il.*,
         a.name AS article_name,
         u.name AS unit_name,
         sl.name AS location_name
       FROM inventory_lines il
       JOIN articles a ON a.id = il.article_id
       JOIN stock_locations sl ON sl.id = il.location_id
       LEFT JOIN units u ON u.id = a.unit_id
       WHERE il.session_id = ?
       ORDER BY a.name COLLATE NOCASE, il.lot_reference COLLATE NOCASE, il.id`,
    )
    .all(id) as unknown as InventoryLineView[];

  return { session, lines };
}

export function createInventorySession(
  db: DatabaseSync,
  input: CreateInventorySessionInput,
): InventorySession {
  return withSavepoint(db, () => {
    const location = db
      .prepare("SELECT id FROM stock_locations WHERE id = ?")
      .get(input.location_id);
    if (!location) throw new Error("Emplacement introuvable.");
    const scope = input.scope === "partial" ? "partial" : "full";
    const reference = nextReference(db);
    const note = input.note?.trim() || null;

    const info = db
      .prepare(
        `INSERT INTO inventory_sessions (reference, status, location_id, scope, note)
         VALUES (?, 'draft', ?, ?, ?)`,
      )
      .run(reference, input.location_id, scope, note);
    return getSession(db, Number(info.lastInsertRowid));
  });
}

interface SnapshotLine {
  article_id: number;
  location_id: number;
  lot_reference: string | null;
  expected_base: number;
  unit_cost_base: number;
}

function snapshotLines(db: DatabaseSync, locationId: number, scope: "full" | "partial"): SnapshotLine[] {
  const lotRows = db
    .prepare(
      `SELECT
         sl.article_id,
         sl.location_id,
         sl.reference AS lot_reference,
         ROUND(SUM(sl.remaining_base), 6) AS expected_base,
         CASE WHEN SUM(sl.remaining_base) > 0
           THEN ROUND(SUM(sl.remaining_base * sl.unit_cost_base) / SUM(sl.remaining_base), 6)
           ELSE 0 END AS unit_cost_base
       FROM stock_layers sl
       JOIN articles a ON a.id = sl.article_id
       WHERE sl.location_id = ? AND a.stockable = 1 AND sl.remaining_base > 0
       GROUP BY sl.article_id, sl.reference`,
    )
    .all(locationId) as unknown as SnapshotLine[];

  if (scope !== "full") return lotRows;

  const articles = db
    .prepare(
      `SELECT a.id, COALESCE(l.unit_cost_base, 0) AS unit_cost_base
       FROM articles a
       LEFT JOIN (
         SELECT article_id, location_id,
           ROUND(SUM(remaining_base * unit_cost_base) / NULLIF(SUM(remaining_base), 0), 6) AS unit_cost_base
         FROM stock_layers
         WHERE location_id = ? AND remaining_base > 0
         GROUP BY article_id
       ) l ON l.article_id = a.id
       WHERE a.stockable = 1
       ORDER BY a.name`,
    )
    .all(locationId) as unknown as { id: number; unit_cost_base: number }[];

  const seen = new Set<string>();
  for (const row of lotRows) seen.add(`${row.article_id}::${lotKey(row.lot_reference)}`);

  const result = [...lotRows];
  for (const article of articles) {
    const key = `${article.id}::`;
    if (!seen.has(key)) {
      result.push({
        article_id: article.id,
        location_id: locationId,
        lot_reference: null,
        expected_base: 0,
        unit_cost_base: roundQuantity(article.unit_cost_base ?? 0),
      });
    }
  }
  return result;
}

export function startInventorySession(db: DatabaseSync, id: number): InventorySession {
  return withSavepoint(db, () => {
    const session = getSession(db, id);
    assertStatus(session, ["draft"]);
    db.prepare("DELETE FROM inventory_lines WHERE session_id = ?").run(id);

    const lines = snapshotLines(db, session.location_id, session.scope);
    const insert = db.prepare(
      `INSERT INTO inventory_lines (
         session_id, article_id, location_id, lot_reference,
         expected_base, unit_cost_base
       ) VALUES (?, ?, ?, ?, ?, ?)`,
    );
    for (const line of lines) {
      insert.run(
        id,
        line.article_id,
        line.location_id,
        line.lot_reference,
        roundQuantity(line.expected_base),
        roundQuantity(line.unit_cost_base),
      );
    }

    db.prepare(
      "UPDATE inventory_sessions SET status = 'in_progress', started_at = ? WHERE id = ?",
    ).run(now(), id);
    return getSession(db, id);
  });
}

export function updateInventoryLines(
  db: DatabaseSync,
  sessionId: number,
  inputs: InventoryLineInput[],
): InventoryLineView[] {
  return withSavepoint(db, () => {
    const session = getSession(db, sessionId);
    assertStatus(session, ["in_progress"]);

    const update = db.prepare(
      `UPDATE inventory_lines
       SET counted_base = ?, note = ?, delta_base = CASE WHEN ? IS NULL THEN NULL ELSE ROUND(? - expected_base, 6) END
       WHERE id = ? AND session_id = ?`,
    );
    for (const input of inputs) {
      if (input.counted_base !== null) {
        if (!Number.isFinite(input.counted_base) || input.counted_base < 0) {
          throw new Error("La quantité comptée doit être supérieure ou égale à 0.");
        }
      }
      const counted = input.counted_base === null ? null : roundQuantity(input.counted_base);
      const note = input.note?.trim() || null;
      update.run(counted, note, counted, counted, input.id, sessionId);
    }

    return db
      .prepare(
        `SELECT
           il.*,
           a.name AS article_name,
           u.name AS unit_name,
           sl.name AS location_name
         FROM inventory_lines il
         JOIN articles a ON a.id = il.article_id
         JOIN stock_locations sl ON sl.id = il.location_id
         LEFT JOIN units u ON u.id = a.unit_id
         WHERE il.session_id = ?
         ORDER BY a.name COLLATE NOCASE, il.lot_reference COLLATE NOCASE, il.id`,
      )
      .all(sessionId) as unknown as InventoryLineView[];
  });
}

function currentLotQuantity(
  db: DatabaseSync,
  articleId: number,
  locationId: number,
  lotReference: string | null,
): number {
  const row = db
    .prepare(
      `SELECT COALESCE(ROUND(SUM(remaining_base), 6), 0) AS qty
       FROM stock_layers
       WHERE article_id = ? AND location_id = ? AND reference IS ? AND remaining_base > 0`,
    )
    .get(articleId, locationId, lotReference) as { qty: number };
  return Number(row.qty) || 0;
}

function insertAdjustmentMovement(
  db: DatabaseSync,
  input: {
    kind: "in" | "out";
    article_id: number;
    location_id: number;
    quantity_base: number;
    unit_cost_base: number;
    reference: string | null;
    note: string;
    group_id: string;
  },
): number {
  const totalCost = input.kind === "in" ? roundQuantity(input.quantity_base * input.unit_cost_base) : 0;
  const info = db
    .prepare(
      `INSERT INTO stock_movements (
         occurred_at, kind, article_id, location_id, related_location_id,
         quantity_base, unit_cost_base, total_cost, packaging_id, input_quantity,
         reference, reference_locked, note, group_id, service_article_id, service_quantity
       ) VALUES (datetime('now'), ?, ?, ?, NULL, ?, ?, ?, NULL, ?, ?, ?, ?, ?, NULL, NULL)`,
    )
    .run(
      input.kind === "in" ? "adjustment" : "out",
      input.article_id,
      input.location_id,
      roundQuantity(input.quantity_base),
      roundQuantity(input.unit_cost_base),
      roundQuantity(totalCost),
      roundQuantity(input.quantity_base),
      input.reference,
      input.kind === "out" ? 1 : 0,
      input.note,
      input.group_id,
    );
  return Number(info.lastInsertRowid);
}

export function validateInventorySession(db: DatabaseSync, id: number): InventorySession {
  return withSavepoint(db, () => {
    const session = getSession(db, id);
    assertStatus(session, ["in_progress"]);

    const lines = db
      .prepare(
        `SELECT * FROM inventory_lines WHERE session_id = ? ORDER BY id`,
      )
      .all(id) as unknown as Array<{
      id: number;
      article_id: number;
      location_id: number;
      lot_reference: string | null;
      expected_base: number;
      counted_base: number | null;
      unit_cost_base: number;
    }>;

    const uncounted = lines.filter((line) => line.counted_base === null);
    if (uncounted.length > 0) {
      throw new Error(
        `${uncounted.length} ligne(s) non comptée(s). Saisissez toutes les quantités avant validation.`,
      );
    }

    // Refuse si le stock a bougé depuis le snapshot (par lot et total article/emplacement).
    for (const line of lines) {
      const current = currentLotQuantity(db, line.article_id, line.location_id, line.lot_reference);
      if (roundQuantity(current) !== roundQuantity(line.expected_base)) {
        throw new Error(
          "Le stock a changé depuis le démarrage de l'inventaire. Annulez et recréez une session pour repartir d'un snapshot à jour.",
        );
      }
    }
    const totals = new Map<string, number>();
    for (const line of lines) {
      const key = `${line.article_id}::${line.location_id}`;
      totals.set(key, roundQuantity((totals.get(key) ?? 0) + line.expected_base));
    }
    for (const [key, expectedTotal] of totals) {
      const [articleId, locationId] = key.split("::").map(Number);
      const row = db
        .prepare(
          `SELECT COALESCE(ROUND(SUM(remaining_base), 6), 0) AS qty
           FROM stock_layers
           WHERE article_id = ? AND location_id = ? AND remaining_base > 0`,
        )
        .get(articleId, locationId) as { qty: number };
      if (roundQuantity(Number(row.qty) || 0) !== expectedTotal) {
        throw new Error(
          "Le stock a changé depuis le démarrage de l'inventaire. Annulez et recréez une session pour repartir d'un snapshot à jour.",
        );
      }
    }

    const groupId = randomUUID();
    const updateLine = db.prepare(
      "UPDATE inventory_lines SET delta_base = ?, adjustment_movement_id = ? WHERE id = ?",
    );

    for (const line of lines) {
      const counted = roundQuantity(line.counted_base ?? 0);
      const expected = roundQuantity(line.expected_base);
      const delta = roundQuantity(counted - expected);
      let movementId: number | null = null;

      if (delta > 0) {
        const reference = line.lot_reference ?? `INV-${session.reference}`;
        movementId = insertAdjustmentMovement(db, {
          kind: "in",
          article_id: line.article_id,
          location_id: line.location_id,
          quantity_base: delta,
          unit_cost_base: roundQuantity(line.unit_cost_base),
          reference,
          note: `Inventaire ${session.reference}`,
          group_id: groupId,
        });
      } else if (delta < 0) {
        movementId = insertAdjustmentMovement(db, {
          kind: "out",
          article_id: line.article_id,
          location_id: line.location_id,
          quantity_base: roundQuantity(Math.abs(delta)),
          unit_cost_base: 0,
          reference: line.lot_reference,
          note: `Inventaire ${session.reference}`,
          group_id: groupId,
        });
      }

      updateLine.run(delta, movementId, line.id);
    }

    // Rejoue le FIFO pour matérialiser couches/allocations des ajustements.
    rebuildStockState(db);

    db.prepare(
      "UPDATE inventory_sessions SET status = 'validated', validated_at = ? WHERE id = ?",
    ).run(now(), id);
    return getSession(db, id);
  });
}

export function cancelInventorySession(db: DatabaseSync, id: number): InventorySession {
  return withSavepoint(db, () => {
    const session = getSession(db, id);
    assertStatus(session, ["draft", "in_progress"]);
    db.prepare(
      "UPDATE inventory_sessions SET status = 'cancelled', cancelled_at = ? WHERE id = ?",
    ).run(now(), id);
    return getSession(db, id);
  });
}

export function removeInventorySession(db: DatabaseSync, id: number): void {
  withSavepoint(db, () => {
    const session = getSession(db, id);
    if (session.status === "validated") {
      throw new Error("Impossible de supprimer une session validée (ajustements déjà appliqués).");
    }
    db.prepare("DELETE FROM inventory_sessions WHERE id = ?").run(id);
  });
}
