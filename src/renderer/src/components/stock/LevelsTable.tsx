import { useMemo } from "react";
import type { StockLevel } from "@shared/types";
import { formatMoney, formatQuantity, statusOf } from "./stock-format";

interface LevelsTableProps {
  rows: StockLevel[];
  search: string;
  loading: boolean;
}

export function LevelsTable({ rows, search, loading }: LevelsTableProps) {
  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return rows;
    return rows.filter((row) => {
      const status = statusOf(row).label;
      return [row.article_name, row.location_name, row.unit_name ?? "", status]
        .join(" ")
        .toLowerCase()
        .includes(query);
    });
  }, [rows, search]);

  return (
    <div className="card">
      <div className="table-scroll">
        <table className="stock-table">
          <thead>
            <tr>
              <th>Article</th>
              <th>Emplacement</th>
              <th className="num">Quantité</th>
              <th className="num">Valeur</th>
              <th className="num">Seuil</th>
              <th>État</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((row) => {
              const status = statusOf(row);
              return (
                <tr
                  key={`${row.article_id}-${row.location_id}`}
                  className={
                    status.className === "out"
                      ? "row-out"
                      : status.className === "low"
                        ? "row-low"
                        : undefined
                  }
                >
                  <td title={row.article_name}>
                    <span className="cell-strong">{row.article_name}</span>
                  </td>
                  <td title={row.location_name}>{row.location_name}</td>
                  <td className="num">
                    <strong>
                      {formatQuantity(row.quantity_base)}
                      {row.unit_name ? ` ${row.unit_name}` : ""}
                    </strong>
                  </td>
                  <td className="num">
                    <span className="money-strong">{formatMoney(row.value)}</span>
                  </td>
                  <td className="num">{row.min_stock > 0 ? formatQuantity(row.min_stock) : "—"}</td>
                  <td>
                    <span className={`stock-badge ${status.className}`}>{status.label}</span>
                  </td>
                </tr>
              );
            })}
            {filtered.length === 0 && (
              <tr>
                <td className="empty" colSpan={6}>
                  {loading ? "Chargement..." : "Aucun niveau de stock à afficher"}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="table-footer">
        <span className="pagination-info">
          {filtered.length} ligne{filtered.length > 1 ? "s" : ""}
        </span>
        <span>Les quantités sont exprimées en unité de base.</span>
      </div>
    </div>
  );
}
