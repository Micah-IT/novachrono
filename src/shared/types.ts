export interface Category {
  id: number;
  name: string;
  parent_id: number | null;
  description: string | null;
}

export interface Unit {
  id: number;
  code: string;
  name: string;
}

export interface Packaging {
  id: number;
  code: string;
  name: string;
}

export interface Article {
  id: number;
  stockable: 0 | 1;
  unit_price: number;
  min_stock: number;
  name: string;
  description: string | null;
  category_id: number | null;
  unit_id: number | null;
}

export interface ArticlePackaging {
  id: number;
  article_id: number;
  packaging_id: number | null;
  name: string;
  parent_id: number | null;
  quantity_per_parent: number;
  base_unit_factor: number;
}

export interface ArticleConsumption {
  id: number;
  article_id: number;
  consumed_article_id: number;
  consumed_packaging_id: number | null;
  quantity: number;
}

export type NewCategory = Omit<Category, "id">;
export type NewUnit = Omit<Unit, "id">;
export type NewPackaging = Omit<Packaging, "id">;
export type NewArticle = Omit<Article, "id">;
export type NewArticlePackaging = Omit<ArticlePackaging, "id" | "base_unit_factor">;
export type NewArticleConsumption = Omit<ArticleConsumption, "id">;

export interface Resource<T, C> {
  list(): Promise<T[]>;
  create(data: C): Promise<T>;
  update(id: number, data: Partial<C>): Promise<void>;
  remove(id: number): Promise<void>;
}

export interface Api {
  categories: Resource<Category, NewCategory>;
  units: Resource<Unit, NewUnit>;
  packaging: Resource<Packaging, NewPackaging>;
  articles: Resource<Article, NewArticle>;
  articlePackaging: Resource<ArticlePackaging, NewArticlePackaging>;
  articleConsumptions: Resource<ArticleConsumption, NewArticleConsumption>;
}
