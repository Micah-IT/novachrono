import type { DatabaseSync } from "node:sqlite";

export function computeFactor(
  db: DatabaseSync,
  id: number,
  seen: Set<number> = new Set(),
  cache: Map<number, number> = new Map(),
): number {
  const cached = cache.get(id);
  if (cached !== undefined) return cached;
  if (seen.has(id)) throw new Error("Cycle détecté dans le conditionnement");

  seen.add(id);
  const row = db
    .prepare("SELECT quantity_per_parent, parent_id FROM article_packaging WHERE id = ?")
    .get(id) as { quantity_per_parent: number; parent_id: number | null } | undefined;

  if (!row) throw new Error("Niveau de conditionnement introuvable");

  const factor = row.parent_id
    ? row.quantity_per_parent * computeFactor(db, row.parent_id, seen, cache)
    : row.quantity_per_parent;

  seen.delete(id);
  cache.set(id, factor);
  return factor;
}

export function recalculateArticlePackaging(db: DatabaseSync, articleId: number): void {
  const rows = db
    .prepare("SELECT id FROM article_packaging WHERE article_id = ?")
    .all(articleId) as { id: number }[];

  const cache = new Map<number, number>();
  const update = db.prepare(
    "UPDATE article_packaging SET base_unit_factor = ? WHERE id = ?",
  );

  for (const row of rows) {
    update.run(computeFactor(db, row.id, new Set(), cache), row.id);
  }
}

export function recalculateAllPackaging(db: DatabaseSync): void {
  const rows = db
    .prepare("SELECT DISTINCT article_id FROM article_packaging")
    .all() as { article_id: number }[];
  for (const row of rows) recalculateArticlePackaging(db, row.article_id);
}
