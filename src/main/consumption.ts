import type { DatabaseSync } from "node:sqlite";

/**
 * Calculs de consommation, indépendants d'Electron pour être testables.
 *
 * Une consommation exprime une quantité dans l'unité de base de l'article
 * consommé, ou dans un de ses conditionnements. Dans ce second cas,
 * `base_unit_factor` convertit la quantité vers l'unité de base.
 */

export interface ConsumptionRecord {
  id: number;
  article_id: number;
  consumed_article_id: number;
  consumed_packaging_id: number | null;
  quantity: number;
}

export interface ConsumptionEdge {
  article_id: number;
  consumed_article_id: number;
}

export interface ConsumptionLine extends ConsumptionRecord {
  base_quantity: number;
}

export function roundQuantity(value: number, decimals = 6): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/** Quantité exprimée dans l'unité de base de l'article consommé. */
export function baseQuantity(db: DatabaseSync, consumption: ConsumptionRecord): number {
  if (consumption.consumed_packaging_id === null) {
    return consumption.quantity;
  }

  const row = db
    .prepare("SELECT base_unit_factor FROM article_packaging WHERE id = ?")
    .get(consumption.consumed_packaging_id) as { base_unit_factor: number } | undefined;

  if (!row) throw new Error("Conditionnement consommé introuvable.");
  if (!Number.isFinite(row.base_unit_factor) || row.base_unit_factor <= 0) {
    throw new Error("Facteur de conditionnement invalide.");
  }

  return roundQuantity(consumption.quantity * row.base_unit_factor);
}

/** Toutes les lignes d'un service, quantités normalisées en unité de base. */
export function explodeService(db: DatabaseSync, articleId: number): ConsumptionLine[] {
  const rows = db
    .prepare("SELECT * FROM article_consumptions WHERE article_id = ? ORDER BY id")
    .all(articleId) as unknown as ConsumptionRecord[];

  return rows.map((row) => ({ ...row, base_quantity: baseQuantity(db, row) }));
}

/**
 * Vrai si ajouter l'arête `articleId -> consumedArticleId` ferme un cycle.
 * `edges` ne doit pas contenir la ligne en cours de modification.
 */
export function wouldCreateCycle(
  edges: ConsumptionEdge[],
  articleId: number,
  consumedArticleId: number,
): boolean {
  const adjacency = new Map<number, number[]>();
  for (const edge of edges) {
    const list = adjacency.get(edge.article_id) ?? [];
    list.push(edge.consumed_article_id);
    adjacency.set(edge.article_id, list);
  }

  const stack = [consumedArticleId];
  const seen = new Set<number>();
  while (stack.length > 0) {
    const node = stack.pop() as number;
    if (node === articleId) return true;
    if (seen.has(node)) continue;
    seen.add(node);
    for (const next of adjacency.get(node) ?? []) stack.push(next);
  }

  return false;
}
