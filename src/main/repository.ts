import { getDb } from "./db";
import { recalculateAllPackaging, recalculateArticlePackaging } from "./packaging";
import { wouldCreateCycle, type ConsumptionEdge } from "./consumption";
import {
  issueStock,
  receiveStock,
  removeStockMovement,
  runService,
  stockLevels,
  stockLotDetails,
  stockLots,
  stockMovements,
  stockReferences,
  transferStock,
  updateStockMovement,
} from "./stock";
import {
  cancelInventorySession,
  createInventorySession,
  getInventorySession,
  listInventorySessions,
  removeInventorySession,
  startInventorySession,
  updateInventoryLines,
  validateInventorySession,
} from "./inventory";
import {
  addTradePayment,
  cancelTradeDocument,
  convertTradeDocument,
  createReturnDraft,
  createTradeDocument,
  getTradeDocument,
  listTradeDocuments,
  listTradePayments,
  quickSale,
  removeTradeDocument,
  removeTradePayment,
  updateTradeDocument,
  validateTradeDocument,
} from "./trade";
import { listLotSalePrices, setLotSalePrice } from "./lot-prices";
import { listAudit, writeAudit } from "./audit";
import {
  addCashMovement,
  closeCashDay,
  getCashDay,
  getCurrentCashDay,
  listCashDays,
  openCashDay,
} from "./cash";
import { getCompanySettings, updateCompanySettings } from "./company";
import { createExpense, getExpense, listExpenses, removeExpense, updateExpense } from "./expenses";
import { currentActor } from "./auth";
import type {
  Article,
  ArticleConsumption,
  ArticlePackaging,
  AuditLogEntry,
  CashDayDetail,
  CashDayView,
  CashMovement,
  Category,
  CloseCashDayInput,
  CompanySettings,
  CompanySettingsInput,
  CreateCashMovementInput,
  CreateExpenseInput,
  CreateInventorySessionInput,
  CreateTradeDocumentInput,
  CreateTradePaymentInput,
  ExpenseCategory,
  ExpenseView,
  InventoryLineInput,
  InventoryLineView,
  InventorySession,
  InventorySessionView,
  LotSalePrice,
  LotSalePriceView,
  NewArticle,
  NewArticleConsumption,
  NewArticlePackaging,
  NewCategory,
  NewExpenseCategory,
  NewPackaging,
  NewPartner,
  NewStockLocation,
  NewUnit,
  OpenCashDayInput,
  Packaging,
  Partner,
  QuickSaleInput,
  QuickSaleResult,
  ServiceRunInput,
  SetLotSalePriceInput,
  StockEntryInput,
  StockIssueInput,
  StockLocation,
  StockMovement,
  StockLevel,
  StockLot,
  StockLotDetail,
  StockMovementUpdate,
  StockMovementView,
  StockTransferInput,
  TradeDocument,
  TradeDocumentView,
  TradeKind,
  TradeLineView,
  TradePayment,
  UpdateTradeDocumentInput,
  UpdateExpenseInput,
  Unit,
} from "../shared/types";

type Params = unknown[];

/**
 * Colonnes écrites autorisées par table. Toute autre clé est ignorée : un
 * payload malformé ne peut donc pas modifier `id` ni un champ calculé comme
 * `base_unit_factor` lors d'une mise à jour.
 */
const COLUMNS: Record<string, { insert: readonly string[]; update: readonly string[] }> = {
  article_categories: {
    insert: ["name", "parent_id", "description"],
    update: ["name", "parent_id", "description"],
  },
  units: { insert: ["code", "name"], update: ["code", "name"] },
  packaging: { insert: ["code", "name"], update: ["code", "name"] },
  articles: {
    insert: [
      "stockable",
      "unit_price",
      "min_stock",
      "name",
      "description",
      "category_id",
      "unit_id",
    ],
    update: [
      "stockable",
      "unit_price",
      "min_stock",
      "name",
      "description",
      "category_id",
      "unit_id",
    ],
  },
  article_packaging: {
    insert: [
      "article_id",
      "packaging_id",
      "name",
      "parent_id",
      "quantity_per_parent",
      "base_unit_factor",
      "unit_price",
    ],
    update: [
      "article_id",
      "packaging_id",
      "name",
      "parent_id",
      "quantity_per_parent",
      "unit_price",
    ],
  },
  article_consumptions: {
    insert: ["article_id", "consumed_article_id", "consumed_packaging_id", "quantity"],
    update: ["article_id", "consumed_article_id", "consumed_packaging_id", "quantity"],
  },
  stock_locations: {
    insert: ["name", "description"],
    update: ["name", "description"],
  },
  partners: {
    insert: ["kind", "name", "phone", "email", "address", "note"],
    update: ["kind", "name", "phone", "email", "address", "note"],
  },
  expense_categories: {
    insert: ["name", "description"],
    update: ["name", "description"],
  },
  expenses: {
    insert: ["date", "category_id", "amount", "method", "payee", "reference", "note"],
    update: ["date", "category_id", "amount", "method", "payee", "reference", "note"],
  },
};

