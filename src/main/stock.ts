import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  Article,
  ServiceRunInput,
  StockEntryInput,
  StockIssueInput,
  StockLevel,
  StockMovement,
  StockMovementKind,
  StockMovementView,
  StockTransferInput,
} from "../shared/types";
import { explodeService, roundQuantity } from "./consumption.ts";

/**
 * Gestion FIFO du stock.
 *
 * Toutes les quantités sont stockées dans l'unité de base de l'article.
 * Chaque entrée crée une couche (`stock_layers`) avec son coût unitaire ; les
 * sorties consomment les couches les plus anciennes et écrivent le détail dans
 * `stock_movement_allocations`. Le journal `stock_movements` n'est jamais
 * modifié ni supprimé.
 *
 * Les fonctions de ce module ne gèrent pas la transaction : l'appelant doit
 * envelopper les écritures dans une transaction (voir `repository.stock`).
 */

interface MovementInput {
  kind: StockMovementKind;
  article_id: number;
  location_id: number;
  related_location_id?: number | null;
  quantity_base: number;
  unit_cost_base: number;
  total_cost: number;
  packaging_id?: number | null;
  input_quantity?: number | null;
  reference?: string | null;
  note?: string | null;
  group_id?: string | null;
  service_article_id?: number | null;
  service_quantity?: number | null;
}

export interface StockAllocation {
  layer_id: number;
  quantity_base: number;
  unit_cost_base: number;
  total_cost: number;
}

function getArticle(db: DatabaseSync, id: number): Article {
  const row = db.prepare("SELECT * FROM articles WHERE id = ?").get(id) as unknown as
    | Article
    | undefined;
  if (!row) throw new Error("Article introuvable.");
  return row;
}

function getLocation(db: DatabaseSync, id: number): void {
  const row = db.prepare("SELECT id FROM stock_locations WHERE id = ?").get(id);
  if (!row) throw new Error("Emplacement de stock introuvable.");
}

function cleanText(value: string | null | undefined): string | null {
  const text = value?.trim() ?? "";
  return text.length > 0 ? text : null;
}

function assertPositive(value: number, label: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${label} doit être supérieure à 0.`);
  }
}

function assertCost(value: number): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error("Le coût total doit être supérieur ou égal à 0.");
  }
}

/** Convertit une quantité saisie (unité de base ou conditionnement) en base. */
export function toBaseQuantity(
  db: DatabaseSync,
  articleId: number,
  packagingId: number | null,
  quantity: number,
): number {
  assertPositive(quantity, "La quantité");

  if (packagingId === null) return roundQuantity(quantity);

  const row = db
    .prepare("SELECT article_id, base_unit_factor FROM article_packaging WHERE id = ?")
    .get(packagingId) as
    | { article_id: number; base_unit_factor: number }
    | undefined;

  if (!row) throw new Error("Conditionnement introuvable.");
  if (row.article_id !== articleId) {
    throw new Error("Le conditionnement choisi n'appartient pas à cet article.");
  }
  if (!Number.isFinite(row.base_unit_factor) || row.base_unit_factor <= 0) {
    throw new Error("Facteur de conditionnement invalide.");
  }

  return roundQuantity(quantity * row.base_unit_factor);
}

function insertMovement(db: DatabaseSync, input: MovementInput): StockMovement {
  const info = db
    .prepare(
      `INSERT INTO stock_movements (
        kind, article_id, location_id, related_location_id,
        quantity_base, unit_cost_base, total_cost, packaging_id, input_quantity,
        reference, note, group_id, service_article_id, service_quantity
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    )
    .run(
      input.kind,
      input.article_id,
      input.location_id,
      input.related_location_id ?? null,
      roundQuantity(input.quantity_base),
      roundQuantity(input.unit_cost_base),
      roundQuantity(input.total_cost),
      input.packaging_id ?? null,
      input.input_quantity === undefined || input.input_quantity === null
        ? null
        : roundQuantity(input.input_quantity),
      cleanText(input.reference),
      cleanText(input.note),
      input.group_id ?? null,
      input.service_article_id ?? null,
      input.service_quantity === undefined || input.service_quantity === null
        ? null
        : roundQuantity(input.service_quantity),
    );

  return db
    .prepare("SELECT * FROM stock_movements WHERE id = ?")
    .get(Number(info.lastInsertRowid)) as unknown as StockMovement;
}

