import { useState } from "react";
import type {
  Article,
  ArticleKind,
  ArticlePackaging,
  Category,
  Packaging,
  Unit,
} from "@shared/types";
import { api } from "./api";
import { CrudPage, type Field, type Option } from "./components/CrudPage";

type PageKey = "articles" | "categories" | "units" | "packaging" | "articlePackaging";

const navigation: { key: PageKey; label: string }[] = [
  { key: "articles", label: "Catalogue" },
  { key: "categories", label: "Catégories" },
  { key: "units", label: "Unités" },
  { key: "packaging", label: "Conditionnement" },
  { key: "articlePackaging", label: "Conditionnement imbriqué" },
];

const priceFormatter = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 });

const articleKindOptions = async (): Promise<Option[]> => [
  { value: "product", label: "Produit" },
  { value: "service", label: "Service" },
];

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
  {
    key: "kind",
    label: "Type",
    kind: "select",
    options: articleKindOptions,
    required: true,
    default: "product",
    parse: (raw) => raw as ArticleKind,
  },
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

const articlePackagingFields: Field<ArticlePackaging>[] = [
  {
    key: "article_id",
    label: "Article",
    kind: "select",
    options: articleOptions,
    required: true,
  },
  { key: "packaging_id", label: "Type", kind: "select", options: packagingOptions },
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
    return (
      <CrudPage
        key={current}
        title="Catalogue"
        subtitle="Produits et services, suivi stock, catégorie et unité"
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
          <span>Produits & services</span>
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
            <span>Produits • Services • Catégories • Unités</span>
          </div>
          <div className="page-spacer" />
          <span className="badge">Base locale</span>
        </header>
        <div className="content">{renderPage()}</div>
      </main>
    </div>
  );
}
