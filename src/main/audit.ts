import type { DatabaseSync } from "node:sqlite";
import type { AuditLogEntry, AuditLogInput } from "../shared/types";

/**
 * Journal d'audit applicatif.
 *
 * Il conserve les mutations métier importantes avec un acteur, une action,
 * une entité et un résumé lisible. `details` reste du JSON brut : il est
 * stocké tel quel pour ne pas coupler le journal au modèle courant.
 */

function toEntityId(value: number | string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text.length > 0 ? text : null;
}

function serializeDetails(details: unknown): string | null {
  if (details === undefined || details === null) return null;
  try {
    return JSON.stringify(details);
  } catch {
    return null;
  }
}

export function writeAudit(db: DatabaseSync, input: AuditLogInput): void {
  db.prepare(
    `INSERT INTO audit_log (actor, action, entity, entity_id, summary, details, before_data, after_data)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    input.actor?.trim() || "local",
    input.action,
    input.entity,
    toEntityId(input.entity_id),
    input.summary,
    serializeDetails(input.details),
    serializeDetails(input.before),
    serializeDetails(input.after),
  );
}

export function listAudit(db: DatabaseSync, limit = 200): AuditLogEntry[] {
  const requested = Number.isFinite(limit) ? Math.floor(limit) : 200;
  const safeLimit = Math.max(1, Math.min(1000, requested));
  return db
    .prepare(
      `SELECT * FROM audit_log
       ORDER BY occurred_at DESC, id DESC
       LIMIT ?`,
    )
    .all(safeLimit) as unknown as AuditLogEntry[];
}