function insertLayer(
  db: DatabaseSync,
  movement: StockMovement,
  quantityBase: number,
  unitCostBase: number,
): void {
  db.prepare(
    `INSERT INTO stock_layers (
      movement_id, article_id, location_id, quantity_base_initial,
      remaining_base, unit_cost_base, created_at
    ) VALUES (?,?,?,?,?,?,?)`,
  ).run(
    movement.id,
    movement.article_id,
    movement.location_id,
    roundQuantity(quantityBase),
    roundQuantity(quantityBase),
    roundQuantity(unitCostBase),
    movement.occurred_at,
  );
}

function assertStockable(article: Article): Article {
  if (!article.stockable) {
    throw new Error("Seul un article suivi en stock peut entrer ou sortir du stock.");
  }
  return article;
}

/** Répartit une sortie sur les couches les plus anciennes, sans les modifier. */
export function planFifo(
  db: DatabaseSync,
  articleId: number,
  locationId: number,
  quantityBase: number,
): StockAllocation[] {
  assertPositive(quantityBase, "La quantité");
  const required = roundQuantity(quantityBase);

  const layers = db
    .prepare(
      `SELECT id, remaining_base, unit_cost_base
       FROM stock_layers
       WHERE article_id = ? AND location_id = ? AND remaining_base > 0
       ORDER BY created_at, id`,
    )
    .all(articleId, locationId) as unknown as {
    id: number;
    remaining_base: number;
    unit_cost_base: number;
  }[];

  const available = roundQuantity(
    layers.reduce((total, layer) => total + layer.remaining_base, 0),
  );
  if (available < required) {
    throw new Error(
      `Stock insuffisant : ${available} disponible(s) en unité de base, ${required} demandé(s).`,
    );
  }

  const allocations: StockAllocation[] = [];
  let remaining = required;

  for (const layer of layers) {
    if (remaining <= 0) break;
    const quantity = Math.min(roundQuantity(Math.min(layer.remaining_base, remaining)), remaining);
    if (quantity <= 0) continue;

    allocations.push({
      layer_id: layer.id,
      quantity_base: quantity,
      unit_cost_base: layer.unit_cost_base,
      total_cost: roundQuantity(quantity * layer.unit_cost_base),
    });
    remaining = roundQuantity(remaining - quantity);
  }

  if (remaining > 0) {
    throw new Error("Impossible de répartir la sortie sur le stock disponible.");
  }

  return allocations;
}

function summarize(allocations: StockAllocation[]): { total: number; unit: number } {
  const quantity = roundQuantity(
    allocations.reduce((total, item) => total + item.quantity_base, 0),
  );
  const total = roundQuantity(
    allocations.reduce((sum, item) => sum + item.total_cost, 0),
  );
  return {
    total,
    unit: quantity > 0 ? roundQuantity(total / quantity) : 0,
  };
}

function applyAllocations(
  db: DatabaseSync,
  movementId: number,
  allocations: StockAllocation[],
): void {
  const read = db.prepare("SELECT remaining_base FROM stock_layers WHERE id = ?");
  const update = db.prepare("UPDATE stock_layers SET remaining_base = ? WHERE id = ?");
  const insert = db.prepare(
    `INSERT INTO stock_movement_allocations (
      movement_id, layer_id, quantity_base, unit_cost_base, total_cost
    ) VALUES (?,?,?,?,?)`,
  );

  for (const allocation of allocations) {
    const row = read.get(allocation.layer_id) as
      | { remaining_base: number }
      | undefined;
    if (!row) throw new Error("Couche de stock introuvable.");

    const next = Math.max(
      0,
      roundQuantity(row.remaining_base - allocation.quantity_base),
    );
    update.run(next, allocation.layer_id);
    insert.run(
      movementId,
      allocation.layer_id,
      allocation.quantity_base,
      allocation.unit_cost_base,
      allocation.total_cost,
    );
  }
}

