import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  Article,
  ServiceRunInput,
  StockEntryInput,
  StockIssueInput,
  StockLevel,
  StockLot,
  StockLotDetail,
  StockMovement,
  StockMovementKind,
  StockMovementUpdate,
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
 * `stock_movement_allocations`.
 *
 * Le journal `stock_movements` sert de source de vérité : une modification ou
 * une suppression rejoue le journal et recalcule toutes les couches FIFO. Si le
 * résultat rendrait le stock négatif, l'opération est refusée.
 *
 * Une **référence** identifie un lot d'un article. Par défaut le FIFO consomme
 * le lot dont la plus ancienne couche est la plus vieille ; une sortie peut
 * forcer une référence précise (`reference_locked = 1`), y compris le lot sans
 * référence.
 *
 * Les fonctions de ce module gèrent leurs propres points de sauvegarde, mais
 * l'appelant peut les envelopper dans une transaction (voir `repository.stock`).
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
  reference_locked?: 0 | 1;
  note?: string | null;
  group_id?: string | null;
  service_article_id?: number | null;
  service_quantity?: number | null;
  occurred_at?: string | null;
}

export interface StockAllocation {
  layer_id: number;
  quantity_base: number;
  unit_cost_base: number;
  total_cost: number;
  reference: string | null;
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

/** Convertit une quantité en unité de base vers le conditionnement saisi. */
export function fromBaseQuantity(
  db: DatabaseSync,
  articleId: number,
  packagingId: number | null,
  quantityBase: number,
): number {
  if (packagingId === null) return roundQuantity(quantityBase);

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

  return roundQuantity(quantityBase / row.base_unit_factor);
}

function insertMovement(db: DatabaseSync, input: MovementInput): StockMovement {
  const info = db
    .prepare(
      `INSERT INTO stock_movements (
        occurred_at, kind, article_id, location_id, related_location_id,
        quantity_base, unit_cost_base, total_cost, packaging_id, input_quantity,
        reference, reference_locked, note, group_id, service_article_id, service_quantity
      ) VALUES (COALESCE(?, datetime('now')), ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    )
    .run(
      input.occurred_at ?? null,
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
      input.reference_locked ?? 0,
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
  reference: string | null,
): void {
  db.prepare(
    `INSERT INTO stock_layers (
      movement_id, article_id, location_id, quantity_base_initial,
      remaining_base, unit_cost_base, reference, created_at
    ) VALUES (?,?,?,?,?,?,?,?)`,
  ).run(
    movement.id,
    movement.article_id,
    movement.location_id,
    roundQuantity(quantityBase),
    roundQuantity(quantityBase),
    roundQuantity(unitCostBase),
    cleanText(reference),
    movement.occurred_at,
  );
}

function assertStockable(article: Article): Article {
  if (!article.stockable) {
    throw new Error("Seul un article suivi en stock peut entrer ou sortir du stock.");
  }
  return article;
}

/** Demande de sortie FIFO, en unité de base, éventuellement liée à un lot. */
export interface FifoRequest {
  quantity_base: number;
  reference?: string | null;
  locked?: boolean;
}

/**
 * Répartit plusieurs sorties successives sur les couches, sans les modifier.
 *
 * Les couches sont regroupées par référence (lot) : un lot est consommé
 * entièrement, dans l'ordre de ses propres couches, avant de passer au lot
 * suivant. L'ordre des lots suit leur plus ancienne couche. `locked` force une
 * référence précise (y compris `null` = lot sans référence).
 *
 * Le calcul tient compte des demandes précédentes dans le tableau : deux lignes
 * de vente ne peuvent donc pas consommer deux fois la même quantité. Un map
 * `remainingOverrides` permet de rejouer le calcul sur un stock virtuel.
 */
export function planFifoBatch(
  db: DatabaseSync,
  articleId: number,
  locationId: number,
  requests: FifoRequest[],
  remainingOverrides?: Map<number, number>,
): StockAllocation[][] {
  const allLayers = db
    .prepare(
      `SELECT id, remaining_base, unit_cost_base, reference
       FROM stock_layers
       WHERE article_id = ? AND location_id = ?
       ORDER BY created_at, id`,
    )
    .all(articleId, locationId) as unknown as {
    id: number;
    remaining_base: number;
    unit_cost_base: number;
    reference: string | null;
  }[];

  // L'âge d'un lot est sa toute première couche, même épuisée : tant qu'il lui
  // reste du stock, le lot garde son rang FIFO d'origine.
  const lotOrder = new Map<string | null, number>();
  allLayers.forEach((layer, index) => {
    if (!lotOrder.has(layer.reference)) lotOrder.set(layer.reference, index);
  });

  const remaining = new Map<number, number>();
  for (const layer of allLayers) remaining.set(layer.id, layer.remaining_base);
  if (remainingOverrides) {
    for (const [layerId, quantity] of remainingOverrides) {
      remaining.set(layerId, quantity);
    }
  }

  return requests.map((request) => {
    assertPositive(request.quantity_base, "La quantité");
    const required = roundQuantity(request.quantity_base);
    const locked = request.locked === true;
    const reference = request.reference ?? null;

    const layers = allLayers
      .map((layer) => ({
        ...layer,
        remaining_base: remaining.get(layer.id) ?? 0,
      }))
      .filter(
        (layer) =>
          layer.remaining_base > 0 && (!locked || layer.reference === reference),
      );

    const available = roundQuantity(
      layers.reduce((total, layer) => total + layer.remaining_base, 0),
    );
    if (available < required) {
      const lot = locked
        ? ` pour la référence « ${reference ?? "sans référence"} »`
        : "";
      throw new Error(
        `Stock insuffisant${lot} : ${available} disponible(s) en unité de base, ${required} demandé(s).`,
      );
    }

    // Regrouper par lot puis ordonner selon l'âge du lot.
    const lots = new Map<string | null, typeof layers>();
    for (const layer of layers) {
      const lot = lots.get(layer.reference);
      if (lot) lot.push(layer);
      else lots.set(layer.reference, [layer]);
    }
    const orderedLots = [...lots.entries()].sort(
      (a, b) => (lotOrder.get(a[0]) ?? 0) - (lotOrder.get(b[0]) ?? 0),
    );

    const allocations: StockAllocation[] = [];
    let left = required;

    for (const [, lot] of orderedLots) {
      for (const layer of lot) {
        if (left <= 0) break;
        const quantity = Math.min(
          roundQuantity(Math.min(layer.remaining_base, left)),
          left,
        );
        if (quantity <= 0) continue;

        allocations.push({
          layer_id: layer.id,
          quantity_base: quantity,
          unit_cost_base: layer.unit_cost_base,
          total_cost: roundQuantity(quantity * layer.unit_cost_base),
          reference: layer.reference,
        });
        left = roundQuantity(left - quantity);
        remaining.set(
          layer.id,
          roundQuantity((remaining.get(layer.id) ?? 0) - quantity),
        );
      }
      if (left <= 0) break;
    }

    if (left > 0) {
      throw new Error("Impossible de répartir la sortie sur le stock disponible.");
    }

    return allocations;
  });
}

/** Répartit une sortie unique sur les couches, sans les modifier. */
export function planFifo(
  db: DatabaseSync,
  articleId: number,
  locationId: number,
  quantityBase: number,
  options: { reference?: string | null; locked?: boolean } = {},
): StockAllocation[] {
  return planFifoBatch(db, articleId, locationId, [
    {
      quantity_base: quantityBase,
      reference: options.reference,
      locked: options.locked,
    },
  ])[0];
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

function nowTimestamp(): string {
  return new Date().toISOString().slice(0, 19).replace("T", " ");
}

/** Normalise une date ISO (ou datetime-local) en UTC « YYYY-MM-DD HH:MM:SS ». */
function normalizeOccurredAt(value: string | null | undefined): string | null {
  const text = value?.trim() ?? "";
  if (!text) return null;
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) {
    throw new Error("Date de mouvement invalide.");
  }
  return date.toISOString().slice(0, 19).replace("T", " ");
}

function getMovement(db: DatabaseSync, id: number): StockMovement {
  const row = db
    .prepare("SELECT * FROM stock_movements WHERE id = ?")
    .get(id) as unknown as StockMovement | undefined;
  if (!row) throw new Error("Mouvement de stock introuvable.");
  return row;
}

function withSavepoint<T>(db: DatabaseSync, fn: () => T): T {
  db.exec("SAVEPOINT stock_change");
  try {
    const result = fn();
    db.exec("RELEASE stock_change");
    return result;
  } catch (error) {
    db.exec("ROLLBACK TO stock_change");
    db.exec("RELEASE stock_change");
    throw error;
  }
}

function clearStockState(db: DatabaseSync): void {
  db.exec("DELETE FROM stock_movement_allocations");
  db.exec("DELETE FROM stock_layers");
}

function setMovementCost(
  db: DatabaseSync,
  id: number,
  unitCost: number,
  totalCost: number,
): void {
  db.prepare(
    "UPDATE stock_movements SET unit_cost_base = ?, total_cost = ? WHERE id = ?",
  ).run(roundQuantity(unitCost), roundQuantity(totalCost), id);
}

function groupIds(db: DatabaseSync, movement: StockMovement): number[] {
  const groupId = movement.group_id;
  const grouped =
    groupId !== null &&
    (movement.kind === "transfer_in" ||
      movement.kind === "transfer_out" ||
      movement.kind === "service");
  if (!grouped || groupId === null) return [movement.id];

  const rows = db
    .prepare("SELECT id FROM stock_movements WHERE group_id = ? ORDER BY id")
    .all(groupId) as unknown as { id: number }[];
  return rows.map((row) => row.id);
}

/** Entrée en stock : crée une couche FIFO au coût réel, rattachée à un lot. */
export function receiveStock(db: DatabaseSync, input: StockEntryInput): StockMovement {
  return withSavepoint(db, () => {
    const article = assertStockable(getArticle(db, input.article_id));
    getLocation(db, input.location_id);
    assertCost(input.total_cost ?? 0);

    const baseQuantity = toBaseQuantity(
      db,
      article.id,
      input.packaging_id ?? null,
      input.quantity,
    );
    const reference = cleanText(input.reference);

    const movement = insertMovement(db, {
      kind: "in",
      article_id: article.id,
      location_id: input.location_id,
      quantity_base: baseQuantity,
      unit_cost_base: 0,
      total_cost: input.total_cost ?? 0,
      packaging_id: input.packaging_id ?? null,
      input_quantity: input.quantity,
      reference,
      reference_locked: 0,
      note: input.note,
      occurred_at: normalizeOccurredAt(input.occurred_at) ?? nowTimestamp(),
    });

    rebuildStockState(db);
    return getMovement(db, movement.id);
  });
}

/** Sortie manuelle : consomme un lot précis ou le FIFO, refuse le stock négatif. */
export function issueStock(db: DatabaseSync, input: StockIssueInput): StockMovement {
  return withSavepoint(db, () => {
    const article = assertStockable(getArticle(db, input.article_id));
    getLocation(db, input.location_id);

    const baseQuantity = toBaseQuantity(
      db,
      article.id,
      input.packaging_id ?? null,
      input.quantity,
    );
    const selectedReference = cleanText(input.reference);
    const locked = input.lot_locked === true || selectedReference !== null;

    const movement = insertMovement(db, {
      kind: "out",
      article_id: article.id,
      location_id: input.location_id,
      quantity_base: baseQuantity,
      unit_cost_base: 0,
      total_cost: 0,
      packaging_id: input.packaging_id ?? null,
      input_quantity: input.quantity,
      reference: locked ? selectedReference : null,
      reference_locked: locked ? 1 : 0,
      note: input.note,
      occurred_at: normalizeOccurredAt(input.occurred_at) ?? nowTimestamp(),
    });

    rebuildStockState(db);
    return getMovement(db, movement.id);
  });
}

/** Transfert entre emplacements : conserve les lots et les coûts des couches. */
export function transferStock(
  db: DatabaseSync,
  input: StockTransferInput,
): StockMovement[] {
  return withSavepoint(db, () => {
    if (input.from_location_id === input.to_location_id) {
      throw new Error("Les emplacements de départ et d'arrivée doivent être différents.");
    }

    const article = assertStockable(getArticle(db, input.article_id));
    getLocation(db, input.from_location_id);
    getLocation(db, input.to_location_id);
    const occurredAt = normalizeOccurredAt(input.occurred_at) ?? nowTimestamp();

    interface TransferSplit {
      reference: string | null;
      baseQuantity: number;
      packagingId: number | null;
      inputQuantity: number;
      locked: boolean;
    }

    // Plusieurs lots : chaque lot part dans son propre couple de mouvements,
    // pour que la modification/suppression d'une ligne reste locale au lot.
    const splits: TransferSplit[] =
      input.lots && input.lots.length > 0
        ? input.lots.map((lot) => {
            assertPositive(lot.quantity, "La quantité transférée");
            return {
              reference: cleanText(lot.reference),
              baseQuantity: roundQuantity(lot.quantity),
              packagingId: null,
              inputQuantity: roundQuantity(lot.quantity),
              locked: true,
            };
          })
        : [
            (() => {
              const reference = cleanText(input.reference);
              return {
                reference,
                baseQuantity: toBaseQuantity(
                  db,
                  article.id,
                  input.packaging_id ?? null,
                  input.quantity,
                ),
                packagingId: input.packaging_id ?? null,
                inputQuantity: input.quantity,
                locked: reference !== null,
              };
            })(),
          ];

    const ids: number[] = [];

    for (const split of splits) {
      const groupId = randomUUID();
      const common = {
        article_id: article.id,
        quantity_base: split.baseQuantity,
        unit_cost_base: 0,
        total_cost: 0,
        packaging_id: split.packagingId,
        input_quantity: split.inputQuantity,
        reference: split.reference,
        reference_locked: split.locked ? (1 as const) : (0 as const),
        note: input.note,
        group_id: groupId,
        occurred_at: occurredAt,
      };

      const outMovement = insertMovement(db, {
        ...common,
        kind: "transfer_out",
        location_id: input.from_location_id,
        related_location_id: input.to_location_id,
      });

      const inMovement = insertMovement(db, {
        ...common,
        kind: "transfer_in",
        location_id: input.to_location_id,
        related_location_id: input.from_location_id,
      });

      ids.push(outMovement.id, inMovement.id);
    }

    rebuildStockState(db);
    return ids.map((id) => getMovement(db, id));
  });
}

/** Exécute un service : sort les composants FIFO, en une seule opération. */
export function runService(db: DatabaseSync, input: ServiceRunInput): StockMovement[] {
  return withSavepoint(db, () => {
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

    const selections = new Map(
      (input.lots ?? []).map((lot) => [
        lot.consumed_article_id,
        {
          reference: cleanText(lot.reference),
          locked: lot.locked === true || cleanText(lot.reference) !== null,
        },
      ]),
    );

    const groupId = randomUUID();
    const occurredAt = normalizeOccurredAt(input.occurred_at) ?? nowTimestamp();
    const ids: number[] = [];

    // Toutes les lignes sont enregistrées puis rejouées ensemble : si un
    // composant manque, le point de sauvegarde annule l'ensemble.
    for (const line of lines) {
      const consumed = getArticle(db, line.consumed_article_id);
      if (!consumed.stockable) {
        throw new Error(
          `L'article « ${consumed.name} » n'est plus suivi en stock : corrigez sa fiche avant d'exécuter le service.`,
        );
      }
      const quantity = roundQuantity(line.base_quantity * input.quantity);
      assertPositive(quantity, "La quantité consommée");

