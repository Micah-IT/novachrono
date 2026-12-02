import { useState } from "react";
import type {
  Article,
  ArticleConsumption,
  ArticlePackaging,
  Category,
  Packaging,
  StockLocation,
  Unit,
} from "@shared/types";
import { api } from "./api";
import { CrudPage, type Field, type Option } from "./components/CrudPage";
import StockPage from "./components/StockPage";

type PageKey =
  | "articles"
  | "categories"
  | "units"
  | "packaging"
  | "articlePackaging"
  | "articleConsumptions"
  | "stock"
  | "stockLocations";

const navigation: { key: PageKey; label: string }[] = [
  { key: "articles", label: "Catalogue" },
  { key: "categories", label: "Catégories" },
  { key: "units", label: "Unités" },
  { key: "packaging", label: "Conditionnement" },
  { key: "articlePackaging", label: "Conditionnement imbriqué" },
  { key: "articleConsumptions", label: "Consommations" },
  { key: "stock", label: "Stock" },
  { key: "stockLocations", label: "Emplacements" },
];

const priceFormatter = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 });
const quantityFormatter = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 3 });

const categoryOptions = async (): Promise<Option[]> =>
  (await api.categories.list()).map((item) => ({
    value: String(item.id),
    label: item.name,
  }));

const unitOptions = async (): Promise<Option[]> =>
  (await api.units.list()).map((item) => ({
    value: String(item.id),
    label: item.name,
  }));

const packagingOptions = async (): Promise<Option[]> =>
  (await api.packaging.list()).map((item) => ({
    value: String(item.id),
    label: item.name,
  }));

const articleOptions = async (): Promise<Option[]> =>
  (await api.articles.list()).map((item) => ({
    value: String(item.id),
    label: item.name,
  }));

const stockableArticleOptions = async (): Promise<Option[]> =>
  (await api.articles.list())
    .filter((item) => item.stockable === 1)
    .map((item) => ({ value: String(item.id), label: item.name }));

const consumptionPackagingOptions = async (): Promise<Option[]> => {
  const [levels, articles] = await Promise.all([
    api.articlePackaging.list(),
    api.articles.list(),
  ]);
  const names = new Map(articles.map((item) => [item.id, item.name] as const));
  return levels.map((item) => ({
    value: String(item.id),
    label: `${item.name} — ${names.get(item.article_id) ?? "Article supprimé"}`,
    meta: { consumed_article_id: item.article_id },
  }));
};

const parentPackagingOptions = async (): Promise<Option[]> => {
  const [levels, articles] = await Promise.all([
    api.articlePackaging.list(),
    api.articles.list(),
  ]);
  const names = new Map(articles.map((item) => [item.id, item.name] as const));
  return levels.map((item) => ({
    value: String(item.id),
    label: `${item.name} — ${names.get(item.article_id) ?? "Article supprimé"}`,
    meta: { article_id: item.article_id },
  }));
};

const articleFields: Field<Article>[] = [
  { key: "name", label: "Nom", required: true },
  { key: "category_id", label: "Catégorie", kind: "select", options: categoryOptions },
  { key: "unit_id", label: "Unité", kind: "select", options: unitOptions },
  {
    key: "unit_price",
    label: "Prix unitaire (Ar)",
    kind: "number",
    default: 0,
    format: (value) => `${priceFormatter.format(Number(value))} Ar`,
  },
  { key: "stockable", label: "Suivi stock", kind: "checkbox", default: 0 },
  {
    key: "min_stock",
    label: "Seuil minimum",
    kind: "number",
    default: 0,
    format: (value) => priceFormatter.format(Number(value)),
  },
  { key: "description", label: "Description", kind: "textarea" },
];

const categoryFields: Field<Category>[] = [
  { key: "name", label: "Nom", required: true },
  { key: "parent_id", label: "Parent", kind: "select", options: categoryOptions },
  { key: "description", label: "Description", kind: "textarea" },
];

const unitFields: Field<Unit>[] = [
  { key: "code", label: "Code", required: true },
  { key: "name", label: "Nom", required: true },
];

const packagingFields: Field<Packaging>[] = [
  { key: "code", label: "Code", required: true },
  { key: "name", label: "Nom", required: true },
];

const stockLocationFields: Field<StockLocation>[] = [
  { key: "name", label: "Nom", required: true },
  { key: "description", label: "Description", kind: "textarea" },
];