function allowedColumns(table: string, mode: "insert" | "update"): readonly string[] {
  const entry = COLUMNS[table];
  if (!entry) throw new Error(`Table inconnue : ${table}`);
  return entry[mode];
}

function all<T>(sql: string, ...params: Params): T[] {
  return getDb()
    .prepare(sql)
    .all(...(params as never[])) as T[];
}

function one<T>(sql: string, ...params: Params): T | undefined {
  return getDb()
    .prepare(sql)
    .get(...(params as never[])) as T | undefined;
}

function run(sql: string, ...params: Params): void {
  getDb()
    .prepare(sql)
    .run(...(params as never[]));
}

function getById<T>(table: string, id: number): T {
  const row = one<T>(`SELECT * FROM ${table} WHERE id = ?`, id);
  if (!row) throw new Error(`Enregistrement introuvable (${table} #${id})`);
  return row;
}

function insert<T>(table: string, data: Record<string, unknown>): T {
  const allowed = allowedColumns(table, "insert");
  const entries = Object.entries(data).filter(([key]) => allowed.includes(key));
  if (!entries.length) throw new Error(`Aucune colonne valide pour ${table}`);
  const columns = entries.map(([key]) => key).join(", ");
  const placeholders = entries.map(() => "?").join(", ");
  const info = getDb()
    .prepare(`INSERT INTO ${table} (${columns}) VALUES (${placeholders})`)
    .run(...(entries.map(([, value]) => value) as never[]));
  return getById<T>(table, Number(info.lastInsertRowid));
}

function change(table: string, id: number, data: Record<string, unknown>): void {
  const allowed = allowedColumns(table, "update");
  const entries = Object.entries(data).filter(
    ([key, value]) => value !== undefined && allowed.includes(key),
  );
  if (!entries.length) return;
  const assignments = entries.map(([key]) => `${key} = ?`).join(", ");
  run(`UPDATE ${table} SET ${assignments} WHERE id = ?`, ...entries.map(([, value]) => value), id);
}

function erase(table: string, id: number): void {
  run(`DELETE FROM ${table} WHERE id = ?`, id);
}

function transaction<T>(fn: () => T): T {
  const db = getDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

const ENTITY_LABEL: Record<string, string> = {
  article_categories: "catégorie",
  units: "unité",
  packaging: "type de conditionnement",
  articles: "article",
  article_packaging: "conditionnement",
  article_consumptions: "consommation",
  stock_locations: "emplacement",
  partners: "tiers",
  expense_categories: "catégorie de dépense",
  expenses: "dépense",
  stock_movement: "mouvement de stock",
  lot_sale_price: "prix de lot",
  inventory_session: "session d'inventaire",
  trade_document: "document commercial",
  trade_payment: "paiement",
  company_settings: "configuration entreprise",
};

function recordAudit(
  action: string,
  entity: string,
  entityId: number | string | null,
  summary: string,
  details?: unknown,
  before?: unknown,
  after?: unknown,
): void {
  writeAudit(getDb(), {
    actor: currentActor(),
    action,
    entity,
    entity_id: entityId,
    summary,
    details,
    before,
    after,
  });
}

function label(entity: string): string {
  return ENTITY_LABEL[entity] ?? entity;
}

function assertValidConsumption(
  articleId: number,
  consumedArticleId: number,
  quantity: number,
  consumedPackagingId: number | null,
  ignoreId?: number,
): void {
  if (articleId === consumedArticleId) {
    throw new Error("Un article ne peut pas se consommer lui-même.");
  }
  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw new Error("La quantité consommée doit être supérieure à 0.");
  }

  getById<Article>("articles", articleId);
  const consumed = getById<Article>("articles", consumedArticleId);
  if (!consumed.stockable) {
    throw new Error("L'article consommé doit être suivi en stock.");
  }

  if (consumedPackagingId !== null) {
    const level = getById<ArticlePackaging>("article_packaging", consumedPackagingId);
    if (level.article_id !== consumedArticleId) {
      throw new Error("Le conditionnement choisi n'appartient pas à l'article consommé.");
    }
    if (!Number.isFinite(level.base_unit_factor) || level.base_unit_factor <= 0) {
      throw new Error("Facteur de conditionnement invalide.");
    }
  }

  const edges = all<ConsumptionEdge>(
    "SELECT article_id, consumed_article_id FROM article_consumptions WHERE id <> ?",
    ignoreId ?? -1,
  );
  if (wouldCreateCycle(edges, articleId, consumedArticleId)) {
    throw new Error(
      "Cycle détecté : ce service consommerait un article qui le consomme déjà, directement ou non.",
    );
  }
}