      const selection = selections.get(consumed.id);
      const locked = selection?.locked === true;

      const movement = insertMovement(db, {
        kind: "service",
        article_id: consumed.id,
        location_id: input.location_id,
        quantity_base: quantity,
        unit_cost_base: 0,
        total_cost: 0,
        reference: locked ? selection?.reference ?? null : null,
        reference_locked: locked ? 1 : 0,
        note: input.note,
        group_id: groupId,
        service_article_id: service.id,
        service_quantity: input.quantity,
        occurred_at: occurredAt,
      });
      ids.push(movement.id);
    }

    rebuildStockState(db);
    return ids.map((id) => getMovement(db, id));
  });
}

/**
 * Recalcule toutes les couches FIFO et allocations à partir du journal.
 * Les mouvements sont rejoués dans l'ordre de leur date puis de leur id.
 * L'appelant doit fournir une transaction ou un point de sauvegarde.
 */
export function rebuildStockState(db: DatabaseSync): void {
  clearStockState(db);

  const movements = db
    .prepare("SELECT * FROM stock_movements ORDER BY occurred_at, id")
    .all() as unknown as StockMovement[];
  const transfers = new Map<string, StockAllocation[]>();

  for (const movement of movements) {
    switch (movement.kind) {
      case "in":
      case "adjustment": {
        const unitCost =
          movement.quantity_base > 0
            ? roundQuantity(movement.total_cost / movement.quantity_base)
            : 0;
        setMovementCost(db, movement.id, unitCost, movement.total_cost);
        insertLayer(
          db,
          movement,
          movement.quantity_base,
          unitCost,
          movement.reference,
        );
        break;
      }
      case "out":
      case "service": {
        const allocations = planFifo(
          db,
          movement.article_id,
          movement.location_id,
          movement.quantity_base,
          {
            reference: movement.reference,
            locked: movement.reference_locked === 1,
          },
        );
        const cost = summarize(allocations);
        setMovementCost(db, movement.id, cost.unit, cost.total);
        applyAllocations(db, movement.id, allocations);
        break;
      }
      case "transfer_out": {
        const allocations = planFifo(
          db,
          movement.article_id,
          movement.location_id,
          movement.quantity_base,
          {
            reference: movement.reference,
            locked: movement.reference_locked === 1,
          },
        );
        const cost = summarize(allocations);
        setMovementCost(db, movement.id, cost.unit, cost.total);
        applyAllocations(db, movement.id, allocations);
        if (movement.group_id) transfers.set(movement.group_id, allocations);
        break;
      }
      case "transfer_in": {
        const allocations = movement.group_id
          ? transfers.get(movement.group_id)
          : undefined;
        if (!allocations) {
          throw new Error("Transfert entrant sans sortie correspondante.");
        }
        const cost = summarize(allocations);
        setMovementCost(db, movement.id, cost.unit, cost.total);
        for (const allocation of allocations) {
          insertLayer(
            db,
            movement,
            allocation.quantity_base,
            allocation.unit_cost_base,
            allocation.reference,
          );
        }
        if (movement.group_id) transfers.delete(movement.group_id);
        break;
      }
      default: {
        const kind: string = (movement as { kind: string }).kind;
        throw new Error(`Type de mouvement inconnu : ${kind}`);
      }
    }
  }
}

