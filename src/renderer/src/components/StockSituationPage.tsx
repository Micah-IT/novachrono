import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, Download, Package, RefreshCw, Wallet, XCircle } from "lucide-react";
import type { StockLevel } from "@shared/types";
import { api } from "../api";
import { errorMessage } from "../errors";
import { downloadCsv } from "../utils/csv";
import { formatMoney, formatQuantity, statusOf } from "./stock/stock-format";

interface ArticleSummary {
  article_id: number;
  article_name: string;
  unit_name: string | null;
  quantity_base: number;
  value: number;
  min_stock: number;
  missing: number;
}

export default function StockSituationPage() {
  const [levels, setLevels] = useState<StockLevel[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  const load = useCallback(async () => {
    setLevels(await api.stock.levels());
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void load()
      .catch((reason: unknown) => {
        if (!cancelled) setError(errorMessage(reason));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [load]);

  async function refresh() {
    setLoading(true);
    setError(null);
    try {
      await load();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setLoading(false);
    }
  }

  const summaries = useMemo<ArticleSummary[]>(() => {
    const byArticle = new Map<number, ArticleSummary>();
    for (const row of levels) {
      const current = byArticle.get(row.article_id);
      if (current) {
        current.quantity_base += Number(row.quantity_base) || 0;
        current.value += Number(row.value) || 0;
      } else {
        byArticle.set(row.article_id, {
          article_id: row.article_id,
          article_name: row.article_name,
          unit_name: row.unit_name,
          quantity_base: Number(row.quantity_base) || 0,
          value: Number(row.value) || 0,
          min_stock: Number(row.min_stock) || 0,
          missing: 0,
        });
      }
    }
    return [...byArticle.values()]
      .map((row) => ({
        ...row,
        missing: row.min_stock > 0 ? Math.max(0, row.min_stock - row.quantity_base) : 0,
      }))
      .toSorted((a, b) => {
        if (b.missing !== a.missing) return b.missing - a.missing;
        return a.article_name.localeCompare(b.article_name, "fr");
      });
  }, [levels]);

  const filteredSummaries = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return summaries;
    return summaries.filter((row) =>
      [row.article_name, row.unit_name ?? ""].join(" ").toLowerCase().includes(query),
    );
  }, [search, summaries]);

  const filteredLevels = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return levels;
    return levels.filter((row) =>
      [row.article_name, row.location_name, row.unit_name ?? ""]
        .join(" ")
        .toLowerCase()
        .includes(query),
    );
  }, [levels, search]);

  const totals = useMemo(() => {
    const totalValue = summaries.reduce((sum, row) => sum + row.value, 0);
    const lowStock = summaries.filter((row) => row.missing > 0).length;
    const outOfStock = summaries.filter((row) => row.quantity_base <= 0).length;
    return { totalValue, articleCount: summaries.length, lowStock, outOfStock };
  }, [summaries]);

  return (
    <div className="stock-page">
      <div className="page-header">
        <div className="page-heading">
          <h1>Situation de stock</h1>
          <p>Valorisation FIFO, seuils et suggestions de réapprovisionnement</p>
        </div>
        <div className="page-spacer" />
        <input
          className="search-input"
          type="search"
          placeholder="Rechercher un article ou un emplacement..."
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <button
          type="button"
          className="secondary"
          onClick={() => {
            downloadCsv(
              `situation-stock-${new Date().toISOString().slice(0, 10)}.csv`,
              ["Article", "Emplacement", "Quantité", "Unité", "Valeur", "Seuil", "État"],
              filteredLevels.map((r) => {
                const s = statusOf(r);
                return [
                  r.article_name,
                  r.location_name,
                  r.quantity_base,
                  r.unit_name ?? "",
                  r.value,
                  r.min_stock || "",
                  s.label,
                ];
              }),
            );
          }}
          disabled={loading || filteredLevels.length === 0}
        >
          <Download size={14} /> Exporter CSV
        </button>
        <button
          type="button"
          className="secondary"
          onClick={() => void refresh()}
          disabled={loading}
        >
          <RefreshCw size={14} /> Actualiser
        </button>
      </div>

      {error && <div className="error-banner">{error}</div>}

      <div className="dashboard-grid dashboard-grid-compact">
        <article className="dashboard-stat dashboard-stat-success">
          <div className="dashboard-stat-head">
            <span>Valeur totale</span>
            <span className="dashboard-stat-icon">
              <Wallet size={16} />
            </span>
          </div>
          <strong className="dashboard-stat-value">{formatMoney(totals.totalValue)}</strong>
          <span className="dashboard-stat-detail">Valorisation FIFO des couches en stock</span>
        </article>
        <article className="dashboard-stat dashboard-stat-default">
          <div className="dashboard-stat-head">
            <span>Articles suivis</span>
            <span className="dashboard-stat-icon">
              <Package size={16} />
            </span>
          </div>
          <strong className="dashboard-stat-value">{totals.articleCount}</strong>
          <span className="dashboard-stat-detail">Articles stockables</span>
        </article>
        <article
          className={`dashboard-stat ${totals.lowStock > 0 ? "dashboard-stat-danger" : "dashboard-stat-default"}`}
        >
          <div className="dashboard-stat-head">
            <span>Sous le seuil</span>
            <span className="dashboard-stat-icon">
              <AlertTriangle size={16} />
            </span>
          </div>
          <strong className="dashboard-stat-value">{totals.lowStock}</strong>
          <span className="dashboard-stat-detail">Articles à réapprovisionner</span>
        </article>
        <article
          className={`dashboard-stat ${totals.outOfStock > 0 ? "dashboard-stat-warn" : "dashboard-stat-default"}`}
        >
          <div className="dashboard-stat-head">
            <span>En rupture</span>
            <span className="dashboard-stat-icon">
              <XCircle size={16} />
            </span>
          </div>
          <strong className="dashboard-stat-value">{totals.outOfStock}</strong>
          <span className="dashboard-stat-detail">Quantité totale nulle</span>
        </article>
      </div>

      <section className="card dashboard-panel">
        <div className="dashboard-panel-head">
          <h2>Réapprovisionnement suggéré</h2>
          <span className="badge">{filteredSummaries.filter((row) => row.missing > 0).length}</span>
        </div>
        <div className="table-scroll">
          <table className="stock-table">
            <thead>
              <tr>
                <th>Article</th>
                <th className="num">Stock total</th>
                <th className="num">Seuil</th>
                <th className="num">À commander</th>
                <th className="num">Valeur</th>
              </tr>
            </thead>
            <tbody>
              {filteredSummaries
                .filter((row) => row.missing > 0)
                .map((row) => (
                  <tr key={row.article_id}>
                    <td>{row.article_name}</td>
                    <td className="num">
                      {formatQuantity(row.quantity_base)}
                      {row.unit_name ? ` ${row.unit_name}` : ""}
                    </td>
                    <td className="num">{formatQuantity(row.min_stock)}</td>
                    <td className="num">
                      <span className="stock-badge low">{formatQuantity(row.missing)}</span>
                    </td>
                    <td className="num">{formatMoney(row.value)}</td>
                  </tr>
                ))}
              {!loading && filteredSummaries.filter((row) => row.missing > 0).length === 0 && (
                <tr>
                  <td className="empty" colSpan={5}>
                    Aucun réapprovisionnement nécessaire.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card dashboard-panel">
        <div className="dashboard-panel-head">
          <h2>Détail par article et emplacement</h2>
          <span className="badge">{filteredLevels.length}</span>
        </div>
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
              {filteredLevels.map((row) => {
                const status = statusOf(row);
                return (
                  <tr key={`${row.article_id}-${row.location_id}`}>
                    <td>{row.article_name}</td>
                    <td>{row.location_name}</td>
                    <td className="num">
                      {formatQuantity(row.quantity_base)}
                      {row.unit_name ? ` ${row.unit_name}` : ""}
                    </td>
                    <td className="num">{formatMoney(row.value)}</td>
                    <td className="num">
                      {row.min_stock > 0 ? formatQuantity(row.min_stock) : "—"}
                    </td>
                    <td>
                      <span className={`stock-badge ${status.className}`}>{status.label}</span>
                    </td>
                  </tr>
                );
              })}
              {!loading && filteredLevels.length === 0 && (
                <tr>
                  <td className="empty" colSpan={6}>
                    Aucune ligne de stock.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
