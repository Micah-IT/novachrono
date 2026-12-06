import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Pencil, Trash2 } from "lucide-react";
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
  canManage?: boolean;
  onEdit: (movement: StockMovementView) => void;
  onRemove: (movement: StockMovementView) => void;
}

const PAGE_SIZES = [10, 25, 50];
type SortDir = "asc" | "desc";
type SortKey = "date" | "type" | "article" | "location" | "quantity" | "cost" | "reference";

function toggleSort(
  current: { key: SortKey; dir: SortDir } | null,
  key: SortKey,
): { key: SortKey; dir: SortDir } | null {
  if (!current || current.key !== key) return { key, dir: "asc" };
  if (current.dir === "asc") return { key, dir: "desc" };
  return null;
}

function sortMark(current: { key: SortKey; dir: SortDir } | null, key: SortKey): string {
  if (!current || current.key !== key) return "↕";
  return current.dir === "asc" ? "↑" : "↓";
}

export function MovementsTable({
  rows,
  search,
  loading,
  busy,
  canManage = true,
  onEdit,
  onRemove,
}: MovementsTableProps) {
  const [sort, setSort] = useState<{ key: SortKey; dir: SortDir } | null>({
    key: "date",
    dir: "desc",
  });
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    const result = query
      ? rows.filter((row) => {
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
        })
      : [...rows];
    if (sort) {
      result.sort((a, b) => {
        let av: string | number = "";
        let bv: string | number = "";
        switch (sort.key) {
          case "date":
            av = a.occurred_at;
            bv = b.occurred_at;
            break;
          case "type":
            av = movementLabel(a);
            bv = movementLabel(b);
            break;
          case "article":
            av = a.article_name;
            bv = b.article_name;
            break;
          case "location":
            av = movementLocation(a);
            bv = movementLocation(b);
            break;
          case "quantity":
            av = a.quantity_base;
            bv = b.quantity_base;
            break;
          case "cost":
            av = a.total_cost;
            bv = b.total_cost;
            break;
          case "reference":
            av = a.reference ?? "";
            bv = b.reference ?? "";
            break;
        }
        const cmp =
          typeof av === "number" && typeof bv === "number"
            ? av - bv
            : String(av).localeCompare(String(bv), "fr");
        return sort.dir === "asc" ? cmp : -cmp;
      });
    }
    return result;
  }, [rows, search, sort]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * pageSize;
  const visible = filtered.slice(start, start + pageSize);

  return (
    <div className="card">
      <div className="table-toolbar">
        <span className="pagination-info">
          {filtered.length} mouvement{filtered.length > 1 ? "s" : ""}
        </span>
      </div>
      <div className="table-scroll">
        <table className="stock-table">
          <thead>
            <tr>
              <th className="sortable" onClick={() => setSort(toggleSort(sort, "date"))}>
                Date <span className="sort-mark">{sortMark(sort, "date")}</span>
              </th>
              <th className="sortable" onClick={() => setSort(toggleSort(sort, "type"))}>
                Type <span className="sort-mark">{sortMark(sort, "type")}</span>
              </th>
              <th className="sortable" onClick={() => setSort(toggleSort(sort, "article"))}>
                Article <span className="sort-mark">{sortMark(sort, "article")}</span>
              </th>
              <th className="sortable" onClick={() => setSort(toggleSort(sort, "location"))}>
                Emplacement <span className="sort-mark">{sortMark(sort, "location")}</span>
              </th>
              <th className="num sortable" onClick={() => setSort(toggleSort(sort, "quantity"))}>
                Quantité <span className="sort-mark">{sortMark(sort, "quantity")}</span>
              </th>
              <th className="num sortable" onClick={() => setSort(toggleSort(sort, "cost"))}>
                Coût total <span className="sort-mark">{sortMark(sort, "cost")}</span>
              </th>
              <th className="sortable" onClick={() => setSort(toggleSort(sort, "reference"))}>
                Référence <span className="sort-mark">{sortMark(sort, "reference")}</span>
              </th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => (
              <tr key={row.id}>
                <td>{formatDate(row.occurred_at)}</td>
                <td>{movementLabel(row)}</td>
                <td title={row.article_name}>{row.article_name}</td>
                <td>{movementLocation(row)}</td>
                <td className="num">{formatQuantity(row.quantity_base)}</td>
                <td className="num">{formatMoney(row.total_cost)}</td>
                <td title={row.reference ?? ""}>{row.reference ?? "—"}</td>
                <td className="actions">
                  {canManage && (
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
                  )}
                </td>
              </tr>
            ))}
            {visible.length === 0 && (
              <tr>
                <td className="empty" colSpan={8}>
                  {loading
                    ? "Chargement..."
                    : search.trim()
                      ? "Aucun mouvement ne correspond à la recherche"
                      : "Aucun mouvement de stock"}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="table-footer">
        <span className="pagination-info">
          {filtered.length === 0
            ? "0"
            : `${start + 1}–${Math.min(start + pageSize, filtered.length)}`}{" "}
          sur {filtered.length}
        </span>
        <div className="pagination-controls">
          <label className="page-size">
            <span>Par page</span>
            <select
              value={pageSize}
              onChange={(event) => {
                setPageSize(Number(event.target.value));
                setPage(1);
              }}
            >
              {PAGE_SIZES.map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="page-btn"
            disabled={safePage <= 1}
            onClick={() => setPage(safePage - 1)}
          >
            <ChevronLeft size={16} />
          </button>
          <span className="pagination-info">
            Page {safePage} / {pageCount}
          </span>
          <button
            type="button"
            className="page-btn"
            disabled={safePage >= pageCount}
            onClick={() => setPage(safePage + 1)}
          >
            <ChevronRight size={16} />
          </button>
        </div>
        <span>Modifier ou supprimer un mouvement recalcule le FIFO.</span>
      </div>
    </div>
  );
}