function rebuildOrRefuse(db: DatabaseSync): void {
  try {
    rebuildStockState(db);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Modification refusée : ${message}`);
  }
}

/** Modifie un mouvement puis rejoue le journal pour recalculer le FIFO. */
export function updateStockMovement(
  db: DatabaseSync,
  id: number,
  data: StockMovementUpdate,
): StockMovement {
  return withSavepoint(db, () => {
    const movement = getMovement(db, id);
    const isService = movement.kind === "service";
    const isTransfer =
      movement.kind === "transfer_out" || movement.kind === "transfer_in";

    if (
      isService &&
      (data.quantity !== undefined ||
        data.packaging_id !== undefined ||
        data.reference !== undefined)
    ) {
      throw new Error(
        "La quantité et le lot d'un service découlent de sa recette ; seules la date et la note sont modifiables.",
      );
    }
    if (data.total_cost !== undefined && movement.kind !== "in") {
      throw new Error("Seul un mouvement d'entrée a un coût modifiable.");
    }

    const packagingId =
      data.packaging_id !== undefined ? data.packaging_id : movement.packaging_id;
    if (data.quantity !== undefined) {
      assertPositive(data.quantity, "La quantité");
    }
    const baseQuantity =
      data.quantity !== undefined
        ? toBaseQuantity(db, movement.article_id, packagingId ?? null, data.quantity)
        : null;
    if (data.total_cost !== undefined) assertCost(data.total_cost);

    let occurredAt: string | null = null;
    if (data.occurred_at !== undefined) {
      occurredAt = normalizeOccurredAt(data.occurred_at);
      if (!occurredAt) throw new Error("La date du mouvement est requise.");
    }

    const reference =
      data.reference !== undefined ? cleanText(data.reference) : movement.reference;
    const note = data.note !== undefined ? cleanText(data.note) : movement.note;

    let referenceLocked: 0 | 1;
    if (movement.kind === "in") {
      referenceLocked = 0;
    } else if (data.reference !== undefined) {
      referenceLocked =
        data.lot_locked !== undefined
          ? data.lot_locked
            ? 1
            : 0
          : reference !== null
            ? 1
            : 0;
    } else if (data.lot_locked !== undefined) {
      referenceLocked = data.lot_locked ? 1 : 0;
    } else {
      referenceLocked = movement.reference_locked === 1 ? 1 : 0;
    }

    const targets = isTransfer || (isService && movement.group_id !== null)
      ? groupIds(db, movement)
      : [movement.id];
    clearStockState(db);

    for (const targetId of targets) {
      const assignments: string[] = [];
      const values: unknown[] = [];

      if (data.quantity !== undefined && baseQuantity !== null) {
        assignments.push("quantity_base = ?", "packaging_id = ?", "input_quantity = ?");
        values.push(
          roundQuantity(baseQuantity),
          packagingId ?? null,
          roundQuantity(data.quantity),
        );
      }
      if (data.total_cost !== undefined) {
        assignments.push("total_cost = ?");
        values.push(roundQuantity(data.total_cost));
      }
      if (occurredAt !== null) {
        assignments.push("occurred_at = ?");
        values.push(occurredAt);
      }
      // Un service peut cibler un lot différent par composant : on ne touche
      // aux références que si elles sont explicitement modifiées.
      if (data.reference !== undefined || data.lot_locked !== undefined) {
        assignments.push("reference = ?", "reference_locked = ?");
        values.push(reference, referenceLocked);
      }
      assignments.push("note = ?");
      values.push(note);
      values.push(targetId);

      db.prepare(
        `UPDATE stock_movements SET ${assignments.join(", ")} WHERE id = ?`,
      ).run(...(values as never[]));
    }

    rebuildOrRefuse(db);
    return getMovement(db, movement.id);
  });
}

/** Supprime un mouvement (ou tout un groupe transfert/service) puis rejoue le FIFO. */
export function removeStockMovement(db: DatabaseSync, id: number): void {
  withSavepoint(db, () => {
    const movement = getMovement(db, id);
    const targets =
      movement.kind === "transfer_in" ||
      movement.kind === "transfer_out" ||
      movement.kind === "service"
        ? groupIds(db, movement)
        : [movement.id];

    clearStockState(db);
    const remove = db.prepare("DELETE FROM stock_movements WHERE id = ?");
    for (const targetId of targets) remove.run(targetId);
    rebuildOrRefuse(db);
  });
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
       ORDER BY sm.occurred_at DESC, sm.id DESC
       LIMIT ?`,
    )
    .all(safeLimit) as unknown as StockMovementView[];
}