function assertPackagingQuantity(quantity: number): void {
  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw new Error("La quantité par parent doit être supérieure à 0.");
  }
}

function assertValidParent(articleId: number, parentId: number | null, currentId?: number): void {
  if (parentId === null) return;

  const parent = getById<ArticlePackaging>("article_packaging", parentId);
  if (parent.article_id !== articleId) {
    throw new Error("Le niveau parent doit appartenir au même article.");
  }

  let cursor: number | null = parentId;
  const seen = new Set<number>();
  while (cursor !== null) {
    if (currentId !== undefined && cursor === currentId) {
      throw new Error("Cycle détecté : un niveau ne peut pas être parent de lui-même.");
    }
    if (seen.has(cursor)) {
      throw new Error("Cycle détecté dans le conditionnement.");
    }
    seen.add(cursor);
    cursor = getById<ArticlePackaging>("article_packaging", cursor).parent_id;
  }
}

function createSimpleResource<T extends { id: number }, C extends Record<string, unknown>>(
  table: string,
  orderBy = "name",
) {
  return {
    list: () => all<T>(`SELECT * FROM ${table} ORDER BY ${orderBy}`),
    create: (data: C) => {
      const row = insert<T>(table, { ...data });
      recordAudit("create", table, row.id, `Création ${label(table)} #${row.id}`, data, null, row);
      return row;
    },
    update: (id: number, data: Partial<C>) => {
      const before = getById<T>(table, id);
      change(table, id, data as Record<string, unknown>);
      recordAudit(
        "update",
        table,
        id,
        `Modification ${label(table)} #${id}`,
        data,
        before,
        getById<T>(table, id),
      );
    },
    remove: (id: number) => {
      const before = getById<T>(table, id);
      erase(table, id);
      recordAudit(
        "remove",
        table,
        id,
        `Suppression ${label(table)} #${id}`,
        undefined,
        before,
        null,
      );
    },
  };
}