/** Entrée en stock : crée une couche FIFO au coût réel. */
export function receiveStock(db: DatabaseSync, input: StockEntryInput): StockMovement {
  const article = assertStockable(getArticle(db, input.article_id));
  getLocation(db, input.location_id);
  assertCost(input.total_cost ?? 0);

  const baseQuantity = toBaseQuantity(
    db,
    article.id,
    input.packaging_id ?? null,
    input.quantity,
  );
  const unitCost = roundQuantity((input.total_cost ?? 0) / baseQuantity);

  const movement = insertMovement(db, {
    kind: "in",
    article_id: article.id,
    location_id: input.location_id,
    quantity_base: baseQuantity,
    unit_cost_base: unitCost,
    total_cost: input.total_cost ?? 0,
    packaging_id: input.packaging_id ?? null,
    input_quantity: input.quantity,
    reference: input.reference,
    note: input.note,
  });

  insertLayer(db, movement, baseQuantity, unitCost);
  return movement;
}

/** Sortie manuelle : consomme les couches FIFO, refuse le stock négatif. */
export function issueStock(db: DatabaseSync, input: StockIssueInput): StockMovement {
  const article = assertStockable(getArticle(db, input.article_id));
  getLocation(db, input.location_id);

  const baseQuantity = toBaseQuantity(
    db,
    article.id,
    input.packaging_id ?? null,
    input.quantity,
  );
  const allocations = planFifo(db, article.id, input.location_id, baseQuantity);
  const cost = summarize(allocations);

  const movement = insertMovement(db, {
    kind: "out",
    article_id: article.id,
    location_id: input.location_id,
    quantity_base: baseQuantity,
    unit_cost_base: cost.unit,
    total_cost: cost.total,
    packaging_id: input.packaging_id ?? null,
    input_quantity: input.quantity,
    reference: input.reference,
    note: input.note,
  });

  applyAllocations(db, movement.id, allocations);
  return movement;
}

/** Transfert entre emplacements : conserve les coûts des couches. */
export function transferStock(
  db: DatabaseSync,
  input: StockTransferInput,
): StockMovement[] {
  if (input.from_location_id === input.to_location_id) {
    throw new Error("Les emplacements de départ et d'arrivée doivent être différents.");
  }

  const article = assertStockable(getArticle(db, input.article_id));
  getLocation(db, input.from_location_id);
  getLocation(db, input.to_location_id);

  const baseQuantity = toBaseQuantity(
    db,
    article.id,
    input.packaging_id ?? null,
    input.quantity,
  );
  const allocations = planFifo(db, article.id, input.from_location_id, baseQuantity);
  const cost = summarize(allocations);
  const groupId = randomUUID();

  const outMovement = insertMovement(db, {
    kind: "transfer_out",
    article_id: article.id,
    location_id: input.from_location_id,
    related_location_id: input.to_location_id,
    quantity_base: baseQuantity,
    unit_cost_base: cost.unit,
    total_cost: cost.total,
    packaging_id: input.packaging_id ?? null,
    input_quantity: input.quantity,
    reference: input.reference,
    note: input.note,
    group_id: groupId,
  });
  applyAllocations(db, outMovement.id, allocations);

  const inMovement = insertMovement(db, {
    kind: "transfer_in",
    article_id: article.id,
    location_id: input.to_location_id,
    related_location_id: input.from_location_id,
    quantity_base: baseQuantity,
    unit_cost_base: cost.unit,
    total_cost: cost.total,
    packaging_id: input.packaging_id ?? null,
    input_quantity: input.quantity,
    reference: input.reference,
    note: input.note,
    group_id: groupId,
  });

  for (const allocation of allocations) {
    insertLayer(
      db,
      inMovement,
      allocation.quantity_base,
      allocation.unit_cost_base,
    );
  }

  return [outMovement, inMovement];
}