/**
 * Lots disponibles à un emplacement, agrégés par article et par référence.
 * L'ordre suit la plus ancienne couche de chaque lot (ordre FIFO).
 */
export function stockLots(db: DatabaseSync, locationId: number): StockLot[] {
  return db
    .prepare(
      `SELECT
         sl.article_id,
         sl.location_id,
         sl.reference,
         ROUND(SUM(sl.remaining_base), 6) AS quantity_base
       FROM stock_layers sl
       WHERE sl.location_id = ? AND sl.remaining_base > 0
       GROUP BY sl.article_id, sl.reference
       ORDER BY sl.article_id, (
         SELECT MIN(all_layers.created_at)
         FROM stock_layers all_layers
         WHERE all_layers.article_id = sl.article_id
           AND all_layers.location_id = sl.location_id
           AND all_layers.reference IS sl.reference
       ), sl.reference COLLATE NOCASE`,
    )
    .all(locationId) as unknown as StockLot[];
}

/**
 * Détail de tous les lots encore en stock, tous emplacements confondus.
 * Un lot reçu à plusieurs prix distincts apparaît sur une ligne par prix :
 * seules les couches de même coût unitaire sont regroupées.
 */
export function stockLotDetails(db: DatabaseSync): StockLotDetail[] {
  return db
    .prepare(
      `SELECT
         sl.article_id,
         sl.location_id,
         sl.reference,
         sl.unit_cost_base,
         ROUND(SUM(sl.remaining_base), 6) AS quantity_base,
         ROUND(SUM(sl.remaining_base * sl.unit_cost_base), 2) AS value,
         (
           SELECT MIN(all_layers.created_at)
           FROM stock_layers all_layers
           WHERE all_layers.article_id = sl.article_id
             AND all_layers.location_id = sl.location_id
             AND all_layers.reference IS sl.reference
         ) AS opened_at,
         a.name AS article_name,
         u.name AS unit_name,
         l.name AS location_name
       FROM stock_layers sl
       JOIN articles a ON a.id = sl.article_id
       JOIN stock_locations l ON l.id = sl.location_id
       LEFT JOIN units u ON u.id = a.unit_id
       WHERE sl.remaining_base > 0 AND a.stockable = 1
       GROUP BY sl.article_id, sl.location_id, sl.reference, sl.unit_cost_base
       ORDER BY a.name COLLATE NOCASE, l.name COLLATE NOCASE,
         opened_at, sl.reference COLLATE NOCASE, sl.unit_cost_base`,
    )
    .all() as unknown as StockLotDetail[];
}

/** Références déjà utilisées pour un article (suggestions à l'entrée). */
export function stockReferences(db: DatabaseSync, articleId: number): string[] {
  const rows = db
    .prepare(
      `SELECT DISTINCT reference
       FROM stock_movements
       WHERE article_id = ? AND reference IS NOT NULL AND TRIM(reference) <> ''
       ORDER BY reference COLLATE NOCASE`,
    )
    .all(articleId) as unknown as { reference: string }[];
  return rows.map((row) => row.reference);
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
