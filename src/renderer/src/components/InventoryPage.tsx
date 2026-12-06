import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Download,
  Play,
  Plus,
  Trash2,
  XCircle,
} from "lucide-react";
import type { InventoryLineView, InventorySessionView, StockLocation } from "@shared/types";
import { api } from "../api";
import { useAuth } from "../auth";
import { errorMessage } from "../errors";
import { downloadCsv } from "../utils/csv";
import { Modal } from "./Modal";

const quantityFormatter = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 3 });
function fmtQty(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  return quantityFormatter.format(Number(value) || 0);
}
function fmtDate(value: string | null | undefined): string {
  if (!value) return "—";
  const normalized = value.includes("T") ? value : `${value.replace(" ", "T")}Z`;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("fr-FR");
}

const STATUS_LABEL: Record<InventorySessionView["status"], string> = {
  draft: "Brouillon",
  in_progress: "En cours",
  validated: "Validée",
  cancelled: "Annulée",
};

const PAGE_SIZES = [10, 25, 50];
type SortDir = "asc" | "desc";
type SessionSortKey =
  "reference" | "location" | "status" | "date" | "lines" | "counted" | "discrepancies";
type LineSortKey = "article" | "lot" | "expected" | "counted" | "delta" | "note";

function toggleSort<T extends string>(
  current: { key: T; dir: SortDir } | null,
  key: T,
): { key: T; dir: SortDir } | null {
  if (!current || current.key !== key) return { key, dir: "asc" };
  if (current.dir === "asc") return { key, dir: "desc" };
  return null;
}
function sortMark<T extends string>(current: { key: T; dir: SortDir } | null, key: T): string {
  if (!current || current.key !== key) return "↕";
  return current.dir === "asc" ? "↑" : "↓";
}
function compareValues(a: string | number, b: string | number): number {
  return typeof a === "number" && typeof b === "number"
    ? a - b
    : String(a).localeCompare(String(b), "fr");
}

