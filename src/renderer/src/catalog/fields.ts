import type {
  Article,
  ArticleConsumption,
  ArticlePackaging,
  Category,
  Packaging,
  Partner,
  PartnerKind,
  StockLocation,
  Unit,
} from "@shared/types";
import { api } from "../api";
import type { Field, Option } from "../components/CrudPage";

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
  const [levels, articles] = await Promise.all([api.articlePackaging.list(), api.articles.list()]);
  const names = new Map(articles.map((item) => [item.id, item.name] as const));
  return levels.map((item) => ({
    value: String(item.id),
    label: `${item.name} — ${names.get(item.article_id) ?? "Article supprimé"}`,
    meta: { consumed_article_id: item.article_id },
  }));
};

const parentPackagingOptions = async (): Promise<Option[]> => {
  const [levels, articles] = await Promise.all([api.articlePackaging.list(), api.articles.list()]);
  const names = new Map(articles.map((item) => [item.id, item.name] as const));
  return levels.map((item) => ({
    value: String(item.id),
    label: `${item.name} — ${names.get(item.article_id) ?? "Article supprimé"}`,
    meta: { article_id: item.article_id },
  }));
};

export const articleFields: Field<Article>[] = [
  { key: "name", label: "Nom", required: true },
  { key: "category_id", label: "Catégorie", kind: "select", options: categoryOptions },
  { key: "unit_id", label: "Unité", kind: "select", options: unitOptions },
  {
    key: "unit_price",
    label: "Prix de vente (Ar)",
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

export const categoryFields: Field<Category>[] = [
  { key: "name", label: "Nom", required: true },
  { key: "parent_id", label: "Parent", kind: "select", options: categoryOptions },
  { key: "description", label: "Description", kind: "textarea" },
];

export const unitFields: Field<Unit>[] = [
  { key: "code", label: "Code", required: true },
  { key: "name", label: "Nom", required: true },
];

export const packagingFields: Field<Packaging>[] = [
  { key: "code", label: "Code", required: true },
  { key: "name", label: "Nom", required: true },
];

export const stockLocationFields: Field<StockLocation>[] = [
  { key: "name", label: "Nom", required: true },
  { key: "description", label: "Description", kind: "textarea" },
];

const partnerKindOptions = async (): Promise<Option[]> => [
  { value: "supplier", label: "Fournisseur" },
  { value: "customer", label: "Client" },
  { value: "both", label: "Client & Fournisseur" },
];

export const partnerFields: Field<Partner>[] = [
  { key: "name", label: "Nom", required: true },
  {
    key: "kind",
    label: "Type",
    kind: "select",
    options: partnerKindOptions,
    required: true,
    default: "supplier",
    parse: (raw) => raw as PartnerKind,
  },
  { key: "phone", label: "Téléphone" },
  { key: "email", label: "Email" },
  { key: "address", label: "Adresse", kind: "textarea" },
  { key: "note", label: "Note", kind: "textarea" },
];

export const articlePackagingFields: Field<ArticlePackaging>[] = [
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
    key: "unit_price",
    label: "Prix de vente (Ar)",
    kind: "number",
    default: 0,
    format: (value) => `${priceFormatter.format(Number(value))} Ar`,
  },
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
  { key: "base_unit_factor", label: "Facteur unité base", kind: "number", readonly: true },
];

export const articleConsumptionFields: Field<ArticleConsumption>[] = [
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
