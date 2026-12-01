import { getDb } from "./db";
import { recalculateAllPackaging, recalculateArticlePackaging } from "./packaging";
import type {
  Article,
  ArticlePackaging,
  Category,
  NewArticle,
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

  articlePackaging: {
    list: () =>
      all<ArticlePackaging>(
        "SELECT * FROM article_packaging ORDER BY article_id, id DESC",
      ),
    create: (data: NewArticlePackaging) => {
      const row = insert<ArticlePackaging>("article_packaging", {
        ...data,
        base_unit_factor: data.quantity_per_parent ?? 1,
      });
      recalculateArticlePackaging(getDb(), row.article_id);
      return getById<ArticlePackaging>("article_packaging", row.id);
    },
    update: (id: number, data: Partial<NewArticlePackaging>) => {
      const before = getById<ArticlePackaging>("article_packaging", id);
      change("article_packaging", id, data as Record<string, unknown>);
      const nextArticleId = data.article_id ?? before.article_id;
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
