import { useMemo } from "react";
import { Pencil, Trash2 } from "lucide-react";
import type { StockMovementView } from "@shared/types";
import {
  formatDate,
  formatMoney,
  formatQuantity,
  movementLabel,
  movementLocation,
} from "./stock-format";

interface MovementsTableProps {
  rows: StockMovementView[];
  search: string;
  loading: boolean;
  busy: boolean;
  onEdit: (movement: StockMovementView) => void;
  onRemove: (movement: StockMovementView) => void;
}

export function MovementsTable({
  rows,
  search,
  loading,
  busy,
  onEdit,
  onRemove,
}: MovementsTableProps) {
  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return rows;
    return rows.filter((row) => {
      return [
        row.occurred_at,
        movementLabel(row),
        row.article_name,
        row.location_name,
        row.related_location_name ?? "",
        row.reference ?? "",
        row.note ?? "",
      ]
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
              <th>Date</th>
              <th>Type</th>
              <th>Article</th>
              <th>Emplacement</th>
              <th className="num">Quantité</th>
              <th className="num">Coût total</th>
              <th>Référence</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((row) => (
              <tr key={row.id}>
                <td>{formatDate(row.occurred_at)}</td>
                <td>{movementLabel(row)}</td>
                <td title={row.article_name}>{row.article_name}</td>
                <td>{movementLocation(row)}</td>
                <td className="num">{formatQuantity(row.quantity_base)}</td>
                <td className="num">{formatMoney(row.total_cost)}</td>
                <td title={row.reference ?? ""}>{row.reference ?? "—"}</td>
                <td className="actions">
                  <div className="row-actions">
                    <button
                      type="button"
                      className="icon-action"
                      title="Modifier"
                      aria-label="Modifier"
                      onClick={() => onEdit(row)}
                    >
                      <Pencil size={16} />
                    </button>
                    <button
                      type="button"
                      className="icon-action danger"
                      title={
                        row.kind === "transfer_in" || row.kind === "transfer_out"
                          ? "Supprimer tout le transfert"
                          : row.kind === "service"
                            ? "Supprimer toute l'exécution du service"
                            : "Supprimer"
                      }
                      aria-label="Supprimer"
                      disabled={busy}
                      onClick={() => onRemove(row)}
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr>
                <td className="empty" colSpan={8}>
                  {loading ? "Chargement..." : "Aucun mouvement de stock"}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="table-footer">
        <span className="pagination-info">
          {filtered.length} mouvement{filtered.length > 1 ? "s" : ""}
        </span>
        <span>Modifier ou supprimer un mouvement recalcule le FIFO.</span>
      </div>
    </div>
  );
}
