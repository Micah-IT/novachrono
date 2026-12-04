import type { DatabaseSync } from "node:sqlite";
import type {
  LotSalePrice,
  LotSalePriceView,
  SetLotSalePriceInput,
} from "../shared/types";
import { roundQuantity } from "./consumption.ts";

/**
 * Prix de vente par lot.
 *
 * Un lot est identifié par son article et sa référence. Son prix de vente peut
 * être défini pour chaque conditionnement (et pour l'unité de base). Un prix
 * absent (ou nul) laisse la main au prix du catalogue. Ce prix est indépendant
 * du coût FIFO des couches : le stock garde son coût réel, la vente facture le
 * prix du lot.
 */

function cleanReference(value: string | null | undefined): string | null {
  const text = value?.trim() ?? "";
  return text.length > 0 ? text : null;
}

function articleUnitPrice(db: DatabaseSync, articleId: number): number {
  const row = db
    .prepare("SELECT unit_price FROM articles WHERE id = ?")
    .get(articleId) as { unit_price: number } | undefined;
  if (!row) throw new Error("Article introuvable.");
  return roundQuantity(Number(row.unit_price) || 0, 2);
}

function packagingRow(
  db: DatabaseSync,
  articleId: number,
  packagingId: number,
): { article_id: number; unit_price: number; base_unit_factor: number } {
  const row = db
    .prepare(
      "SELECT article_id, unit_price, base_unit_factor FROM article_packaging WHERE id = ?",
    )
    .get(packagingId) as
    | { article_id: number; unit_price: number; base_unit_factor: number }
    | undefined;
  if (!row) throw new Error("Conditionnement introuvable.");
  if (row.article_id !== articleId) {
    throw new Error("Le conditionnement n'appartient pas à l'article.");
  }
  if (!Number.isFinite(row.base_unit_factor) || row.base_unit_factor <= 0) {
    throw new Error("Facteur de conditionnement invalide.");
  }
  return row;
}

/** Prix de vente du catalogue pour une unité de base ou un conditionnement. */
export function catalogUnitPrice(
  db: DatabaseSync,
  articleId: number,
  packagingId: number | null,
): number {
  const base = articleUnitPrice(db, articleId);
  if (packagingId === null) return base;
  const pkg = packagingRow(db, articleId, packagingId);
  if (Number(pkg.unit_price) > 0) return roundQuantity(pkg.unit_price, 2);
  return roundQuantity(base * pkg.base_unit_factor, 2);
}

/** Prix explicite du lot, ou null si aucun prix n'est défini. */
export function explicitLotPrice(
  db: DatabaseSync,
  articleId: number,
  reference: string | null,
  packagingId: number | null,
): number | null {
  const row = db
    .prepare(
      `SELECT unit_price FROM lot_sale_prices
       WHERE article_id = ? AND reference IS ? AND packaging_id IS ?`,
    )
    .get(articleId, cleanReference(reference), packagingId) as
    | { unit_price: number }
    | undefined;
  if (!row) return null;
  const price = roundQuantity(Number(row.unit_price) || 0, 2);
  return price > 0 ? price : null;
}

/**
 * Prix de vente effectif d'un lot : prix explicite s'il existe, sinon prix du
 * catalogue pour le conditionnement demandé.
 */
export function lotUnitPrice(
  db: DatabaseSync,
  articleId: number,
  reference: string | null,
  packagingId: number | null,
): number {
  return (
    explicitLotPrice(db, articleId, reference, packagingId) ??
    catalogUnitPrice(db, articleId, packagingId)
  );
}

export function listLotSalePrices(db: DatabaseSync): LotSalePriceView[] {
  return db
    .prepare(
      `SELECT lsp.*, a.name AS article_name, ap.name AS packaging_name
       FROM lot_sale_prices lsp
       JOIN articles a ON a.id = lsp.article_id
       LEFT JOIN article_packaging ap ON ap.id = lsp.packaging_id
       ORDER BY a.name COLLATE NOCASE, lsp.reference COLLATE NOCASE,
         ap.name COLLATE NOCASE`,
    )
    .all() as unknown as LotSalePriceView[];
}

/** Crée, met à jour ou supprime (prix 0) le prix de vente d'un lot. */
export function setLotSalePrice(
  db: DatabaseSync,
  input: SetLotSalePriceInput,
): LotSalePrice | null {
  const article = db
    .prepare("SELECT id FROM articles WHERE id = ?")
    .get(input.article_id);
  if (!article) throw new Error("Article introuvable.");

  const packagingId = input.packaging_id ?? null;
  if (packagingId !== null) packagingRow(db, input.article_id, packagingId);

  const price = roundQuantity(Number(input.unit_price) || 0, 2);
  if (!Number.isFinite(price) || price < 0) {
    throw new Error("Le prix de vente doit être supérieur ou égal à 0.");
  }

  const reference = cleanReference(input.reference);
  const existing = db
    .prepare(
      `SELECT id FROM lot_sale_prices
       WHERE article_id = ? AND reference IS ? AND packaging_id IS ?`,
    )
    .get(input.article_id, reference, packagingId) as { id: number } | undefined;

  if (price <= 0) {
    if (existing) db.prepare("DELETE FROM lot_sale_prices WHERE id = ?").run(existing.id);
    return null;
  }

  if (existing) {
    db.prepare(
      "UPDATE lot_sale_prices SET unit_price = ?, updated_at = datetime('now') WHERE id = ?",
    ).run(price, existing.id);
    return db
      .prepare("SELECT * FROM lot_sale_prices WHERE id = ?")
      .get(existing.id) as unknown as LotSalePrice;
  }

  const info = db
    .prepare(
      `INSERT INTO lot_sale_prices (article_id, reference, packaging_id, unit_price)
       VALUES (?, ?, ?, ?)`,
    )
    .run(input.article_id, reference, packagingId, price);
  return db
    .prepare("SELECT * FROM lot_sale_prices WHERE id = ?")
    .get(Number(info.lastInsertRowid)) as unknown as LotSalePrice;
}