/** Exécute un service : sort les composants FIFO, en une seule opération. */
export function runService(db: DatabaseSync, input: ServiceRunInput): StockMovement[] {
  const service = getArticle(db, input.service_article_id);
  if (service.stockable) {
    throw new Error("Seul un article non suivi en stock peut être exécuté comme service.");
  }
  getLocation(db, input.location_id);
  assertPositive(input.quantity, "La quantité de service");

  const lines = explodeService(db, service.id);
  if (lines.length === 0) {
    throw new Error("Ce service n'a aucune consommation à sortir.");
  }

  // Tout est vérifié avant la moindre écriture : un service ne peut pas
  // consommer la moitié de ses composants puis échouer.
  const plans = lines.map((line) => {
    const consumed = getArticle(db, line.consumed_article_id);
    if (!consumed.stockable) {
      throw new Error(
        `L'article « ${consumed.name} » n'est plus suivi en stock : corrigez sa fiche avant d'exécuter le service.`,
      );
    }
    const quantity = roundQuantity(line.base_quantity * input.quantity);
    assertPositive(quantity, "La quantité consommée");
    return {
      article: consumed,
      quantity,
      allocations: planFifo(db, consumed.id, input.location_id, quantity),
    };
  });

  const groupId = randomUUID();
  const movements: StockMovement[] = [];

  for (const plan of plans) {
    const cost = summarize(plan.allocations);
    const movement = insertMovement(db, {
      kind: "service",
      article_id: plan.article.id,
      location_id: input.location_id,
      quantity_base: plan.quantity,
      unit_cost_base: cost.unit,
      total_cost: cost.total,
      reference: input.reference,
      note: input.note,
      group_id: groupId,
      service_article_id: service.id,
      service_quantity: input.quantity,
    });
    applyAllocations(db, movement.id, plan.allocations);
    movements.push(movement);
  }

  return movements;
}

/** Niveaux de stock par article stockable et par emplacement (zéro inclus). */
export function stockLevels(db: DatabaseSync): StockLevel[] {
  return db
    .prepare(
      `SELECT
         a.id AS article_id,
         a.name AS article_name,
         u.name AS unit_name,
         l.id AS location_id,
         l.name AS location_name,
         COALESCE(SUM(CASE WHEN sl.remaining_base > 0 THEN sl.remaining_base ELSE 0 END), 0) AS quantity_base,
         COALESCE(SUM(CASE WHEN sl.remaining_base > 0 THEN sl.remaining_base * sl.unit_cost_base ELSE 0 END), 0) AS value,
         a.min_stock AS min_stock
       FROM articles a
       CROSS JOIN stock_locations l
       LEFT JOIN stock_layers sl
         ON sl.article_id = a.id AND sl.location_id = l.id
       LEFT JOIN units u ON u.id = a.unit_id
       WHERE a.stockable = 1
       GROUP BY a.id, l.id
       ORDER BY a.name, l.name`,
    )
    .all() as unknown as StockLevel[];
}

/** Journal des mouvements, enrichi pour l'affichage. */
export function stockMovements(db: DatabaseSync, limit = 200): StockMovementView[] {
  const requested = Number.isFinite(limit) ? Math.floor(limit) : 200;
  const safeLimit = Math.max(1, Math.min(1000, requested));
  return db
    .prepare(
      `SELECT
         sm.*,
         a.name AS article_name,
         l.name AS location_name,
         rl.name AS related_location_name,
         ap.name AS packaging_name,
         sa.name AS service_article_name
       FROM stock_movements sm
       JOIN articles a ON a.id = sm.article_id
       JOIN stock_locations l ON l.id = sm.location_id
       LEFT JOIN stock_locations rl ON rl.id = sm.related_location_id
       LEFT JOIN article_packaging ap ON ap.id = sm.packaging_id
       LEFT JOIN articles sa ON sa.id = sm.service_article_id
       ORDER BY sm.id DESC
       LIMIT ?`,
    )
    .all(safeLimit) as unknown as StockMovementView[];
}

/** Quantité restante d'un article dans un emplacement. */
export function availableQuantity(
  db: DatabaseSync,
  articleId: number,
  locationId: number,
): number {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(remaining_base), 0) AS total
       FROM stock_layers
       WHERE article_id = ? AND location_id = ? AND remaining_base > 0`,
    )
    .get(articleId, locationId) as { total: number };
  return roundQuantity(row.total);
}