const articlePackagingFields: Field<ArticlePackaging>[] = [
  {
    key: "article_id",
    label: "Article",
    kind: "select",
    options: articleOptions,
    required: true,
  },
  { key: "packaging_id", label: "Conditionnement", kind: "select", options: packagingOptions },
  { key: "name", label: "Nom du niveau", required: true },
  {
    key: "parent_id",
    label: "Parent",
    kind: "select",
    options: parentPackagingOptions,
    emptyLabel: "Racine (unité de base)",
    dependsOn: "article_id",
    excludeSelf: true,
    excludeDescendants: "parent_id",
  },
  {
    key: "quantity_per_parent",
    label: "Qté par parent",
    kind: "number",
    required: true,
    default: 1,
  },
  { key: "base_unit_factor", label: "Facteur unité base", readonly: true },
];

const articleConsumptionFields: Field<ArticleConsumption>[] = [
  {
    key: "article_id",
    label: "Service / article",
    kind: "select",
    options: articleOptions,
    required: true,
  },
  {
    key: "consumed_article_id",
    label: "Article consommé",
    kind: "select",
    options: stockableArticleOptions,
    required: true,
    excludeSameAs: "article_id",
  },
  {
    key: "consumed_packaging_id",
    label: "Conditionnement consommé",
    kind: "select",
    options: consumptionPackagingOptions,
    emptyLabel: "Unité de base",
    dependsOn: "consumed_article_id",
  },
  {
    key: "quantity",
    label: "Qté par service",
    kind: "number",
    required: true,
    default: 1,
    format: (value) => quantityFormatter.format(Number(value)),
  },
];

export default function App() {
  const [current, setCurrent] = useState<PageKey>("articles");

  function renderPage() {
    if (current === "categories") {
      return (
        <CrudPage
          key={current}
          title="Catégories"
          subtitle="Hiérarchie simple de catégories"
          resource={api.categories}
          fields={categoryFields}
        />
      );
    }
    if (current === "units") {
      return (
        <CrudPage
          key={current}
          title="Unités"
          subtitle="Unités de base des articles"
          resource={api.units}
          fields={unitFields}
        />
      );
    }
    if (current === "packaging") {
      return (
        <CrudPage
          key={current}
          title="Conditionnement"
          subtitle="Unité, paquet, boîte, carton..."
          resource={api.packaging}
          fields={packagingFields}
        />
      );
    }
    if (current === "articlePackaging") {
      return (
        <CrudPage
          key={current}
          title="Conditionnement imbriqué"
          subtitle="1 boîte = 5 paquets, 1 paquet = 10 pièces..."
          resource={api.articlePackaging}
          fields={articlePackagingFields}
        />
      );
    }
    if (current === "articleConsumptions") {
      return (
        <CrudPage
          key={current}
          title="Consommations"
          subtitle="Articles consommés par un service : impression, reliure..."
          resource={api.articleConsumptions}
          fields={articleConsumptionFields}
        />
      );
    }
    if (current === "stock") {
      return <StockPage key={current} />;
    }
    if (current === "stockLocations") {
      return (
        <CrudPage
          key={current}
          title="Emplacements"
          subtitle="Magasin, atelier, dépôt... un stock FIFO par emplacement"
          resource={api.stockLocations}
          fields={stockLocationFields}
        />
      );
    }
    return (
      <CrudPage
        key={current}
        title="Catalogue"
        subtitle="Articles, prix unitaire, seuil de stock et catégorie"
        resource={api.articles}
        fields={articleFields}
      />
    );
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <strong>NovaChrono</strong>
          <span>Catalogue & stock</span>
        </div>
        <div className="nav-label">CATALOGUE</div>
        <nav>
          {navigation.map((item) => (
            <button
              key={item.key}
              type="button"
              className={item.key === current ? "nav-item active" : "nav-item"}
              onClick={() => setCurrent(item.key)}
            >
              {item.label}
            </button>
          ))}
        </nav>
        <div className="sidebar-footer">Electron + SQLite</div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div className="topbar-title">
            <strong>NovaChrono</strong>
            <span>Articles • Catégories • Unités • Stock</span>
          </div>
          <div className="page-spacer" />
          <span className="badge">Base locale</span>
        </header>
        <div className="content">{renderPage()}</div>
      </main>
    </div>
  );
}
