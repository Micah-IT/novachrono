import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Package,
  Receipt,
  RefreshCw,
  Wallet,
} from "lucide-react";
import type { DashboardData } from "@shared/types";
import { api } from "../api";
import { errorMessage } from "../errors";
import { formatMoney, formatQuantity } from "./stock/stock-format";

const ACTION_LABELS: Record<string, string> = {
  create: "Création",
  update: "Modification",
  remove: "Suppression",
  validate: "Validation",
  cancel: "Annulation",
  start: "Démarrage",
  update_lines: "Saisie",
  receive: "Entrée",
  issue: "Sortie",
  transfer: "Transfert",
  run_service: "Service",
  set_price: "Prix",
  clear_price: "Prix retiré",
  add_payment: "Paiement",
  remove_payment: "Paiement supprimé",
  backup: "Sauvegarde",
  restore: "Restauration",
};

function formatDateTime(value: string): string {
  const date = new Date(value.includes("T") ? value : `${value.replace(" ", "T")}Z`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("fr-FR");
}

function StatCard(props: {
  label: string;
  value: string;
  detail: string;
  icon: ReactNode;
  tone?: "default" | "warn" | "danger" | "success" | "info";
}) {
  return (
    <article className={`dashboard-stat dashboard-stat-${props.tone ?? "default"}`}>
      <div className="dashboard-stat-head">
        <span>{props.label}</span>
        <span className="dashboard-stat-icon">{props.icon}</span>
      </div>
      <strong className="dashboard-stat-value">{props.value}</strong>
      <span className="dashboard-stat-detail">{props.detail}</span>
    </article>
  );
}

export default function DashboardPage() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setData(await api.dashboard.get());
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

  return (
    <div className="stock-page dashboard-page">
      <div className="page-header">
        <div className="page-heading">
          <h1>Tableau de bord</h1>
          <p>Vue d'ensemble des ventes, achats, stock et paiements</p>
        </div>
        <div className="page-spacer" />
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
      {loading && !data && <div className="info-banner">Chargement du tableau de bord…</div>}

      {data && (
        <>
          <div className="dashboard-grid">
            <StatCard
              label="Ventes du jour"
              value={formatMoney(data.sales_today.total)}
              detail={`${data.sales_today.count} document(s) validé(s)`}
              icon={<ArrowUpRight size={18} />}
              tone="success"
            />
            <StatCard
              label="Ventes du mois"
              value={formatMoney(data.sales_month.total)}
              detail={`${data.sales_month.count} document(s) depuis le ${new Date(`${data.month_start}T00:00:00`).toLocaleDateString("fr-FR")}`}
              icon={<ArrowUpRight size={18} />}
              tone="info"
            />
            <StatCard
              label="Achats du jour"
              value={formatMoney(data.purchases_today.total)}
              detail={`${data.purchases_today.count} document(s) validé(s)`}
              icon={<ArrowDownLeft size={18} />}
            />
            <StatCard
              label="Achats du mois"
              value={formatMoney(data.purchases_month.total)}
              detail={`${data.purchases_month.count} document(s) ce mois`}
              icon={<ArrowDownLeft size={18} />}
            />
            <StatCard
              label="Dépenses du jour"
              value={formatMoney(data.expenses_today.total)}
              detail={`${data.expenses_today.count} dépense(s) enregistrée(s)`}
              icon={<Receipt size={18} />}
              tone="warn"
            />
            <StatCard
              label="Dépenses du mois"
              value={formatMoney(data.expenses_month.total)}
              detail={`${data.expenses_month.count} dépense(s) ce mois`}
              icon={<Receipt size={18} />}
              tone="warn"
            />
            <StatCard
              label="Reste à encaisser"
              value={formatMoney(data.receivables.total)}
              detail={`${data.receivables.count} vente(s) non soldée(s)`}
              icon={<Wallet size={18} />}
              tone={data.receivables.total > 0 ? "warn" : "success"}
            />
            <StatCard
              label="Reste à payer"
              value={formatMoney(data.payables.total)}
              detail={`${data.payables.count} achat(s) non soldé(s)`}
              icon={<Wallet size={18} />}
              tone={data.payables.total > 0 ? "warn" : "success"}
            />
            <StatCard
              label="Valeur du stock"
              value={formatMoney(data.stock.value)}
              detail={`${data.stock.article_count} article(s) en stock`}
              icon={<Package size={18} />}
              tone="info"
            />
            <StatCard
              label="Alertes stock"
              value={String(data.stock.low_stock_count)}
              detail={`${data.stock.out_of_stock_count} article(s) en rupture`}
              icon={<AlertTriangle size={18} />}
              tone={data.stock.low_stock_count > 0 ? "danger" : "success"}
            />
          </div>

          <div className="dashboard-panels">
            <section className="card dashboard-panel">
              <div className="dashboard-panel-head">
                <h2>Alertes de réapprovisionnement</h2>
                <span className="badge">{data.low_stock.length}</span>
              </div>
              <div className="table-scroll">
                <table className="stock-table">
                  <thead>
                    <tr>
                      <th>Article</th>
                      <th className="num">Stock</th>
                      <th className="num">Seuil</th>
                      <th className="num">Manque</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.low_stock.map((row) => (
                      <tr key={row.article_id} className="row-low">
                        <td>
                          <span className="cell-strong">{row.article_name}</span>
                        </td>
                        <td className="num">
                          {formatQuantity(row.quantity_base)}
                          {row.unit_name ? ` ${row.unit_name}` : ""}
                        </td>
                        <td className="num">{formatQuantity(row.min_stock)}</td>
                        <td className="num">
                          <span className="stock-badge low">{formatQuantity(row.missing)}</span>
                        </td>
                      </tr>
                    ))}
                    {data.low_stock.length === 0 && (
                      <tr>
                        <td className="empty" colSpan={4}>
                          Aucun article sous le seuil.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="card dashboard-panel">
              <div className="dashboard-panel-head">
                <h2>Top articles du mois</h2>
                <span className="badge">{data.top_articles.length}</span>
              </div>
              <div className="table-scroll">
                <table className="stock-table">
                  <thead>
                    <tr>
                      <th>Article</th>
                      <th className="num">Quantité</th>
                      <th className="num">CA</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.top_articles.map((row) => (
                      <tr key={row.article_id}>
                        <td>
                          <span className="cell-strong">{row.article_name}</span>
                        </td>
                        <td className="num">
                          {formatQuantity(row.quantity)}
                          {row.unit_name ? ` ${row.unit_name}` : ""}
                        </td>
                        <td className="num">
                          <span className="money-strong">{formatMoney(row.revenue)}</span>
                        </td>
                      </tr>
                    ))}
                    {data.top_articles.length === 0 && (
                      <tr>
                        <td className="empty" colSpan={3}>
                          Aucune vente validée ce mois.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </div>

          <section className="card dashboard-panel">
            <div className="dashboard-panel-head">
              <h2>Activité récente</h2>
              <span className="badge">{data.recent_activity.length}</span>
            </div>
            <div className="table-scroll">
              <table className="stock-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Action</th>
                    <th>Résumé</th>
                  </tr>
                </thead>
                <tbody>
                  {data.recent_activity.map((entry) => (
                    <tr key={entry.id}>
                      <td>{formatDateTime(entry.occurred_at)}</td>
                      <td>{ACTION_LABELS[entry.action] ?? entry.action}</td>
                      <td>{entry.summary}</td>
                    </tr>
                  ))}
                  {data.recent_activity.length === 0 && (
                    <tr>
                      <td className="empty" colSpan={3}>
                        Aucune activité enregistrée.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
