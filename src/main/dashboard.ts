import type { DatabaseSync } from "node:sqlite";
import type {
  DashboardData,
  DashboardDocumentTotals,
  DashboardLowStock,
  DashboardTopArticle,
} from "../shared/types";
import { listAudit } from "./audit.ts";
import { stockLevels } from "./stock.ts";

function pad(part: number): string {
  return String(part).padStart(2, "0");
}

/** Date locale au format YYYY-MM-DD, indépendante du fuseau du serveur. */
export function localDate(value = new Date()): string {
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
}

function monthStart(today: string): string {
  return `${today.slice(0, 7)}-01`;
}

function monthEnd(today: string): string {
  const [year, month] = today.split("-").map(Number);
  const lastDay = new Date(year, month, 0).getDate();
  return `${today.slice(0, 7)}-${pad(lastDay)}`;
}

function documentTotals(
  db: DatabaseSync,
  kind: "purchase" | "sale",
  from: string,
  to: string,
): DashboardDocumentTotals {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(total_amount), 0) AS total, COUNT(*) AS count
       FROM trade_documents
       WHERE kind = ? AND status = 'validated' AND date >= ? AND date <= ?`,
    )
    .get(kind, from, to) as unknown as { total: number; count: number };
  return { total: Number(row.total) || 0, count: Number(row.count) || 0 };
}

function expenseTotals(db: DatabaseSync, from: string, to: string): DashboardDocumentTotals {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) AS total, COUNT(*) AS count
       FROM expenses
       WHERE date >= ? AND date <= ?`,
    )
    .get(from, to) as unknown as { total: number; count: number };
  return { total: Number(row.total) || 0, count: Number(row.count) || 0 };
}

function openBalance(db: DatabaseSync, kind: "purchase" | "sale"): DashboardDocumentTotals {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(total_amount * (1 + COALESCE(tva_rate, 0) / 100.0) - paid_amount), 0) AS total, COUNT(*) AS count
       FROM trade_documents
       WHERE kind = ? AND status = 'validated' AND payment_status <> 'paid'`,
    )
    .get(kind) as unknown as { total: number; count: number };
  return { total: Number(row.total) || 0, count: Number(row.count) || 0 };
}

function stockValue(db: DatabaseSync): { value: number; article_count: number } {
  const row = db
    .prepare(
      `SELECT
         COALESCE(SUM(remaining_base * unit_cost_base), 0) AS value,
         COUNT(DISTINCT CASE WHEN remaining_base > 0 THEN article_id END) AS article_count
       FROM stock_layers`,
    )
    .get() as unknown as { value: number; article_count: number };
  return { value: Number(row.value) || 0, article_count: Number(row.article_count) || 0 };
}

function lowStockAlerts(db: DatabaseSync): {
  alerts: DashboardLowStock[];
  low_stock_count: number;
  out_of_stock_count: number;
} {
  const totals = new Map<
    number,
    {
      article_id: number;
      article_name: string;
      unit_name: string | null;
      quantity_base: number;
      min_stock: number;
    }
  >();

  for (const level of stockLevels(db)) {
    const current = totals.get(level.article_id);
    if (current) {
      current.quantity_base += Number(level.quantity_base) || 0;
    } else {
      totals.set(level.article_id, {
        article_id: level.article_id,
        article_name: level.article_name,
        unit_name: level.unit_name,
        quantity_base: Number(level.quantity_base) || 0,
        min_stock: Number(level.min_stock) || 0,
      });
    }
  }

  const rows = [...totals.values()];
  const alerts = rows
    .filter((row) => row.min_stock > 0 && row.quantity_base < row.min_stock)
    .map((row) => ({ ...row, missing: row.min_stock - row.quantity_base }))
    .toSorted((a, b) => b.missing - a.missing);

  return {
    alerts: alerts.slice(0, 8),
    low_stock_count: alerts.length,
    out_of_stock_count: rows.filter((row) => row.quantity_base <= 0).length,
  };
}

function topArticles(db: DatabaseSync, from: string, to: string): DashboardTopArticle[] {
  return db
    .prepare(
      `SELECT
         tl.article_id,
         a.name AS article_name,
         u.name AS unit_name,
         ROUND(SUM(tl.quantity), 3) AS quantity,
         ROUND(SUM(tl.line_total), 2) AS revenue
       FROM trade_lines tl
       JOIN trade_documents d ON d.id = tl.document_id
       JOIN articles a ON a.id = tl.article_id
       LEFT JOIN units u ON u.id = a.unit_id
       WHERE d.kind = 'sale' AND d.status = 'validated' AND d.date >= ? AND d.date <= ?
       GROUP BY tl.article_id
       ORDER BY revenue DESC, quantity DESC
       LIMIT 5`,
    )
    .all(from, to) as unknown as DashboardTopArticle[];
}

/**
 * Agrège les indicateurs du tableau de bord à partir des documents validés,
 * du stock courant et du journal d'audit. `today` est injectable pour les tests.
 */
export function getDashboard(db: DatabaseSync, today = localDate()): DashboardData {
  const from = monthStart(today);
  const to = monthEnd(today);
  const stock = stockValue(db);
  const alerts = lowStockAlerts(db);

  return {
    today,
    month_start: from,
    sales_today: documentTotals(db, "sale", today, today),
    sales_month: documentTotals(db, "sale", from, to),
    purchases_today: documentTotals(db, "purchase", today, today),
    purchases_month: documentTotals(db, "purchase", from, to),
    expenses_today: expenseTotals(db, today, today),
    expenses_month: expenseTotals(db, from, to),
    receivables: openBalance(db, "sale"),
    payables: openBalance(db, "purchase"),
    stock: {
      value: stock.value,
      article_count: stock.article_count,
      low_stock_count: alerts.low_stock_count,
      out_of_stock_count: alerts.out_of_stock_count,
    },
    low_stock: alerts.alerts,
    top_articles: topArticles(db, from, to),
    recent_activity: listAudit(db, 8),
  };
}
