import type {
  Article,
  ArticleConsumption,
  ArticlePackaging,
  Category,
  ExpenseCategory,
  ExpenseView,
  Packaging,
  Partner,
  PartnerKind,
  PaymentMethod,
  StockLocation,
  Unit,
} from "@shared/types";
import { api } from "../api";
import type { Field, Option } from "../components/CrudPage";

const priceFormatter = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 });
const quantityFormatter = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 3 });

function todayLocal(): string {
  const now = new Date();
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

const dateFormatter = new Intl.DateTimeFormat("fr-FR");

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

const expenseCategoryOptions = async (): Promise<Option[]> =>
  (await api.expenseCategories.list()).map((item) => ({
    value: String(item.id),
    label: item.name,
  }));

const paymentMethodOptions = async (): Promise<Option[]> => [
  { value: "cash", label: "Espèces" },
  { value: "mobile_money", label: "Mobile money" },
  { value: "bank_transfer", label: "Virement" },
  { value: "check", label: "Chèque" },
  { value: "other", label: "Autre" },
];

export const expenseCategoryFields: Field<ExpenseCategory>[] = [
  { key: "name", label: "Nom", required: true },
  { key: "description", label: "Description", kind: "textarea" },
];

export const expenseFields: Field<ExpenseView>[] = [
  {
    key: "date",
    label: "Date",
    kind: "date",
    required: true,
    default: todayLocal(),
    format: (value) => {
      const date = new Date(`${String(value)}T00:00:00`);
      return Number.isNaN(date.getTime()) ? String(value) : dateFormatter.format(date);
    },
  },
  {
    key: "category_id",
    label: "Catégorie",
    kind: "select",
    options: expenseCategoryOptions,
    required: true,
  },
  {
    key: "amount",
    label: "Montant (Ar)",
    kind: "number",
    required: true,
    format: (value) => `${priceFormatter.format(Number(value))} Ar`,
  },
  {
    key: "method",
    label: "Mode de paiement",
    kind: "select",
    options: paymentMethodOptions,
    required: true,
    default: "cash",
    parse: (raw) => raw as PaymentMethod,
  },
  { key: "payee", label: "Bénéficiaire" },
  { key: "reference", label: "Référence" },
  { key: "note", label: "Note", kind: "textarea" },
];