export const repository = {
  categories: createSimpleResource<Category, NewCategory>("article_categories"),
  units: createSimpleResource<Unit, NewUnit>("units"),
  packaging: createSimpleResource<Packaging, NewPackaging>("packaging"),

  articles: {
    list: () => all<Article>("SELECT * FROM articles ORDER BY name"),
    create: (data: NewArticle) => {
      const row = insert<Article>("articles", { ...data });
      recordAudit("create", "articles", row.id, `Création article #${row.id}`, data, null, row);
      return row;
    },
    update: (id: number, data: Partial<NewArticle>) =>
      transaction(() => {
        const before = getById<Article>("articles", id);

        if (data.stockable !== undefined && !data.stockable && before.stockable) {
          const stock = one<{ n: number }>(
            "SELECT COUNT(*) AS n FROM stock_layers WHERE article_id = ? AND remaining_base > 0",
            id,
          );
          if (stock && Number(stock.n) > 0) {
            throw new Error("Impossible : cet article a encore du stock. Sortez-le d'abord.");
          }
          const consumed = one<{ n: number }>(
            "SELECT COUNT(*) AS n FROM article_consumptions WHERE consumed_article_id = ?",
            id,
          );
          if (consumed && Number(consumed.n) > 0) {
            throw new Error(
              "Impossible : cet article est consommé par un service. Retirez la consommation d'abord.",
            );
          }
        }

        if (data.unit_id !== undefined && data.unit_id !== before.unit_id) {
          const movements = one<{ n: number }>(
            "SELECT COUNT(*) AS n FROM stock_movements WHERE article_id = ?",
            id,
          );
          if (movements && Number(movements.n) > 0) {
            throw new Error(
              "Impossible : l'unité d'un article ayant un historique de stock ne peut pas être changée.",
            );
          }
        }

        change("articles", id, data as Record<string, unknown>);
        recordAudit(
          "update",
          "articles",
          id,
          `Modification article #${id}`,
          data,
          before,
          getById<Article>("articles", id),
        );
      }),
    remove: (id: number) =>
      transaction(() => {
        const before = getById<Article>("articles", id);
        const movements = one<{ n: number }>(
          "SELECT COUNT(*) AS n FROM stock_movements WHERE article_id = ? OR service_article_id = ?",
          id,
          id,
        );
        if (movements && Number(movements.n) > 0) {
          throw new Error("Impossible : cet article a un historique de stock.");
        }
        // Supprime d'abord les consommations qui retiennent les
        // conditionnements de l'article (contrainte RESTRICT).
        run(
          "DELETE FROM article_consumptions WHERE article_id = ? OR consumed_article_id = ?",
          id,
          id,
        );
        erase("articles", id);
        recordAudit(
          "remove",
          "articles",
          id,
          `Suppression article #${id}`,
          undefined,
          before,
          null,
        );
      }),
  },

  articleConsumptions: {
    list: () =>
      all<ArticleConsumption>(
        `SELECT ac.*
         FROM article_consumptions ac
         JOIN articles a ON a.id = ac.article_id
         ORDER BY a.name, ac.id`,
      ),
    create: (data: NewArticleConsumption) => {
      const quantity = data.quantity ?? 1;
      const consumedPackagingId = data.consumed_packaging_id ?? null;
      assertValidConsumption(
        data.article_id,
        data.consumed_article_id,
        quantity,
        consumedPackagingId,
      );
      const row = insert<ArticleConsumption>("article_consumptions", {
        ...data,
        quantity,
        consumed_packaging_id: consumedPackagingId,
      });
      recordAudit(
        "create",
        "article_consumptions",
        row.id,
        `Création consommation #${row.id}`,
        data,
        null,
        row,
      );
      return row;
    },
    update: (id: number, data: Partial<NewArticleConsumption>) => {
      const before = getById<ArticleConsumption>("article_consumptions", id);
      const nextArticleId = data.article_id !== undefined ? data.article_id : before.article_id;
      const nextConsumedArticleId =
        data.consumed_article_id !== undefined
          ? data.consumed_article_id
          : before.consumed_article_id;
      const nextQuantity = data.quantity !== undefined ? data.quantity : before.quantity;

      // Si l'article consommé change sans préciser de conditionnement, on
      // revient à l'unité de base : l'ancien niveau ne lui appartenait plus.
      let nextPackagingId: number | null;
      if (data.consumed_packaging_id !== undefined) {
        nextPackagingId = data.consumed_packaging_id;
      } else if (nextConsumedArticleId !== before.consumed_article_id) {
        nextPackagingId = null;
      } else {
        nextPackagingId = before.consumed_packaging_id;
      }

      assertValidConsumption(
        nextArticleId,
        nextConsumedArticleId,
        nextQuantity,
        nextPackagingId,
        id,
      );

      change("article_consumptions", id, {
        article_id: nextArticleId,
        consumed_article_id: nextConsumedArticleId,
        consumed_packaging_id: nextPackagingId,
        quantity: nextQuantity,
      });
      recordAudit(
        "update",
        "article_consumptions",
        id,
        `Modification consommation #${id}`,
        data,
        before,
        getById<ArticleConsumption>("article_consumptions", id),
      );
    },
    remove: (id: number) => {
      const before = getById<ArticleConsumption>("article_consumptions", id);
      erase("article_consumptions", id);
      recordAudit(
        "remove",
        "article_consumptions",
        id,
        `Suppression consommation #${id}`,
        undefined,
        before,
        null,
      );
    },
  },

  articlePackaging: {
    list: () =>
      all<ArticlePackaging>("SELECT * FROM article_packaging ORDER BY article_id, id DESC"),
    create: (data: NewArticlePackaging) =>
      transaction(() => {
        assertValidParent(data.article_id, data.parent_id ?? null);
        assertPackagingQuantity(data.quantity_per_parent ?? 1);
        const row = insert<ArticlePackaging>("article_packaging", {
          ...data,
          base_unit_factor: data.quantity_per_parent ?? 1,
        });
        recalculateArticlePackaging(getDb(), row.article_id);
        recordAudit(
          "create",
          "article_packaging",
          row.id,
          `Création conditionnement #${row.id}`,
          data,
          null,
          getById<ArticlePackaging>("article_packaging", row.id),
        );
        return getById<ArticlePackaging>("article_packaging", row.id);
      }),
    update: (id: number, data: Partial<NewArticlePackaging>) =>
      transaction(() => {
        const db = getDb();
        const before = getById<ArticlePackaging>("article_packaging", id);
        const nextArticleId = data.article_id !== undefined ? data.article_id : before.article_id;
        const nextParentId = data.parent_id !== undefined ? data.parent_id : before.parent_id;
        if (nextArticleId !== before.article_id) {
          const children = db
            .prepare("SELECT COUNT(*) AS n FROM article_packaging WHERE parent_id = ?")
            .get(id) as { n: number };
          if (children.n > 0) {
            throw new Error("Déplacez d'abord les niveaux enfants avant de changer d'article.");
          }
          const used = db
            .prepare(
              "SELECT COUNT(*) AS n FROM article_consumptions WHERE consumed_packaging_id = ?",
            )
            .get(id) as { n: number };
          if (used.n > 0) {
            throw new Error(
              "Ce conditionnement est utilisé par une consommation. Changez d'abord la consommation.",
            );
          }
        }
        assertValidParent(nextArticleId, nextParentId, id);
        if (data.quantity_per_parent !== undefined) {
          assertPackagingQuantity(data.quantity_per_parent);
        }
        change("article_packaging", id, data as Record<string, unknown>);
        if (nextArticleId !== before.article_id) {
          recalculateArticlePackaging(getDb(), before.article_id);
        }
        recalculateArticlePackaging(getDb(), nextArticleId);
        recordAudit(
          "update",
          "article_packaging",
          id,
          `Modification conditionnement #${id}`,
          data,
          before,
          getById<ArticlePackaging>("article_packaging", id),
        );
      }),
    remove: (id: number) =>
      transaction(() => {
        const before = getById<ArticlePackaging>("article_packaging", id);
        const used = one<{ n: number }>(
          "SELECT COUNT(*) AS n FROM article_consumptions WHERE consumed_packaging_id = ?",
          id,
        );
        if (used && Number(used.n) > 0) {
          throw new Error(
            "Ce conditionnement est utilisé par une consommation. Modifiez d'abord la consommation.",
          );
        }
        erase("article_packaging", id);
        recalculateAllPackaging(getDb());
        recordAudit(
          "remove",
          "article_packaging",
          id,
          `Suppression conditionnement #${id}`,
          undefined,
          before,
          null,
        );
      }),
  },

  stockLocations: {
    list: () => all<StockLocation>("SELECT * FROM stock_locations ORDER BY name"),
    create: (data: NewStockLocation) => {
      const row = insert<StockLocation>("stock_locations", { ...data });
      recordAudit(
        "create",
        "stock_locations",
        row.id,
        `Création emplacement #${row.id}`,
        data,
        null,
        row,
      );
      return row;
    },
    update: (id: number, data: Partial<NewStockLocation>) => {
      const before = getById<StockLocation>("stock_locations", id);
      change("stock_locations", id, data as Record<string, unknown>);
      recordAudit(
        "update",
        "stock_locations",
        id,
        `Modification emplacement #${id}`,
        data,
        before,
        getById<StockLocation>("stock_locations", id),
      );
    },
    remove: (id: number) =>
      transaction(() => {
        const before = getById<StockLocation>("stock_locations", id);
        const movements = one<{ n: number }>(
          "SELECT COUNT(*) AS n FROM stock_movements WHERE location_id = ? OR related_location_id = ?",
          id,
          id,
        );
        if (movements && Number(movements.n) > 0) {
          throw new Error("Impossible : cet emplacement a un historique de mouvements de stock.");
        }
        const layers = one<{ n: number }>(
          "SELECT COUNT(*) AS n FROM stock_layers WHERE location_id = ?",
          id,
        );
        if (layers && Number(layers.n) > 0) {
          throw new Error("Impossible : cet emplacement contient encore du stock.");
        }
        erase("stock_locations", id);
        recordAudit(
          "remove",
          "stock_locations",
          id,
          `Suppression emplacement #${id}`,
          undefined,
          before,
          null,
        );
      }),
  },

  partners: {
    ...createSimpleResource<Partner, NewPartner>("partners"),
    statement: (id: number) => {
      const partner = getById<Partner>("partners", id);
      const documents = all<import("../shared/types").PartnerStatementLine>(
        `SELECT id, reference, kind, is_return, status, date, total_amount, tva_rate, paid_amount,
                ROUND(total_amount * (1 + COALESCE(tva_rate, 0) / 100.0) - paid_amount, 2) AS balance,
                payment_status
         FROM trade_documents
         WHERE partner_id = ? AND status <> 'cancelled'
         ORDER BY date DESC, id DESC`,
        id,
      ).map((d) => ({ ...d, is_return: (d.is_return ? 1 : 0) as 0 | 1 }));
      const totals = documents.reduce(
        (acc, d) => {
          const ttc = Number(d.total_amount) * (1 + (Number(d.tva_rate) || 0) / 100);
          const bal = Number(d.balance);
          if (d.kind === "sale") {
            acc.sales_total += ttc;
            acc.balance += d.is_return === 1 ? -bal : bal;
          } else {
            acc.purchases_total += ttc;
            acc.balance += d.is_return === 1 ? bal : -bal;
          }
          acc.paid += Number(d.paid_amount) || 0;
          return acc;
        },
        { sales_total: 0, purchases_total: 0, paid: 0, balance: 0 },
      );
      return { partner, documents, totals };
    },
  },

  expenseCategories: {
    ...createSimpleResource<ExpenseCategory, NewExpenseCategory>("expense_categories"),
    remove: (id: number) => {
      const used = one<{ n: number }>(
        "SELECT COUNT(*) AS n FROM expenses WHERE category_id = ?",
        id,
      );
      if (used && Number(used.n) > 0) {
        throw new Error(
          "Impossible : cette catégorie contient encore des dépenses. Déplacez-les ou supprimez-les d'abord.",
        );
      }
      const before = getById<ExpenseCategory>("expense_categories", id);
      erase("expense_categories", id);
      recordAudit(
        "remove",
        "expense_categories",
        id,
        `Suppression catégorie de dépense #${id}`,
        undefined,
        before,
        null,
      );
    },
  },

  expenses: {
    list: (): ExpenseView[] => listExpenses(getDb()),
    create: (data: CreateExpenseInput): ExpenseView =>
      transaction(() => {
        const row = createExpense(getDb(), data);
        recordAudit(
          "create",
          "expenses",
          row.id,
          `Création dépense #${row.id} (${row.amount} Ar)`,
          data,
          null,
          row,
        );
        return row;
      }),
    update: (id: number, data: UpdateExpenseInput) =>
      transaction(() => {
        const before = getExpense(getDb(), id);
        updateExpense(getDb(), id, data);
        recordAudit(
          "update",
          "expenses",
          id,
          `Modification dépense #${id}`,
          data,
          before,
          getExpense(getDb(), id),
        );
      }),
    remove: (id: number) =>
      transaction(() => {
        const before = getExpense(getDb(), id);
        removeExpense(getDb(), id);
        recordAudit(
          "remove",
          "expenses",
          id,
          `Suppression dépense #${id}`,
          undefined,
          before,
          null,
        );
      }),
  },

  stock: {
    levels: (): StockLevel[] => stockLevels(getDb()),
    movements: (limit?: number): StockMovementView[] => stockMovements(getDb(), limit ?? 200),
    lots: (locationId: number): StockLot[] => stockLots(getDb(), locationId),
    lotDetails: (): StockLotDetail[] => stockLotDetails(getDb()),
    references: (articleId: number): string[] => stockReferences(getDb(), articleId),
    receive: (data: StockEntryInput): StockMovement =>
      transaction(() => {
        const movement = receiveStock(getDb(), data);
        recordAudit(
          "receive",
          "stock_movement",
          movement.id,
          `Entrée stock article #${movement.article_id}`,
          data,
          null,
          movement,
        );
        return movement;
      }),
    issue: (data: StockIssueInput): StockMovement =>
      transaction(() => {
        const movement = issueStock(getDb(), data);
        recordAudit(
          "issue",
          "stock_movement",
          movement.id,
          `Sortie stock article #${movement.article_id}`,
          data,
          null,
          movement,
        );
        return movement;
      }),
    transfer: (data: StockTransferInput): StockMovement[] =>
      transaction(() => {
        const movements = transferStock(getDb(), data);
        recordAudit(
          "transfer",
          "stock_movement",
          movements[0]?.group_id ?? null,
          `Transfert de ${movements.length} mouvement(s)`,
          data,
          null,
          movements,
        );
        return movements;
      }),
    runService: (data: ServiceRunInput): StockMovement[] =>
      transaction(() => {
        const movements = runService(getDb(), data);
        recordAudit(
          "run_service",
          "stock_movement",
          movements[0]?.group_id ?? null,
          `Exécution service (${movements.length} mouvement(s))`,
          data,
          null,
          movements,
        );
        return movements;
      }),
    updateMovement: (id: number, data: StockMovementUpdate): StockMovement =>
      transaction(() => {
        const before = getById<StockMovement>("stock_movements", id);
        const movement = updateStockMovement(getDb(), id, data);
        recordAudit(
          "update",
          "stock_movement",
          id,
          `Modification mouvement #${id}`,
          data,
          before,
          movement,
        );
        return movement;
      }),
    removeMovement: (id: number): void =>
      transaction(() => {
        const before = getById<StockMovement>("stock_movements", id);
        removeStockMovement(getDb(), id);
        recordAudit(
          "remove",
          "stock_movement",
          id,
          `Suppression mouvement #${id}`,
          undefined,
          before,
          null,
        );
      }),
  },

  lotPrices: {
    list: (): LotSalePriceView[] => listLotSalePrices(getDb()),
    set: (data: SetLotSalePriceInput): LotSalePrice | null =>
      transaction(() => {
        const price = setLotSalePrice(getDb(), data);
        recordAudit(
          price ? "set_price" : "clear_price",
          "lot_sale_price",
          price?.id ?? null,
          price
            ? `Prix de lot défini (article #${data.article_id})`
            : `Prix de lot supprimé (article #${data.article_id})`,
          data,
          null,
          price,
        );
        return price;
      }),
  },

  inventory: {
    sessions: (): InventorySessionView[] => listInventorySessions(getDb()),
    get: (id: number): { session: InventorySessionView; lines: InventoryLineView[] } =>
      getInventorySession(getDb(), id),
    create: (data: CreateInventorySessionInput): InventorySession =>
      transaction(() => {
        const session = createInventorySession(getDb(), data);
        recordAudit(
          "create",
          "inventory_session",
          session.id,
          `Création inventaire ${session.reference}`,
          data,
          null,
          session,
        );
        return session;
      }),
    start: (id: number): InventorySession =>
      transaction(() => {
        const before = getInventorySession(getDb(), id).session;
        const session = startInventorySession(getDb(), id);
        recordAudit(
          "start",
          "inventory_session",
          id,
          `Démarrage inventaire ${session.reference}`,
          undefined,
          before,
          session,
        );
        return session;
      }),
    updateLines: (sessionId: number, lines: InventoryLineInput[]): InventoryLineView[] =>
      transaction(() => {
        const result = updateInventoryLines(getDb(), sessionId, lines);
        recordAudit(
          "update_lines",
          "inventory_session",
          sessionId,
          `Enregistrement de ${lines.length} ligne(s) d'inventaire`,
          { count: lines.length },
        );
        return result;
      }),
    validate: (id: number): InventorySession =>
      transaction(() => {
        const before = getInventorySession(getDb(), id).session;
        const session = validateInventorySession(getDb(), id);
        recordAudit(
          "validate",
          "inventory_session",
          id,
          `Validation inventaire ${session.reference}`,
          undefined,
          before,
          session,
        );
        return session;
      }),
    cancel: (id: number): InventorySession =>
      transaction(() => {
        const before = getInventorySession(getDb(), id).session;
        const session = cancelInventorySession(getDb(), id);
        recordAudit(
          "cancel",
          "inventory_session",
          id,
          `Annulation inventaire ${session.reference}`,
          undefined,
          before,
          session,
        );
        return session;
      }),
    remove: (id: number): void =>
      transaction(() => {
        const before = getInventorySession(getDb(), id);
        removeInventorySession(getDb(), id);
        recordAudit(
          "remove",
          "inventory_session",
          id,
          `Suppression inventaire #${id}`,
          undefined,
          before,
          null,
        );
      }),
  },

  trade: {
    documents: (kind?: TradeKind): TradeDocumentView[] => listTradeDocuments(getDb(), kind),
    get: (id: number): { document: TradeDocumentView; lines: TradeLineView[] } =>
      getTradeDocument(getDb(), id),
    create: (data: CreateTradeDocumentInput): TradeDocument =>
      transaction(() => {
        const document = createTradeDocument(getDb(), data);
        recordAudit(
          "create",
          "trade_document",
          document.id,
          `Création ${document.kind === "purchase" ? "achat" : "vente"} ${document.reference}`,
          { kind: data.kind, partner_id: data.partner_id ?? null, lines: data.lines.length },
          null,
          document,
        );
        return document;
      }),
    quickSale: (data: QuickSaleInput): QuickSaleResult =>
      transaction(() => {
        const result = quickSale(getDb(), data);
        const document = result.document;
        recordAudit(
          "create",
          "trade_document",
          document.id,
          `Vente rapide ${document.reference}`,
          {
            lines: data.lines.length,
            payment: data.payment ? "encaissé" : "à crédit",
            change: result.change,
          },
          null,
          document,
        );
        recordAudit(
          "validate",
          "trade_document",
          document.id,
          `Validation ${document.reference}`,
          undefined,
          null,
          document,
        );
        if (data.payment) {
          const payment = listTradePayments(getDb(), document.id)[0];
          if (payment) {
            recordAudit(
              "add_payment",
              "trade_payment",
              payment.id,
              `Paiement de ${payment.amount} sur ${document.reference}`,
              { method: payment.method },
              null,
              payment,
            );
          }
        }
        return result;
      }),
    update: (id: number, data: UpdateTradeDocumentInput): TradeDocument =>
      transaction(() => {
        const before = getTradeDocument(getDb(), id).document;
        const document = updateTradeDocument(getDb(), id, data);
        recordAudit(
          "update",
          "trade_document",
          id,
          `Modification ${document.reference}`,
          { lines: data.lines?.length ?? 0 },
          before,
          document,
        );
        return document;
      }),
    validate: (id: number): TradeDocument =>
      transaction(() => {
        const before = getTradeDocument(getDb(), id).document;
        const document = validateTradeDocument(getDb(), id);
        recordAudit(
          "validate",
          "trade_document",
          id,
          `Validation ${document.reference}`,
          undefined,
          before,
          document,
        );
        return document;
      }),
    cancel: (id: number): TradeDocument =>
      transaction(() => {
        const before = getTradeDocument(getDb(), id).document;
        const document = cancelTradeDocument(getDb(), id);
        recordAudit(
          "cancel",
          "trade_document",
          id,
          `Annulation ${document.reference}`,
          undefined,
          before,
          document,
        );
        return document;
      }),
    remove: (id: number): void =>
      transaction(() => {
        const before = getTradeDocument(getDb(), id);
        removeTradeDocument(getDb(), id);
        recordAudit(
          "remove",
          "trade_document",
          id,
          `Suppression document #${id}`,
          undefined,
          before,
          null,
        );
      }),
    createReturn: (sourceId: number): TradeDocument =>
      transaction(() => {
        const document = createReturnDraft(getDb(), sourceId);
        recordAudit(
          "create_return",
          "trade_document",
          document.id,
          `Création avoir/retour ${document.reference} depuis #${sourceId}`,
          { source_document_id: sourceId },
          null,
          document,
        );
        return document;
      }),
    convert: (sourceId: number): TradeDocument =>
      transaction(() => {
        const document = convertTradeDocument(getDb(), sourceId);
        recordAudit(
          "convert",
          "trade_document",
          document.id,
          `Conversion ${document.reference} depuis le document source #${sourceId}`,
          { source_document_id: sourceId },
          getTradeDocument(getDb(), sourceId).document,
          document,
        );
        return document;
      }),
    payments: (documentId: number): TradePayment[] => listTradePayments(getDb(), documentId),
    addPayment: (data: CreateTradePaymentInput): TradePayment =>
      transaction(() => {
        const payment = addTradePayment(getDb(), data);
        recordAudit(
          "add_payment",
          "trade_payment",
          payment.id,
          `Paiement de ${payment.amount} sur document #${data.document_id}`,
          data,
          null,
          payment,
        );
        return payment;
      }),
    removePayment: (documentId: number, paymentId: number): void =>
      transaction(() => {
        const before =
          listTradePayments(getDb(), documentId).find((payment) => payment.id === paymentId) ??
          null;
        removeTradePayment(getDb(), documentId, paymentId);
        recordAudit(
          "remove_payment",
          "trade_payment",
          paymentId,
          `Suppression paiement #${paymentId} du document #${documentId}`,
          undefined,
          before,
          null,
        );
      }),
  },

  audit: {
    list: (limit?: number): AuditLogEntry[] => listAudit(getDb(), limit),
  },

  cash: {
    current: (): CashDayView | null => getCurrentCashDay(getDb()),
    list: (limit?: number): CashDayView[] => listCashDays(getDb(), limit),
    get: (id: number): CashDayDetail => getCashDay(getDb(), id),
    open: (data: OpenCashDayInput): CashDayView =>
      transaction(() => {
        const day = openCashDay(getDb(), data);
        recordAudit(
          "open",
          "cash_day",
          day.id,
          `Ouverture journée de caisse ${day.business_date}`,
          data,
          null,
          day,
        );
        return day;
      }),
    close: (id: number, data: CloseCashDayInput): CashDayView =>
      transaction(() => {
        const before = getCashDay(getDb(), id).day;
        const day = closeCashDay(getDb(), id, data);
        recordAudit(
          "close",
          "cash_day",
          id,
          `Clôture journée de caisse ${day.business_date}`,
          data,
          before,
          day,
        );
        return day;
      }),
    addMovement: (data: CreateCashMovementInput): CashMovement =>
      transaction(() => {
        const movement = addCashMovement(getDb(), data);
        recordAudit(
          "cash_movement",
          "cash_movement",
          movement.id,
          `Mouvement de caisse ${movement.kind === "in" ? "entrée" : "sortie"} ${movement.amount}`,
          data,
          null,
          movement,
        );
        return movement;
      }),
  },

  company: {
    get: (): CompanySettings => getCompanySettings(getDb()),
    update: (data: CompanySettingsInput): CompanySettings =>
      transaction(() => {
        const before = getCompanySettings(getDb());
        const after = updateCompanySettings(getDb(), data);
        recordAudit(
          "update",
          "company_settings",
          1,
          "Mise à jour de la configuration entreprise",
          data,
          before,
          after,
        );
        return after;
      }),
  },
};
