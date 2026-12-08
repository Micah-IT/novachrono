import type { DatabaseSync } from "node:sqlite";
import type {
  MarginGroupBy,
  MarginReport,
  MarginReportQuery,
  MarginReportRow,
} from "../shared/types";

/**
 * Rapport de marge brute.
 *
 * Le chiffre d'affaires est le HT net des ventes validées (remises de ligne et
 * remise globale répartie au prorata). Le coût est la somme des allocations FIFO
 * enregistrées pour la ligne de vente : la marge est donc réelle, lot par lot,
 * sans moyenne ni approximation.
 *
 * Les avoirs clients ne sont pas déduits (leur coût d'origine n'est pas
 * conservé) : ils sont exposés à part pour rester transparent.
 */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const GROUPS: MarginGroupBy[] = ["article", "partner", "day", "month"];

function roundMoney(value: number): number {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function roundQuantity(value: number): number {
  return Math.round((Number(value) || 0) * 1000) / 1000;
}

function normalizeId(value: number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function normalizeDate(value: string, label: string): string {
  const trimmed = String(value ?? "").trim();
  if (!DATE_RE.test(trimmed)) {
    throw new Error(`La date ${label} doit être au format AAAA-MM-JJ.`);
  }
  const parsed = new Date(`${trimmed}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`La date ${label} est invalide.`);
  }
  return trimmed;
}

interface MarginLine {
  line_id: number;
  document_id: number;
  article_id: number;
  article_name: string;
  partner_id: number | null;
  partner_name: string;
  date: string;
  document_total: number;
  quantity_base: number;
  line_total: number;
}

interface MarginGroup {
  key: string;
  label: string;
  quantity_base: number;
  revenue: number;
  cost: number;
  documents: Set<number>;
}

function groupKey(line: MarginLine, groupBy: MarginGroupBy): { key: string; label: string } {
  switch (groupBy) {
    case "partner":
      return {
        key: `partner:${line.partner_id ?? `contact:${line.partner_name}`}`,
        label: line.partner_name,
      };
    case "day":
      return { key: line.date, label: line.date };
    case "month":
      return { key: line.date.slice(0, 7), label: line.date.slice(0, 7) };
    case "article":
    default:
      return { key: `article:${line.article_id}`, label: line.article_name };
  }
}

export function getMarginReport(db: DatabaseSync, query: MarginReportQuery): MarginReport {
  const from = normalizeDate(query.from, "de début");
  const to = normalizeDate(query.to, "de fin");
  if (from > to) {
    throw new Error("La date de début doit précéder la date de fin.");
  }
  const groupBy = GROUPS.includes(query.group_by) ? query.group_by : "article";
  const partnerId = normalizeId(query.partner_id);
  const locationId = normalizeId(query.location_id);

  const lines = db
    .prepare(
      `SELECT tl.id AS line_id,
              tl.document_id,
              tl.article_id,
              a.name AS article_name,
              d.partner_id,
              COALESCE(p.name, NULLIF(TRIM(d.contact_name), ''), 'Client de passage') AS partner_name,
              d.date,
              d.total_amount AS document_total,
              tl.line_total,
              tl.quantity * COALESCE(ap.base_unit_factor, 1) AS quantity_base
         FROM trade_lines tl
         JOIN trade_documents d ON d.id = tl.document_id
         JOIN articles a ON a.id = tl.article_id
         LEFT JOIN partners p ON p.id = d.partner_id
         LEFT JOIN article_packaging ap ON ap.id = tl.packaging_id
        WHERE d.kind = 'sale'
          AND d.status = 'validated'
          AND d.is_return = 0
          AND d.date >= ?
          AND d.date <= ?
          AND (? IS NULL OR d.partner_id = ?)
          AND (? IS NULL OR d.location_id = ?)
        ORDER BY d.date, d.id, tl.id`,
    )
    .all(from, to, partnerId, partnerId, locationId, locationId) as unknown as MarginLine[];

  const costs = new Map<number, number>();
  const costRows = db
    .prepare(
      `SELECT sm.trade_line_id AS line_id,
              COALESCE(SUM(al.total_cost), 0) AS cost
         FROM stock_movements sm
         JOIN stock_movement_allocations al ON al.movement_id = sm.id
         JOIN trade_lines tl ON tl.id = sm.trade_line_id
         JOIN trade_documents d ON d.id = tl.document_id
        WHERE sm.trade_line_id IS NOT NULL
          AND d.kind = 'sale'
          AND d.status = 'validated'
          AND d.is_return = 0
          AND d.date >= ?
          AND d.date <= ?
          AND (? IS NULL OR d.partner_id = ?)
          AND (? IS NULL OR d.location_id = ?)
        GROUP BY sm.trade_line_id`,
    )
    .all(from, to, partnerId, partnerId, locationId, locationId) as unknown as {
    line_id: number;
    cost: number;
  }[];
  for (const row of costRows) {
    costs.set(Number(row.line_id), Number(row.cost) || 0);
  }

  // Sous-total par document : permet de répartir la remise globale au prorata.
  const subtotals = new Map<number, number>();
  for (const line of lines) {
    subtotals.set(
      line.document_id,
      (subtotals.get(line.document_id) ?? 0) + Number(line.line_total || 0),
    );
  }

  const groups = new Map<string, MarginGroup>();
  const allDocuments = new Set<number>();
  let revenue = 0;
  let cost = 0;
  let quantityBase = 0;
  let uncostedRevenue = 0;
  let uncostedLineCount = 0;

  for (const line of lines) {
    const subtotal = subtotals.get(line.document_id) ?? 0;
    const ratio = subtotal > 0 ? Number(line.document_total || 0) / subtotal : 0;
    const lineRevenue = roundMoney(Number(line.line_total || 0) * ratio);
    const known = costs.has(Number(line.line_id));
    const lineCost = known ? roundMoney(costs.get(Number(line.line_id)) ?? 0) : 0;
    const quantity = roundQuantity(line.quantity_base);

    if (!known) {
      uncostedRevenue = roundMoney(uncostedRevenue + lineRevenue);
      uncostedLineCount += 1;
    }

    const { key, label } = groupKey(line, groupBy);
    const group =
      groups.get(key) ??
      ({
        key,
        label,
        quantity_base: 0,
        revenue: 0,
        cost: 0,
        documents: new Set<number>(),
      } satisfies MarginGroup);
    group.quantity_base = roundQuantity(group.quantity_base + quantity);
    group.revenue = roundMoney(group.revenue + lineRevenue);
    group.cost = roundMoney(group.cost + lineCost);
    group.documents.add(line.document_id);
    groups.set(key, group);

    allDocuments.add(line.document_id);
    revenue = roundMoney(revenue + lineRevenue);
    cost = roundMoney(cost + lineCost);
    quantityBase = roundQuantity(quantityBase + quantity);
  }

  const rows: MarginReportRow[] = [...groups.values()]
    .map((group) => {
      const margin = roundMoney(group.revenue - group.cost);
      return {
        key: group.key,
        label: group.label,
        quantity_base: group.quantity_base,
        revenue: group.revenue,
        cost: group.cost,
        margin,
        margin_rate: group.revenue > 0 ? margin / group.revenue : null,
        document_count: group.documents.size,
      };
    })
    .toSorted((left, right) => {
      if (groupBy === "day" || groupBy === "month") return left.key.localeCompare(right.key);
      return right.revenue - left.revenue || left.label.localeCompare(right.label);
    });

  const returns = db
    .prepare(
      `SELECT COALESCE(SUM(total_amount), 0) AS revenue, COUNT(*) AS document_count
         FROM trade_documents
        WHERE kind = 'sale'
          AND status = 'validated'
          AND is_return = 1
          AND date >= ?
          AND date <= ?
          AND (? IS NULL OR partner_id = ?)
          AND (? IS NULL OR location_id = ?)`,
    )
    .get(from, to, partnerId, partnerId, locationId, locationId) as {
    revenue: number;
    document_count: number;
  };

  const margin = roundMoney(revenue - cost);

  return {
    from,
    to,
    group_by: groupBy,
    rows,
    totals: {
      quantity_base: quantityBase,
      revenue,
      cost,
      margin,
      margin_rate: revenue > 0 ? margin / revenue : null,
      document_count: allDocuments.size,
      line_count: lines.length,
      uncosted_revenue: uncostedRevenue,
      uncosted_line_count: uncostedLineCount,
    },
    returns: {
      revenue: roundMoney(Number(returns.revenue) || 0),
      document_count: Number(returns.document_count) || 0,
    },
  };
}