export default function InventoryPage() {
  const { can } = useAuth();
  const canManage = can("inventory.manage");
  const [sessions, setSessions] = useState<InventorySessionView[]>([]);
  const [locations, setLocations] = useState<StockLocation[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<{
    session: InventorySessionView;
    lines: InventoryLineView[];
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [draftCounts, setDraftCounts] = useState<Record<number, string>>({});
  const [draftNotes, setDraftNotes] = useState<Record<number, string>>({});
  const [onlyDiff, setOnlyDiff] = useState(false);

  const [sessionSearch, setSessionSearch] = useState("");
  const [sessionSort, setSessionSort] = useState<{ key: SessionSortKey; dir: SortDir } | null>({
    key: "date",
    dir: "desc",
  });
  const [sessionPage, setSessionPage] = useState(1);
  const [sessionPageSize, setSessionPageSize] = useState(10);

  const [lineSearch, setLineSearch] = useState("");
  const [lineSort, setLineSort] = useState<{ key: LineSortKey; dir: SortDir } | null>({
    key: "article",
    dir: "asc",
  });
  const [linePage, setLinePage] = useState(1);
  const [linePageSize, setLinePageSize] = useState(10);

  const loadSessions = useCallback(async () => {
    const [rows, locs] = await Promise.all([api.inventory.sessions(), api.stockLocations.list()]);
    setSessions(rows);
    setLocations(locs);
  }, []);

  const loadDetail = useCallback(async (id: number) => {
    const data = await api.inventory.get(id);
    setDetail(data);
    const counts: Record<number, string> = {};
    const notes: Record<number, string> = {};
    for (const line of data.lines) {
      counts[line.id] = line.counted_base === null ? "" : String(line.counted_base);
      notes[line.id] = line.note ?? "";
    }
    setDraftCounts(counts);
    setDraftNotes(notes);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void loadSessions()
      .catch((reason: unknown) => {
        if (!cancelled) setError(errorMessage(reason));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [loadSessions]);

  useEffect(() => {
    if (selectedId === null) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    void loadDetail(selectedId).catch((reason: unknown) => {
      if (!cancelled) setError(errorMessage(reason));
    });
    return () => {
      cancelled = true;
    };
  }, [selectedId, loadDetail]);

  useEffect(() => {
    setSessionPage(1);
  }, [sessionSearch, sessionPageSize]);
  useEffect(() => {
    setLinePage(1);
    setLineSearch("");
    setLineSort({ key: "article", dir: "asc" });
  }, [selectedId]);
  useEffect(() => {
    setLinePage(1);
  }, [lineSearch, linePageSize, onlyDiff]);

  async function refresh(id = selectedId) {
    await loadSessions();
    if (id !== null) await loadDetail(id);
  }

  async function createSession(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const locationId = Number(form.get("location_id"));
    const scope = form.get("scope") === "partial" ? "partial" : "full";
    const note = String(form.get("note") ?? "").trim() || null;
    if (!locationId) return;
    setBusy(true);
    setError("");
    try {
      const session = await api.inventory.create({ location_id: locationId, scope, note });
      setShowCreate(false);
      await loadSessions();
      setSelectedId(session.id);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  async function startSession(id: number) {
    setBusy(true);
    setError("");
    try {
      await api.inventory.start(id);
      await refresh(id);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  async function saveLines() {
    if (!detail) return;
    setBusy(true);
    setError("");
    try {
      const lines = detail.lines.map((line) => {
        const raw = (draftCounts[line.id] ?? "").trim();
        const counted_base = raw === "" ? null : Number(raw.replace(",", "."));
        if (counted_base !== null && (!Number.isFinite(counted_base) || counted_base < 0)) {
          throw new Error(`Quantité invalide pour ${line.article_name}`);
        }
        return { id: line.id, counted_base, note: (draftNotes[line.id] ?? "").trim() || null };
      });
      await api.inventory.updateLines(detail.session.id, lines);
      await refresh(detail.session.id);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  async function validateSession(id: number) {
    if (!window.confirm("Valider cet inventaire ? Les ajustements de stock seront appliqués."))
      return;
    setBusy(true);
    setError("");
    try {
      await saveLinesQuiet(id);
      await api.inventory.validate(id);
      await refresh(id);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  async function saveLinesQuiet(sessionId: number) {
    if (!detail || detail.session.id !== sessionId) return;
    const lines = detail.lines.map((line) => {
      const raw = (draftCounts[line.id] ?? "").trim();
      const counted_base = raw === "" ? null : Number(raw.replace(",", "."));
      return { id: line.id, counted_base, note: (draftNotes[line.id] ?? "").trim() || null };
    });
    await api.inventory.updateLines(sessionId, lines);
  }

  async function cancelSession(id: number) {
    if (!window.confirm("Annuler cette session d'inventaire ?")) return;
    setBusy(true);
    setError("");
    try {
      await api.inventory.cancel(id);
      await refresh(id);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  async function removeSession(id: number) {
    if (!window.confirm("Supprimer cette session d'inventaire ?")) return;
    setBusy(true);
    setError("");
    try {
      await api.inventory.remove(id);
      if (selectedId === id) setSelectedId(null);
      await loadSessions();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  function countedValue(line: InventoryLineView): number | null {
    const raw = (draftCounts[line.id] ?? "").trim();
    if (raw === "") return null;
    const counted = Number(raw.replace(",", "."));
    return Number.isFinite(counted) ? counted : null;
  }

  function deltaValue(line: InventoryLineView): number | null {
    const counted = countedValue(line);
    return counted === null ? null : counted - line.expected_base;
  }

  const filteredSessions = useMemo(() => {
    const query = sessionSearch.trim().toLowerCase();
    const rows = query
      ? sessions.filter((session) =>
          [
            session.reference,
            session.location_name,
            STATUS_LABEL[session.status],
            session.note ?? "",
          ]
            .join(" ")
            .toLowerCase()
            .includes(query),
        )
      : [...sessions];
    if (sessionSort) {
      rows.sort((a, b) => {
        let av: string | number = "";
        let bv: string | number = "";
        switch (sessionSort.key) {
          case "reference":
            av = a.reference;
            bv = b.reference;
            break;
          case "location":
            av = a.location_name;
            bv = b.location_name;
            break;
          case "status":
            av = a.status;
            bv = b.status;
            break;
          case "date":
            av = a.created_at;
            bv = b.created_at;
            break;
          case "lines":
            av = a.line_count;
            bv = b.line_count;
            break;
          case "counted":
            av = a.counted_count;
            bv = b.counted_count;
            break;
          case "discrepancies":
            av = a.discrepancy_count;
            bv = b.discrepancy_count;
            break;
        }
        const cmp = compareValues(av, bv);
        return sessionSort.dir === "asc" ? cmp : -cmp;
      });
    }
    return rows;
  }, [sessions, sessionSearch, sessionSort]);

  const sessionPageCount = Math.max(1, Math.ceil(filteredSessions.length / sessionPageSize));
  const safeSessionPage = Math.min(sessionPage, sessionPageCount);
  const sessionStart = (safeSessionPage - 1) * sessionPageSize;
  const visibleSessions = filteredSessions.slice(sessionStart, sessionStart + sessionPageSize);

  const filteredLines = useMemo(() => {
    if (!detail) return [];
    const query = lineSearch.trim().toLowerCase();
    const rows = detail.lines.filter((line) => {
      if (onlyDiff) {
        const raw = (draftCounts[line.id] ?? "").trim();
        if (raw !== "") {
          const counted = Number(raw.replace(",", "."));
          if (Number.isFinite(counted) && Math.abs(counted - line.expected_base) <= 1e-9)
            return false;
        }
      }
      if (!query) return true;
      return [
        line.article_name,
        line.unit_name ?? "",
        line.lot_reference ?? "",
        line.expected_base,
        draftCounts[line.id] ?? line.counted_base ?? "",
        draftNotes[line.id] ?? line.note ?? "",
      ]
        .join(" ")
        .toLowerCase()
        .includes(query);
    });
    if (lineSort) {
      rows.sort((a, b) => {
        let av: string | number = "";
        let bv: string | number = "";
        switch (lineSort.key) {
          case "article":
            av = a.article_name;
            bv = b.article_name;
            break;
          case "lot":
            av = a.lot_reference ?? "";
            bv = b.lot_reference ?? "";
            break;
          case "expected":
            av = a.expected_base;
            bv = b.expected_base;
            break;
          case "counted":
            av = countedValue(a) ?? -Infinity;
            bv = countedValue(b) ?? -Infinity;
            break;
          case "delta":
            av = deltaValue(a) ?? -Infinity;
            bv = deltaValue(b) ?? -Infinity;
            break;
          case "note":
            av = draftNotes[a.id] ?? a.note ?? "";
            bv = draftNotes[b.id] ?? b.note ?? "";
            break;
        }
        const cmp = compareValues(av, bv);
        return lineSort.dir === "asc" ? cmp : -cmp;
      });
    }
    return rows;
  }, [detail, onlyDiff, draftCounts, draftNotes, lineSearch, lineSort]);

  const linePageCount = Math.max(1, Math.ceil(filteredLines.length / linePageSize));
  const safeLinePage = Math.min(linePage, linePageCount);
  const lineStart = (safeLinePage - 1) * linePageSize;
  const visibleLines = filteredLines.slice(lineStart, lineStart + linePageSize);

  const selected = detail?.session;

  const sessionStats = useMemo(() => {
    const open = sessions.filter(
      (session) => session.status === "draft" || session.status === "in_progress",
    ).length;
    const validated = sessions.filter((session) => session.status === "validated").length;
    const discrepancies = sessions.reduce((sum, session) => sum + session.discrepancy_count, 0);
    return { total: sessions.length, open, validated, discrepancies };
  }, [sessions]);

  return (
    <div className="stock-page">
      <div className="page-header">
        <div className="page-heading">
          <h1>Inventaire</h1>
          <p>Comptage physique, écarts et ajustements FIFO</p>
        </div>
        <div className="page-spacer" />
        {canManage && (
          <button
            type="button"
            className="primary with-icon"
            onClick={() => setShowCreate(true)}
            disabled={locations.length === 0}
          >
            <Plus size={16} /> Nouvelle session
          </button>
        )}
      </div>

      {error && <div className="error-banner">{error}</div>}
      {locations.length === 0 && (
        <div className="info-banner">
          Créez d'abord un emplacement dans <strong>Emplacements</strong>.
        </div>
      )}

      <div className="summary-strip">
        <div className="summary-item tone-info">
          <span className="summary-label">Sessions</span>
          <span className="summary-value">{sessionStats.total}</span>
          <span className="summary-detail">Inventaires enregistrés</span>
        </div>
        <div className={`summary-item ${sessionStats.open > 0 ? "tone-warn" : ""}`}>
          <span className="summary-label">En cours</span>
          <span className="summary-value">{sessionStats.open}</span>
          <span className="summary-detail">Brouillons et comptages ouverts</span>
        </div>
        <div className="summary-item tone-success">
          <span className="summary-label">Validées</span>
          <span className="summary-value">{sessionStats.validated}</span>
          <span className="summary-detail">Stock ajusté après comptage</span>
        </div>
        <div
          className={`summary-item ${
            sessionStats.discrepancies > 0 ? "tone-danger" : "tone-success"
          }`}
        >
          <span className="summary-label">Écarts cumulés</span>
          <span className="summary-value">{sessionStats.discrepancies}</span>
          <span className="summary-detail">Lignes comptées différentes du théorique</span>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="table-toolbar">
          <input
            className="search-input"
            type="search"
            placeholder="Rechercher une session..."
            value={sessionSearch}
            onChange={(event) => setSessionSearch(event.target.value)}
          />
          <span className="pagination-info">
            {filteredSessions.length} session{filteredSessions.length > 1 ? "s" : ""}
          </span>
        </div>
        <div className="table-scroll">
          <table className="stock-table">
            <thead>
              <tr>
                <th
                  className="sortable"
                  onClick={() => setSessionSort(toggleSort(sessionSort, "reference"))}
                >
                  Référence <span className="sort-mark">{sortMark(sessionSort, "reference")}</span>
                </th>
                <th
                  className="sortable"
                  onClick={() => setSessionSort(toggleSort(sessionSort, "location"))}
                >
                  Emplacement <span className="sort-mark">{sortMark(sessionSort, "location")}</span>
                </th>
                <th
                  className="sortable"
                  onClick={() => setSessionSort(toggleSort(sessionSort, "status"))}
                >
                  Statut <span className="sort-mark">{sortMark(sessionSort, "status")}</span>
                </th>
                <th
                  className="sortable"
                  onClick={() => setSessionSort(toggleSort(sessionSort, "date"))}
                >
                  Date <span className="sort-mark">{sortMark(sessionSort, "date")}</span>
                </th>
                <th
                  className="num sortable"
                  onClick={() => setSessionSort(toggleSort(sessionSort, "lines"))}
                >
                  Lignes <span className="sort-mark">{sortMark(sessionSort, "lines")}</span>
                </th>
                <th
                  className="num sortable"
                  onClick={() => setSessionSort(toggleSort(sessionSort, "counted"))}
                >
                  Comptées <span className="sort-mark">{sortMark(sessionSort, "counted")}</span>
                </th>
                <th
                  className="num sortable"
                  onClick={() => setSessionSort(toggleSort(sessionSort, "discrepancies"))}
                >
                  Écarts <span className="sort-mark">{sortMark(sessionSort, "discrepancies")}</span>
                </th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {visibleSessions.map((session) => (
                <tr
                  key={session.id}
                  className={selectedId === session.id ? "row-selected" : undefined}
                >
                  <td>
                    <button
                      type="button"
                      className="link-button"
                      onClick={() => setSelectedId(session.id)}
                    >
                      {session.reference}
                    </button>
                  </td>
                  <td>{session.location_name}</td>
                  <td>
                    <span
                      className={`stock-badge ${session.status === "validated" ? "ok" : session.status === "cancelled" ? "out" : session.status === "in_progress" ? "low" : ""}`}
                    >
                      {STATUS_LABEL[session.status]}
                    </span>
                  </td>
                  <td>{fmtDate(session.created_at)}</td>
                  <td className="num">{session.line_count}</td>
                  <td className="num">{session.counted_count}</td>
                  <td className="num">{session.discrepancy_count}</td>
                  <td className="actions">
                    {canManage && (
                      <div className="row-actions">
                        {session.status !== "validated" && (
                          <button
                            type="button"
                            className="icon-action danger"
                            title="Supprimer"
                            aria-label="Supprimer"
                            disabled={busy}
                            onClick={() => void removeSession(session.id)}
                          >
                            <Trash2 size={16} />
                          </button>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {visibleSessions.length === 0 && (
                <tr>
                  <td className="empty" colSpan={8}>
                    {loading
                      ? "Chargement..."
                      : sessionSearch.trim()
                        ? "Aucune session ne correspond à la recherche"
                        : "Aucune session d'inventaire"}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="table-footer">
          <span className="pagination-info">
            {filteredSessions.length === 0
              ? "0"
              : `${sessionStart + 1}–${Math.min(sessionStart + sessionPageSize, filteredSessions.length)}`}{" "}
            sur {filteredSessions.length}
          </span>
          <div className="pagination-controls">
            <label className="page-size">
              <span>Par page</span>
              <select
                value={sessionPageSize}
                onChange={(event) => setSessionPageSize(Number(event.target.value))}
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
              disabled={safeSessionPage <= 1}
              onClick={() => setSessionPage(safeSessionPage - 1)}
            >
              <ChevronLeft size={16} />
            </button>
            <span className="pagination-info">
              Page {safeSessionPage} / {sessionPageCount}
            </span>
            <button
              type="button"
              className="page-btn"
              disabled={safeSessionPage >= sessionPageCount}
              onClick={() => setSessionPage(safeSessionPage + 1)}
            >
              <ChevronRight size={16} />
            </button>
          </div>
        </div>
      </div>

      {selected && detail && (
        <Modal
          title={`${selected.reference} — ${selected.location_name}`}
          onClose={() => setSelectedId(null)}
          wide
        >
          <div className="modal-content">
            <div className="page-header" style={{ padding: "16px 16px 0" }}>
              <div className="page-heading">
                <p style={{ margin: 0 }}>
                  {STATUS_LABEL[selected.status]} ·{" "}
                  {selected.scope === "full" ? "Complet" : "Partiel"} ·{" "}
                  {fmtDate(selected.created_at)}
                </p>
              </div>
              <div className="page-spacer" />
              <label className="page-size" style={{ marginRight: 8 }}>
                <input
                  type="checkbox"
                  checked={onlyDiff}
                  onChange={(e) => setOnlyDiff(e.target.checked)}
                />{" "}
                Écarts / non comptés
              </label>
              <button
                type="button"
                className="secondary with-icon"
                disabled={busy || filteredLines.length === 0}
                onClick={() =>
                  downloadCsv(
                    `inventaire-${selected.reference}.csv`,
                    ["Article", "Lot", "Attendu", "Compté", "Écart", "Note"],
                    filteredLines.map((line) => [
                      line.article_name,
                      line.lot_reference ?? "",
                      line.expected_base,
                      line.counted_base ?? "",
                      (line.counted_base ?? 0) - line.expected_base,
                      line.note ?? "",
                    ]),
                  )
                }
              >
                <Download size={16} /> CSV
              </button>
              {canManage && selected.status === "draft" && (
                <button
                  type="button"
                  className="secondary with-icon"
                  disabled={busy}
                  onClick={() => void startSession(selected.id)}
                >
                  <Play size={16} /> Démarrer
                </button>
              )}
              {canManage && selected.status === "in_progress" && (
                <>
                  <button
                    type="button"
                    className="secondary with-icon"
                    disabled={busy}
                    onClick={() => void saveLines()}
                  >
                    <ClipboardList size={16} /> Enregistrer
                  </button>
                  <button
                    type="button"
                    className="primary with-icon"
                    disabled={busy}
                    onClick={() => void validateSession(selected.id)}
                  >
                    <CheckCircle2 size={16} /> Valider
                  </button>
                  <button
                    type="button"
                    className="secondary with-icon"
                    disabled={busy}
                    onClick={() => void cancelSession(selected.id)}
                  >
                    <XCircle size={16} /> Annuler
                  </button>
                </>
              )}
            </div>
            <div className="table-toolbar">
              <input
                className="search-input"
                type="search"
                placeholder="Rechercher un article, un lot..."
                value={lineSearch}
                onChange={(event) => setLineSearch(event.target.value)}
              />
              <span className="pagination-info">
                {filteredLines.length} ligne{filteredLines.length > 1 ? "s" : ""}
              </span>
            </div>
            <div className="table-scroll">
              <table className="stock-table">
                <thead>
                  <tr>
                    <th
                      className="sortable"
                      onClick={() => setLineSort(toggleSort(lineSort, "article"))}
                    >
                      Article <span className="sort-mark">{sortMark(lineSort, "article")}</span>
                    </th>
                    <th
                      className="sortable"
                      onClick={() => setLineSort(toggleSort(lineSort, "lot"))}
                    >
                      Lot <span className="sort-mark">{sortMark(lineSort, "lot")}</span>
                    </th>
                    <th
                      className="num sortable"
                      onClick={() => setLineSort(toggleSort(lineSort, "expected"))}
                    >
                      Théorique <span className="sort-mark">{sortMark(lineSort, "expected")}</span>
                    </th>
                    <th
                      className="num sortable"
                      onClick={() => setLineSort(toggleSort(lineSort, "counted"))}
                    >
                      Compté <span className="sort-mark">{sortMark(lineSort, "counted")}</span>
                    </th>
                    <th
                      className="num sortable"
                      onClick={() => setLineSort(toggleSort(lineSort, "delta"))}
                    >
                      Écart <span className="sort-mark">{sortMark(lineSort, "delta")}</span>
                    </th>
                    <th
                      className="sortable"
                      onClick={() => setLineSort(toggleSort(lineSort, "note"))}
                    >
                      Note <span className="sort-mark">{sortMark(lineSort, "note")}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {visibleLines.map((line) => {
                    const raw = draftCounts[line.id] ?? "";
                    const counted = raw.trim() === "" ? null : Number(raw.replace(",", "."));
                    const delta =
                      counted === null || !Number.isFinite(counted)
                        ? null
                        : counted - line.expected_base;
                    const deltaClass = delta === null ? "" : Math.abs(delta) < 1e-9 ? "ok" : "bad";
                    return (
                      <tr key={line.id}>
                        <td title={line.article_name}>
                          <span className="cell-strong">{line.article_name}</span>
                          {line.unit_name ? <small> ({line.unit_name})</small> : null}
                        </td>
                        <td>
                          <span className={`lot-ref${line.lot_reference ? "" : " is-empty"}`}>
                            {line.lot_reference ?? "Sans référence"}
                          </span>
                        </td>
                        <td className="num">{fmtQty(line.expected_base)}</td>
                        <td className="num">
                          {canManage && selected.status === "in_progress" ? (
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={raw}
                              style={{ width: 110, textAlign: "right" }}
                              onChange={(e) =>
                                setDraftCounts((current) => ({
                                  ...current,
                                  [line.id]: e.target.value,
                                }))
                              }
                            />
                          ) : (
                            fmtQty(line.counted_base)
                          )}
                        </td>
                        <td className={`num ${deltaClass}`}>
                          {delta === null ? (
                            "—"
                          ) : Math.abs(delta) < 1e-9 ? (
                            <span className="muted">0</span>
                          ) : (
                            <span className={`stock-badge ${delta > 0 ? "info" : "out"}`}>
                              {delta > 0 ? `+${fmtQty(delta)}` : fmtQty(delta)}
                            </span>
                          )}
                        </td>
                        <td>
                          {canManage && selected.status === "in_progress" ? (
                            <input
                              type="text"
                              value={draftNotes[line.id] ?? ""}
                              onChange={(e) =>
                                setDraftNotes((current) => ({
                                  ...current,
                                  [line.id]: e.target.value,
                                }))
                              }
                            />
                          ) : (
                            (line.note ?? "—")
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {visibleLines.length === 0 && (
                    <tr>
                      <td className="empty" colSpan={6}>
                        {lineSearch.trim()
                          ? "Aucune ligne ne correspond à la recherche"
                          : "Aucune ligne"}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="table-footer">
              <span className="pagination-info">
                {filteredLines.length === 0
                  ? "0"
                  : `${lineStart + 1}–${Math.min(lineStart + linePageSize, filteredLines.length)}`}{" "}
                sur {filteredLines.length}
              </span>
              <div className="pagination-controls">
                <label className="page-size">
                  <span>Par page</span>
                  <select
                    value={linePageSize}
                    onChange={(event) => setLinePageSize(Number(event.target.value))}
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
                  disabled={safeLinePage <= 1}
                  onClick={() => setLinePage(safeLinePage - 1)}
                >
                  <ChevronLeft size={16} />
                </button>
                <span className="pagination-info">
                  Page {safeLinePage} / {linePageCount}
                </span>
                <button
                  type="button"
                  className="page-btn"
                  disabled={safeLinePage >= linePageCount}
                  onClick={() => setLinePage(safeLinePage + 1)}
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            </div>
          </div>
        </Modal>
      )}

      {showCreate && (
        <Modal title="Nouvelle session d'inventaire" onClose={() => setShowCreate(false)}>
          <form className="form" onSubmit={(event) => void createSession(event)}>
            <div className="form-fields">
              <label>
                <span>Emplacement *</span>
                <select name="location_id" required defaultValue={locations[0]?.id ?? ""}>
                  <option value="">—</option>
                  {locations.map((location) => (
                    <option key={location.id} value={location.id}>
                      {location.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>Portée</span>
                <select name="scope" defaultValue="full">
                  <option value="full">Complet (tous les articles stockables)</option>
                  <option value="partial">Partiel (lots en stock uniquement)</option>
                </select>
              </label>
              <label>
                <span>Note</span>
                <textarea name="note" rows={2} />
              </label>
            </div>
            <footer className="form-actions">
              <button type="button" className="secondary" onClick={() => setShowCreate(false)}>
                Annuler
              </button>
              <button type="submit" className="primary" disabled={busy}>
                Créer
              </button>
            </footer>
          </form>
        </Modal>
      )}
    </div>
  );
}
