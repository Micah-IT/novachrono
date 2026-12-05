import { useMemo } from "react";
import type { StockLotDetail } from "@shared/types";
import { formatDate, formatMoney, formatQuantity } from "./stock-format";

interface LotsTableProps {
  rows: StockLotDetail[];
  search: string;
  loading: boolean;
}

export function LotsTable({ rows, search, loading }: LotsTableProps) {
  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return rows;
    return rows.filter((row) => {
      return [
        row.article_name,
        row.reference ?? "",
        row.location_name,
        row.unit_name ?? "",
        row.opened_at,
      ]
        .join(" ")
        .toLowerCase()
        .includes(query);
    });
  }, [rows, search]);

  const totalValue = useMemo(() => filtered.reduce((sum, row) => sum + row.value, 0), [filtered]);

  return (
    <div className="card">
      <div className="table-scroll">
        <table className="stock-table">
          <thead>
            <tr>
              <th>Article</th>
              <th>Lot / Référence</th>
              <th>Emplacement</th>
              <th>Date d'entrée</th>
              <th className="num">Quantité dispo</th>
              <th className="num">Prix unitaire</th>
              <th className="num">Valeur</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((row) => (
              <tr
                key={`${row.article_id}-${row.location_id}-${row.reference ?? ""}-${row.unit_cost_base}`}
              >
                <td title={row.article_name}>
                  <span className="cell-strong">{row.article_name}</span>
                </td>
                <td title={row.reference ?? ""}>
                  <span className={`lot-ref${row.reference ? "" : " is-empty"}`}>
                    {row.reference ?? "Sans référence"}
                  </span>
                </td>
                <td title={row.location_name}>{row.location_name}</td>
                <td title={row.opened_at}>{formatDate(row.opened_at)}</td>
                <td className="num">
                  <strong>
                    {formatQuantity(row.quantity_base)}
                    {row.unit_name ? ` ${row.unit_name}` : ""}
                  </strong>
                </td>
                <td className="num">
                  {formatMoney(row.unit_cost_base)}
                  {row.unit_name ? ` / ${row.unit_name}` : ""}
                </td>
                <td className="num">
                  <span className="money-strong">{formatMoney(row.value)}</span>
                </td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr>
                <td className="empty" colSpan={7}>
                  {loading ? "Chargement..." : "Aucun lot en stock"}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="table-footer">
        <span className="pagination-info">
          {filtered.length} lot{filtered.length > 1 ? "s" : ""}
        </span>
        <span>
          Valeur totale : <strong>{formatMoney(totalValue)}</strong> · chaque prix distinct d'un lot
          forme une ligne.
        </span>
      </div>
    </div>
  );
}
