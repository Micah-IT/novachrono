import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  CreateTradeDocumentInput,
  TradeDocument,
  TradeDocumentView,
  TradeKind,
  TradeLineInput,
  TradeLineView,
  UpdateTradeDocumentInput,
} from "../shared/types";
import { roundQuantity } from "./consumption.ts";
import { issueStock, receiveStock } from "./stock.ts";

function now(): string {
  return new Date().toISOString().slice(0, 19).replace("T", " ");
}

function withSavepoint<T>(db: DatabaseSync, fn: () => T): T {
  db.exec("SAVEPOINT trade_change");
  try {
    const result = fn();
    db.exec("RELEASE trade_change");
    return result;
  } catch (error) {
    db.exec("ROLLBACK TO trade_change");
    db.exec("RELEASE trade_change");
    throw error;
  }
}

function getDocument(db: DatabaseSync, id: number): TradeDocument {
  const row = db
    .prepare("SELECT * FROM trade_documents WHERE id = ?")
    .get(id) as unknown as TradeDocument | undefined;
  if (!row) throw new Error("Document introuvable.");
  return row;
}

function nextReference(db: DatabaseSync, kind: TradeKind): string {
  const prefix = kind === "purchase" ? "ACH" : "VTE";
  const year = new Date().getFullYear();
  const base = `${prefix}-${year}-`;
  const row = db
    .prepare(
      "SELECT reference FROM trade_documents WHERE reference LIKE ? ORDER BY reference DESC LIMIT 1",
    )
    .get(`${base}%`) as { reference: string } | undefined;
  let next = 1;
  if (row) {
    const parsed = Number(row.reference.slice(base.length));
    if (Number.isFinite(parsed)) next = parsed + 1;
  }
  return `${base}${String(next).padStart(4, "0")}`;
}

function normalizeDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error("Date invalide.");
  return date.toISOString().slice(0, 10);
}

function assertPartnerKind(db: DatabaseSync, partnerId: number, kind: TradeKind): void {
  const row = db
    .prepare("SELECT kind FROM partners WHERE id = ?")
    .get(partnerId) as { kind: string } | undefined;
  if (!row) throw new Error("Tiers introuvable.");
  const ok =
    row.kind === "both" ||
    (kind === "purchase" && row.kind === "supplier") ||
    (kind === "sale" && row.kind === "customer");
  if (!ok) throw new Error("Le type de tiers ne correspond pas au document.");
}

function assertLocation(db: DatabaseSync, locationId: number): void {
  const row = db.prepare("SELECT id FROM stock_locations WHERE id = ?").get(locationId);
  if (!row) throw new Error("Emplacement introuvable.");
}

function normalizeLines(db: DatabaseSync, lines: TradeLineInput[], kind: TradeKind) {
  if (!lines.length) throw new Error("Ajoutez au moins une ligne.");
  return lines.map((line) => {
    const article = db
      .prepare("SELECT id, stockable, name FROM articles WHERE id = ?")
      .get(line.article_id) as { id: number; stockable: number; name: string } | undefined;
    if (!article) throw new Error("Article introuvable.");
    if (!article.stockable) {
      throw new Error(`L'article « ${article.name} » n'est pas suivi en stock.`);
    }
    if (!Number.isFinite(line.quantity) || line.quantity <= 0) {
      throw new Error("La quantité doit être supérieure à 0.");
    }
    if (!Number.isFinite(line.unit_price) || line.unit_price < 0) {
      throw new Error("Le prix unitaire doit être supérieur ou égal à 0.");
    }
    if (line.packaging_id !== null && line.packaging_id !== undefined) {
      const pkg = db
        .prepare("SELECT article_id FROM article_packaging WHERE id = ?")
        .get(line.packaging_id) as { article_id: number } | undefined;
      if (!pkg) throw new Error("Conditionnement introuvable.");
      if (pkg.article_id !== line.article_id) {
        throw new Error("Le conditionnement n'appartient pas à l'article.");
      }
    }
    const quantity = roundQuantity(line.quantity);
    const unit_price = roundQuantity(line.unit_price);
    return {
      article_id: line.article_id,
      packaging_id: line.packaging_id ?? null,
      quantity,
      unit_price,
      line_total: roundQuantity(quantity * unit_price),
      note: line.note?.trim() || null,
    };
  });
}

