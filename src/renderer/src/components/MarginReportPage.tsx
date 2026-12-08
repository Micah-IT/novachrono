import { useCallback, useEffect, useState } from "react";
import { Coins, Download, Percent, RefreshCw, TrendingUp, Wallet } from "lucide-react";
import type { MarginGroupBy, MarginReport, Partner, StockLocation } from "@shared/types";
import { api } from "../api";
import { errorMessage } from "../errors";
import { downloadCsv } from "../utils/csv";
import { formatMoney, formatQuantity } from "./stock/stock-format";

const GROUP_OPTIONS: { value: MarginGroupBy; label: string }[] = [
  { value: "article", label: "Par article" },
  { value: "partner", label: "Par client" },
  { value: "day", label: "Par jour" },
  { value: "month", label: "Par mois" },
];

const percentFormatter = new Intl.NumberFormat("fr-FR", {
  style: "percent",
  maximumFractionDigits: 1,
});

function pad(part: number): string {
  return String(part).padStart(2, "0");
}

function todayLocal(): string {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function monthStartLocal(): string {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`;
}

function formatRate(rate: number | null): string {
  return rate === null || !Number.isFinite(rate) ? "—" : percentFormatter.format(rate);
}

function formatGroupLabel(label: string, groupBy: MarginGroupBy): string {
  if (groupBy === "day") {
    const date = new Date(`${label}T00:00:00`);
    return Number.isNaN(date.getTime()) ? label : date.toLocaleDateString("fr-FR");
  }
  if (groupBy === "month") {
    const date = new Date(`${label}-01T00:00:00`);
    return Number.isNaN(date.getTime())
      ? label
      : date.toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
  }
  return label;
}

export default function MarginReportPage() {
  const [from, setFrom] = useState(monthStartLocal());
  const [to, setTo] = useState(todayLocal());
  const [groupBy, setGroupBy] = useState<MarginGroupBy>("article");
  const [partnerId, setPartnerId] = useState("");
  const [locationId, setLocationId] = useState("");
  const [partners, setPartners] = useState<Partner[]>([]);
  const [locations, setLocations] = useState<StockLocation[]>([]);
  const [report, setReport] = useState<MarginReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([api.partners.list(), api.stockLocations.list()])
      .then(([partnerList, locationList]) => {
        if (cancelled) return;
        setPartners(partnerList.filter((partner) => partner.kind !== "supplier"));
        setLocations(locationList);
      })
      .catch(() => {
        // Les filtres restent facultatifs : leur chargement ne bloque pas le rapport.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const load = useCallback(async () => {
    const data = await api.reports.margin({
      from,
      to,
      group_by: groupBy,
      partner_id: partnerId ? Number(partnerId) : null,
      location_id: locationId ? Number(locationId) : null,
    });
    setReport(data);
  }, [from, to, groupBy, partnerId, locationId]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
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

  function exportCsv() {
    if (!report) return;
    downloadCsv(
      `marges-${report.from}-${report.to}.csv`,
      ["Groupe", "Quantité (base)", "CA HT", "Coût FIFO", "Marge", "Taux", "Documents"],
      report.rows.map((row) => [
        formatGroupLabel(row.label, report.group_by),
        row.quantity_base,
        row.revenue,
        row.cost,
        row.margin,
        row.margin_rate === null ? "" : Math.round(row.margin_rate * 10000) / 10000,
        row.document_count,
      ]),
    );
  }

  const totals = report?.totals;
  const tone = totals ? (totals.margin >= 0 ? "success" : "danger") : "default";

  return (
    <div className="stock-page margin-page">
      <div className="page-header">
        <div className="page-heading">
          <h1>Marges</h1>
          <p>Chiffre d'affaires, coût FIFO réel et marge brute des ventes validées</p>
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

      <section className="card report-filters">
        <label className="form-field">
          <span>Du</span>
          <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="form-field">
          <span>Au</span>
          <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
        </label>
        <label className="form-field">
          <span>Regrouper</span>
          <select value={groupBy} onChange={(e) => setGroupBy(e.target.value as MarginGroupBy)}>
            {GROUP_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label className="form-field">
          <span>Client</span>
          <select value={partnerId} onChange={(e) => setPartnerId(e.target.value)}>
            <option value="">Tous les clients</option>
            {partners.map((partner) => (
              <option key={partner.id} value={partner.id}>
                {partner.name}
              </option>
            ))}
          </select>
        </label>
        <label className="form-field">
          <span>Emplacement</span>
          <select value={locationId} onChange={(e) => setLocationId(e.target.value)}>
            <option value="">Tous les emplacements</option>
            {locations.map((location) => (
              <option key={location.id} value={location.id}>
                {location.name}
              </option>
            ))}
          </select>
        </label>
        <div className="report-filters-actions">
          <button type="button" className="secondary" onClick={exportCsv} disabled={!report}>
            <Download size={14} /> Export CSV
          </button>
        </div>
      </section>

      {error && <div className="error-banner">{error}</div>}
      {loading && !report && <div className="info-banner">Calcul des marges…</div>}

      {totals && (
        <div className="summary-strip">
          <div className="summary-item">
            <span className="summary-label">
              <Wallet size={12} /> CA HT
            </span>
            <span className="summary-value">{formatMoney(totals.revenue)}</span>
            <span className="summary-detail">
              {totals.document_count} vente{totals.document_count > 1 ? "s" : ""} validée
              {totals.document_count > 1 ? "s" : ""}
            </span>
          </div>
          <div className="summary-item">
            <span className="summary-label">
              <Coins size={12} /> Coût FIFO
            </span>
            <span className="summary-value">{formatMoney(totals.cost)}</span>
            <span className="summary-detail">
              {totals.line_count} ligne{totals.line_count > 1 ? "s" : ""} de vente
            </span>
          </div>
          <div className={`summary-item tone-${tone}`}>
            <span className="summary-label">
              <TrendingUp size={12} /> Marge brute
            </span>
            <span className="summary-value">{formatMoney(totals.margin)}</span>
            <span className="summary-detail">CA HT - coût des lots sortis</span>
          </div>
          <div className="summary-item tone-info">
            <span className="summary-label">
              <Percent size={12} /> Taux de marge
            </span>
            <span className="summary-value">{formatRate(totals.margin_rate)}</span>
            <span className="summary-detail">Marge / CA HT</span>
          </div>
        </div>
      )}

      {totals && totals.uncosted_line_count > 0 && (
        <div className="info-banner">
          {totals.uncosted_line_count} ligne(s) de vente ({formatMoney(totals.uncosted_revenue)})
          n'ont pas de coût FIFO enregistré : ventes validées avant l'activation du suivi des
          marges. Leur marge est comptée comme nulle.
        </div>
      )}

      {report && report.returns.document_count > 0 && (
        <div className="info-banner">
          {report.returns.document_count} avoir(s) client sur la période pour{" "}
          {formatMoney(report.returns.revenue)} : non déduits du calcul, car le coût d'origine des
          retours n'est pas conservé.
        </div>
      )}

      {loading && report && <div className="info-banner">Mise à jour du rapport…</div>}

      {report && (
        <section className="card">
          <div className="table-toolbar">
            <span className="pagination-info">
              {report.rows.length} groupe{report.rows.length > 1 ? "s" : ""} ·{" "}
              {formatMoney(report.totals.revenue)} de CA HT
            </span>
          </div>
          <div className="table-scroll">
            <table className="stock-table">
              <thead>
                <tr>
                  <th>
                    {report.group_by === "article"
                      ? "Article"
                      : report.group_by === "partner"
                        ? "Client"
                        : report.group_by === "day"
                          ? "Jour"
                          : "Mois"}
                  </th>
                  <th className="num">Quantité</th>
                  <th className="num">CA HT</th>
                  <th className="num">Coût FIFO</th>
                  <th className="num">Marge</th>
                  <th className="num">Taux</th>
                  <th className="num">Ventes</th>
                </tr>
              </thead>
              <tbody>
                {report.rows.map((row) => (
                  <tr key={row.key} className={row.margin < 0 ? "row-out" : undefined}>
                    <td className="cell-strong">{formatGroupLabel(row.label, report.group_by)}</td>
                    <td className="num">{formatQuantity(row.quantity_base)}</td>
                    <td className="num">{formatMoney(row.revenue)}</td>
                    <td className="num">{formatMoney(row.cost)}</td>
                    <td className={`num money-${row.margin >= 0 ? "ok" : "danger"}`}>
                      {formatMoney(row.margin)}
                    </td>
                    <td className="num">{formatRate(row.margin_rate)}</td>
                    <td className="num">{row.document_count}</td>
                  </tr>
                ))}
                {report.rows.length === 0 && (
                  <tr>
                    <td colSpan={7} className="empty">
                      Aucune vente validée sur cette période.
                    </td>
                  </tr>
                )}
              </tbody>
              {report.rows.length > 0 && (
                <tfoot>
                  <tr>
                    <td className="cell-strong">Total</td>
                    <td className="num">{formatQuantity(report.totals.quantity_base)}</td>
                    <td className="num">{formatMoney(report.totals.revenue)}</td>
                    <td className="num">{formatMoney(report.totals.cost)}</td>
                    <td className={`num money-${report.totals.margin >= 0 ? "ok" : "danger"}`}>
                      {formatMoney(report.totals.margin)}
                    </td>
                    <td className="num">{formatRate(report.totals.margin_rate)}</td>
                    <td className="num">{report.totals.document_count}</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
