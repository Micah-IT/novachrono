import { useCallback, useEffect, useMemo, useState } from "react";
import { Download, RefreshCw } from "lucide-react";
import type { AuditLogEntry } from "@shared/types";
import { api } from "../api";
import { errorMessage } from "../errors";
import { downloadCsv } from "../utils/csv";

const ACTION_LABELS: Record<string, string> = {
  create: "Création",
  update: "Modification",
  remove: "Suppression",
  validate: "Validation",
  cancel: "Annulation",
  start: "Démarrage",
  update_lines: "Saisie inventaire",
  receive: "Entrée stock",
  issue: "Sortie stock",
  transfer: "Transfert",
  run_service: "Service",
  set_price: "Prix de lot",
  clear_price: "Prix de lot retiré",
  add_payment: "Paiement",
  remove_payment: "Paiement supprimé",
};

const ACTION_TONE: Record<string, string> = {
  create: "info",
  update: "neutral",
  remove: "out",
  validate: "ok",
  cancel: "out",
  start: "info",
  update_lines: "neutral",
  receive: "ok",
  issue: "low",
  transfer: "info",
  run_service: "low",
  set_price: "info",
  clear_price: "low",
  add_payment: "ok",
  remove_payment: "out",
};

const ENTITY_LABELS: Record<string, string> = {
  articles: "Article",
  article_packaging: "Conditionnement",
  article_consumptions: "Consommation",
  article_categories: "Catégorie",
  units: "Unité",
  packaging: "Type de conditionnement",
  stock_locations: "Emplacement",
  stock_movement: "Mouvement de stock",
  lot_sale_price: "Prix de lot",
  inventory_session: "Inventaire",
  trade_document: "Document commercial",
  trade_payment: "Paiement",
  partners: "Tiers",
};

function formatTimestamp(value: string): string {
  const date = new Date(`${value.replace(" ", "T")}Z`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("fr-FR");
}

export default function AuditPage() {
  const [entries, setEntries] = useState<AuditLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  const load = useCallback(async () => {
    setEntries(await api.audit.list(500));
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

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return entries;
    return entries.filter((entry) =>
      [
        entry.summary,
        entry.action,
        ACTION_LABELS[entry.action] ?? "",
        entry.entity,
        ENTITY_LABELS[entry.entity] ?? "",
        entry.entity_id ?? "",
        entry.actor,
      ]
        .join(" ")
        .toLowerCase()
        .includes(query),
    );
  }, [entries, search]);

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
    <div className="stock-page">
      <div className="page-header">
        <div className="page-heading">
          <h1>Journal d'audit</h1>
          <p>Créations, modifications, validations, annulations et paiements</p>
        </div>
        <div className="page-spacer" />
        <input
          className="search-input"
          type="search"
          placeholder="Rechercher une action, une entité..."
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <button
          type="button"
          className="secondary"
          disabled={filtered.length === 0}
          onClick={() =>
            downloadCsv(
              `journal-audit-${new Date().toISOString().slice(0, 10)}.csv`,
              ["Date", "Action", "Entité", "ID", "Résumé", "Acteur"],
              filtered.map((e) => [
                formatTimestamp(e.occurred_at),
                ACTION_LABELS[e.action] ?? e.action,
                ENTITY_LABELS[e.entity] ?? e.entity,
                e.entity_id ?? "",
                e.summary,
                e.actor,
              ]),
            )
          }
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
      <div className="info-banner">
        Le journal affiche les 500 dernières opérations. Les détails techniques restent stockés en
        base pour investigation.
      </div>

      <div className="card">
        <div className="table-scroll">
          <table className="stock-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Action</th>
                <th>Entité</th>
                <th>Résumé</th>
                <th>Acteur</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((entry) => (
                <tr key={entry.id}>
                  <td>{formatTimestamp(entry.occurred_at)}</td>
                  <td>
                    <span className={`stock-badge ${ACTION_TONE[entry.action] ?? "neutral"}`}>
                      {ACTION_LABELS[entry.action] ?? entry.action}
                    </span>
                  </td>
                  <td>
                    {ENTITY_LABELS[entry.entity] ?? entry.entity}
                    {entry.entity_id ? ` #${entry.entity_id}` : ""}
                  </td>
                  <td>{entry.summary}</td>
                  <td>{entry.actor}</td>
                </tr>
              ))}
              {!loading && filtered.length === 0 && (
                <tr>
                  <td className="empty" colSpan={5}>
                    Aucune opération enregistrée.
                  </td>
                </tr>
              )}
              {loading && filtered.length === 0 && (
                <tr>
                  <td className="empty" colSpan={5}>
                    Chargement…
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