function replaceLines(db: DatabaseSync, documentId: number, lines: ReturnType<typeof normalizeLines>) {
  db.prepare("DELETE FROM trade_lines WHERE document_id = ?").run(documentId);
  const insert = db.prepare(
    `INSERT INTO trade_lines (document_id, article_id, packaging_id, quantity, unit_price, line_total, note)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  let total = 0;
  for (const line of lines) {
    insert.run(documentId, line.article_id, line.packaging_id, line.quantity, line.unit_price, line.line_total, line.note);
    total += line.line_total;
  }
  db.prepare("UPDATE trade_documents SET total_amount = ? WHERE id = ?").run(roundQuantity(total), documentId);
}

export function listTradeDocuments(db: DatabaseSync, kind?: TradeKind): TradeDocumentView[] {
  const where = kind ? "WHERE d.kind = ?" : "";
  const params = kind ? [kind] : [];
  return db
    .prepare(
      `SELECT d.*, p.name AS partner_name, l.name AS location_name, COUNT(tl.id) AS line_count
       FROM trade_documents d
       JOIN partners p ON p.id = d.partner_id
       JOIN stock_locations l ON l.id = d.location_id
       LEFT JOIN trade_lines tl ON tl.document_id = d.id
       ${where}
       GROUP BY d.id
       ORDER BY d.date DESC, d.id DESC`,
    )
    .all(...params) as unknown as TradeDocumentView[];
}

export function getTradeDocument(db: DatabaseSync, id: number): { document: TradeDocumentView; lines: TradeLineView[] } {
  const document = db
    .prepare(
      `SELECT d.*, p.name AS partner_name, l.name AS location_name, COUNT(tl.id) AS line_count
       FROM trade_documents d
       JOIN partners p ON p.id = d.partner_id
       JOIN stock_locations l ON l.id = d.location_id
       LEFT JOIN trade_lines tl ON tl.document_id = d.id
       WHERE d.id = ?
       GROUP BY d.id`,
    )
    .get(id) as unknown as TradeDocumentView | undefined;
  if (!document) throw new Error("Document introuvable.");
  const lines = db
    .prepare(
      `SELECT tl.*, a.name AS article_name, ap.name AS packaging_name
       FROM trade_lines tl
       JOIN articles a ON a.id = tl.article_id
       LEFT JOIN article_packaging ap ON ap.id = tl.packaging_id
       WHERE tl.document_id = ?
       ORDER BY tl.id`,
    )
    .all(id) as unknown as TradeLineView[];
  return { document, lines };
}

export function createTradeDocument(db: DatabaseSync, input: CreateTradeDocumentInput): TradeDocument {
  return withSavepoint(db, () => {
    if (input.kind !== "purchase" && input.kind !== "sale") throw new Error("Type de document invalide.");
    assertPartnerKind(db, input.partner_id, input.kind);
    assertLocation(db, input.location_id);
    const lines = normalizeLines(db, input.lines, input.kind);
    const reference = nextReference(db, input.kind);
    const date = normalizeDate(input.date);
    const note = input.note?.trim() || null;
    const info = db
      .prepare(
        `INSERT INTO trade_documents (reference, kind, partner_id, location_id, status, date, note, total_amount)
         VALUES (?, ?, ?, ?, 'draft', ?, ?, 0)`,
      )
      .run(reference, input.kind, input.partner_id, input.location_id, date, note);
    const id = Number(info.lastInsertRowid);
    replaceLines(db, id, lines);
    return getDocument(db, id);
  });
}

export function updateTradeDocument(db: DatabaseSync, id: number, input: UpdateTradeDocumentInput): TradeDocument {
  return withSavepoint(db, () => {
    const doc = getDocument(db, id);
    if (doc.status !== "draft") throw new Error("Seul un brouillon peut être modifié.");
    const partnerId = input.partner_id ?? doc.partner_id;
    const locationId = input.location_id ?? doc.location_id;
    const date = input.date ? normalizeDate(input.date) : doc.date;
    const note = input.note !== undefined ? (input.note?.trim() || null) : doc.note;
    assertPartnerKind(db, partnerId, doc.kind);
    assertLocation(db, locationId);
    db.prepare(
      "UPDATE trade_documents SET partner_id = ?, location_id = ?, date = ?, note = ? WHERE id = ?",
    ).run(partnerId, locationId, date, note, id);
    if (input.lines) {
      const lines = normalizeLines(db, input.lines, doc.kind);
      replaceLines(db, id, lines);
    }
    return getDocument(db, id);
  });
}

export function validateTradeDocument(db: DatabaseSync, id: number): TradeDocument {
  return withSavepoint(db, () => {
    const doc = getDocument(db, id);
    if (doc.status !== "draft") throw new Error("Seul un brouillon peut être validé.");
    const lines = db
      .prepare("SELECT * FROM trade_lines WHERE document_id = ? ORDER BY id")
      .all(id) as unknown as Array<{
      article_id: number;
      packaging_id: number | null;
      quantity: number;
      unit_price: number;
      line_total: number;
    }>;
    if (!lines.length) throw new Error("Le document ne contient aucune ligne.");

    const groupNote = `${doc.kind === "purchase" ? "Achat" : "Vente"} ${doc.reference}`;
    for (const line of lines) {
      if (doc.kind === "purchase") {
        receiveStock(db, {
          article_id: line.article_id,
          location_id: doc.location_id,
          packaging_id: line.packaging_id,
          quantity: line.quantity,
          total_cost: line.line_total,
          reference: doc.reference,
          note: groupNote,
          occurred_at: doc.date,
        });
      } else {
        issueStock(db, {
          article_id: line.article_id,
          location_id: doc.location_id,
          packaging_id: line.packaging_id,
          quantity: line.quantity,
          note: groupNote,
          occurred_at: doc.date,
        });
      }
    }

    db.prepare(
      "UPDATE trade_documents SET status = 'validated', validated_at = ? WHERE id = ?",
    ).run(now(), id);
    return getDocument(db, id);
  });
}

export function cancelTradeDocument(db: DatabaseSync, id: number): TradeDocument {
  return withSavepoint(db, () => {
    const doc = getDocument(db, id);
    if (doc.status !== "draft") throw new Error("Seul un brouillon peut être annulé.");
    db.prepare(
      "UPDATE trade_documents SET status = 'cancelled', cancelled_at = ? WHERE id = ?",
    ).run(now(), id);
    return getDocument(db, id);
  });
}

export function removeTradeDocument(db: DatabaseSync, id: number): void {
  withSavepoint(db, () => {
    const doc = getDocument(db, id);
    if (doc.status === "validated") {
      throw new Error("Impossible de supprimer un document validé.");
    }
    db.prepare("DELETE FROM trade_documents WHERE id = ?").run(id);
  });
}
