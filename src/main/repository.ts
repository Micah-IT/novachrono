import { getDb } from "./db";
import { recalculateAllPackaging, recalculateArticlePackaging } from "./packaging";
import type {
  Article,
  ArticleConsumption,
  ArticlePackaging,
  Category,
  NewArticle,
  NewArticleConsumption,
  NewArticlePackaging,
  NewCategory,
  NewPackaging,
  NewUnit,
  Packaging,
  Unit,
} from "../shared/types";

type Params = unknown[];

function all<T>(sql: string, ...params: Params): T[] {
  return getDb().prepare(sql).all(...(params as never[])) as T[];
}

function one<T>(sql: string, ...params: Params): T | undefined {
  return getDb().prepare(sql).get(...(params as never[])) as T | undefined;
}

function run(sql: string, ...params: Params): void {
  getDb().prepare(sql).run(...(params as never[]));
}

function getById<T>(table: string, id: number): T {
  const row = one<T>(`SELECT * FROM ${table} WHERE id = ?`, id);
  if (!row) throw new Error(`Enregistrement introuvable (${table} #${id})`);
  return row;
}

function insert<T>(table: string, data: Record<string, unknown>): T {
  const entries = Object.entries(data);
  const columns = entries.map(([key]) => key).join(", ");
  const placeholders = entries.map(() => "?").join(", ");
  const info = getDb()
    .prepare(`INSERT INTO ${table} (${columns}) VALUES (${placeholders})`)
    .run(...(entries.map(([, value]) => value) as never[]));
  return getById<T>(table, Number(info.lastInsertRowid));
}

function change(table: string, id: number, data: Record<string, unknown>): void {
  const entries = Object.entries(data).filter(([, value]) => value !== undefined);
  if (!entries.length) return;
  const assignments = entries.map(([key]) => `${key} = ?`).join(", ");
  run(
    `UPDATE ${table} SET ${assignments} WHERE id = ?`,
    ...entries.map(([, value]) => value),
    id,
  );
}

function erase(table: string, id: number): void {
  run(`DELETE FROM ${table} WHERE id = ?`, id);
}

function assertValidConsumption(
  articleId: number,
  consumedArticleId: number,
  quantity: number,
): void {
  if (articleId === consumedArticleId) {
    throw new Error("Un article ne peut pas se consommer lui-même.");
  }
  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw new Error("La quantité consommée doit être supérieure à 0.");
  }
  getById<Article>("articles", articleId);
  getById<Article>("articles", consumedArticleId);
}

function assertValidParent(
  articleId: number,
  parentId: number | null,
  currentId?: number,
): void {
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

export const repository = {
  categories: {
    list: () => all<Category>("SELECT * FROM article_categories ORDER BY name"),
    create: (data: NewCategory) => insert<Category>("article_categories", { ...data }),
    update: (id: number, data: Partial<NewCategory>) =>
      change("article_categories", id, data as Record<string, unknown>),
    remove: (id: number) => erase("article_categories", id),
  },

  units: {
    list: () => all<Unit>("SELECT * FROM units ORDER BY name"),
    create: (data: NewUnit) => insert<Unit>("units", { ...data }),
    update: (id: number, data: Partial<NewUnit>) =>
      change("units", id, data as Record<string, unknown>),
    remove: (id: number) => erase("units", id),
  },

  packaging: {
    list: () => all<Packaging>("SELECT * FROM packaging ORDER BY name"),
    create: (data: NewPackaging) => insert<Packaging>("packaging", { ...data }),
    update: (id: number, data: Partial<NewPackaging>) =>
      change("packaging", id, data as Record<string, unknown>),
    remove: (id: number) => erase("packaging", id),
  },

  articles: {
    list: () => all<Article>("SELECT * FROM articles ORDER BY name"),
    create: (data: NewArticle) => insert<Article>("articles", { ...data }),
    update: (id: number, data: Partial<NewArticle>) =>
      change("articles", id, data as Record<string, unknown>),
    remove: (id: number) => erase("articles", id),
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
      assertValidConsumption(
        data.article_id,
        data.consumed_article_id,
        data.quantity ?? 1,
      );
      return insert<ArticleConsumption>("article_consumptions", {
        ...data,
        quantity: data.quantity ?? 1,
      });
    },
    update: (id: number, data: Partial<NewArticleConsumption>) => {
      const before = getById<ArticleConsumption>("article_consumptions", id);
      const nextArticleId =
        data.article_id !== undefined ? data.article_id : before.article_id;
      const nextConsumedArticleId =
        data.consumed_article_id !== undefined
          ? data.consumed_article_id
          : before.consumed_article_id;
      const nextQuantity =
        data.quantity !== undefined ? data.quantity : before.quantity;
      assertValidConsumption(nextArticleId, nextConsumedArticleId, nextQuantity);
      change("article_consumptions", id, data as Record<string, unknown>);
    },
    remove: (id: number) => erase("article_consumptions", id),
  },

  articlePackaging: {
    list: () =>
      all<ArticlePackaging>(
        "SELECT * FROM article_packaging ORDER BY article_id, id DESC",
      ),
    create: (data: NewArticlePackaging) => {
      assertValidParent(data.article_id, data.parent_id ?? null);
      const row = insert<ArticlePackaging>("article_packaging", {
        ...data,
        base_unit_factor: data.quantity_per_parent ?? 1,
      });
      recalculateArticlePackaging(getDb(), row.article_id);
      return getById<ArticlePackaging>("article_packaging", row.id);
    },
    update: (id: number, data: Partial<NewArticlePackaging>) => {
      const db = getDb();
      const before = getById<ArticlePackaging>("article_packaging", id);
      const nextArticleId =
        data.article_id !== undefined ? data.article_id : before.article_id;
      const nextParentId =
        data.parent_id !== undefined ? data.parent_id : before.parent_id;
      if (nextArticleId !== before.article_id) {
        const children = db
          .prepare("SELECT COUNT(*) AS n FROM article_packaging WHERE parent_id = ?")
          .get(id) as { n: number };
        if (children.n > 0) {
          throw new Error("Déplacez d'abord les niveaux enfants avant de changer d'article.");
        }
      }
      assertValidParent(nextArticleId, nextParentId, id);
      change("article_packaging", id, data as Record<string, unknown>);
      if (nextArticleId !== before.article_id) {
        recalculateArticlePackaging(getDb(), before.article_id);
      }
      recalculateArticlePackaging(getDb(), nextArticleId);
    },
    remove: (id: number) => {
      erase("article_packaging", id);
      recalculateAllPackaging(getDb());
    },
  },
};
