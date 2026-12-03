import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { CheckCircle2, ClipboardList, Play, Plus, Trash2, XCircle } from "lucide-react";
import type {
  InventoryLineView,
  InventorySessionView,
  StockLocation,
} from "@shared/types";
import { api } from "../api";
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

export default function InventoryPage() {
  const [sessions, setSessions] = useState<InventorySessionView[]>([]);
  const [locations, setLocations] = useState<StockLocation[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<{ session: InventorySessionView; lines: InventoryLineView[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [draftCounts, setDraftCounts] = useState<Record<number, string>>({});
  const [draftNotes, setDraftNotes] = useState<Record<number, string>>({});
  const [onlyDiff, setOnlyDiff] = useState(false);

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
      .catch((reason: unknown) => { if (!cancelled) setError(String(reason)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [loadSessions]);

  useEffect(() => {
    if (selectedId === null) { setDetail(null); return; }
    let cancelled = false;
    void loadDetail(selectedId).catch((reason: unknown) => { if (!cancelled) setError(String(reason)); });
    return () => { cancelled = true; };
  }, [selectedId, loadDetail]);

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
    setBusy(true); setError("");
    try {
      const session = await api.inventory.create({ location_id: locationId, scope, note });
      setShowCreate(false);
      await loadSessions();
      setSelectedId(session.id);
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(false); }
  }

  async function startSession(id: number) {
    setBusy(true); setError("");
    try { await api.inventory.start(id); await refresh(id); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(false); }
  }

  async function saveLines() {
    if (!detail) return;
    setBusy(true); setError("");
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
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(false); }
  }

  async function validateSession(id: number) {
    if (!window.confirm("Valider cet inventaire ? Les ajustements de stock seront appliqués.")) return;
    setBusy(true); setError("");
    try { await saveLinesQuiet(id); await api.inventory.validate(id); await refresh(id); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(false); }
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
    setBusy(true); setError("");
    try { await api.inventory.cancel(id); await refresh(id); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(false); }
  }

  async function removeSession(id: number) {
    if (!window.confirm("Supprimer cette session d'inventaire ?")) return;
    setBusy(true); setError("");
    try {
      await api.inventory.remove(id);
      if (selectedId === id) setSelectedId(null);
      await loadSessions();
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(false); }
  }

  const visibleLines = useMemo(() => {
    if (!detail) return [];
    if (!onlyDiff) return detail.lines;
    return detail.lines.filter((line) => {
      const raw = (draftCounts[line.id] ?? "").trim();
      if (raw === "") return true;
      const counted = Number(raw.replace(",", "."));
      return !Number.isFinite(counted) || Math.abs(counted - line.expected_base) > 1e-9;
    });
  }, [detail, onlyDiff, draftCounts]);

  const selected = detail?.session;

  return (
    <div className="stock-page">
      <div className="page-header">
        <div className="page-heading">
          <h1>Inventaire</h1>
          <p>Comptage physique, écarts et ajustements FIFO</p>
        </div>
        <div className="page-spacer" />
        <button type="button" className="primary with-icon" onClick={() => setShowCreate(true)} disabled={locations.length === 0}>
          <Plus size={16} /> Nouvelle session
        </button>
      </div>

      {error && <div className="error-banner">{error}</div>}
      {locations.length === 0 && <div className="info-banner">Créez d'abord un emplacement dans <strong>Emplacements</strong>.</div>}

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="table-scroll">
          <table className="stock-table">
            <thead>
              <tr>
                <th>Référence</th><th>Emplacement</th><th>Statut</th><th>Date</th>
                <th className="num">Lignes</th><th className="num">Comptées</th><th className="num">Écarts</th><th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {sessions.map((session) => (
                <tr key={session.id} className={selectedId === session.id ? "row-selected" : undefined}>
                  <td><button type="button" className="link-button" onClick={() => setSelectedId(session.id)}>{session.reference}</button></td>
                  <td>{session.location_name}</td>
                  <td><span className={`stock-badge ${session.status === "validated" ? "ok" : session.status === "cancelled" ? "out" : session.status === "in_progress" ? "low" : ""}`}>{STATUS_LABEL[session.status]}</span></td>
                  <td>{fmtDate(session.created_at)}</td>
                  <td className="num">{session.line_count}</td>
                  <td className="num">{session.counted_count}</td>
                  <td className="num">{session.discrepancy_count}</td>
                  <td className="actions">
                    <div className="row-actions">
                      {session.status !== "validated" && (
                        <button type="button" className="icon-action danger" title="Supprimer" aria-label="Supprimer" disabled={busy} onClick={() => void removeSession(session.id)}>
                          <Trash2 size={16} />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {sessions.length === 0 && (
                <tr><td className="empty" colSpan={8}>{loading ? "Chargement..." : "Aucune session d'inventaire"}</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {selected && detail && (
        <div className="card">
          <div className="page-header" style={{ padding: "16px 16px 0" }}>
            <div className="page-heading">
              <h2 style={{ margin: 0, fontSize: 18 }}>{selected.reference} — {selected.location_name}</h2>
              <p>{STATUS_LABEL[selected.status]} · {selected.scope === "full" ? "Complet" : "Partiel"}</p>
            </div>
            <div className="page-spacer" />
            <label className="page-size" style={{ marginRight: 8 }}>
              <input type="checkbox" checked={onlyDiff} onChange={(e) => setOnlyDiff(e.target.checked)} /> Écarts / non comptés
            </label>
            {selected.status === "draft" && (
              <button type="button" className="secondary with-icon" disabled={busy} onClick={() => void startSession(selected.id)}><Play size={16} /> Démarrer</button>
            )}
            {selected.status === "in_progress" && (
              <>
                <button type="button" className="secondary with-icon" disabled={busy} onClick={() => void saveLines()}><ClipboardList size={16} /> Enregistrer</button>
                <button type="button" className="primary with-icon" disabled={busy} onClick={() => void validateSession(selected.id)}><CheckCircle2 size={16} /> Valider</button>
                <button type="button" className="secondary with-icon" disabled={busy} onClick={() => void cancelSession(selected.id)}><XCircle size={16} /> Annuler</button>
              </>
            )}
          </div>
          <div className="table-scroll">
            <table className="stock-table">
              <thead>
                <tr>
                  <th>Article</th><th>Lot</th><th className="num">Théorique</th><th className="num">Compté</th><th className="num">Écart</th><th>Note</th>
                </tr>
              </thead>
              <tbody>
                {visibleLines.map((line) => {
                  const raw = draftCounts[line.id] ?? "";
                  const counted = raw.trim() === "" ? null : Number(raw.replace(",", "."));
                  const delta = counted === null || !Number.isFinite(counted) ? null : counted - line.expected_base;
                  const deltaClass = delta === null ? "" : Math.abs(delta) < 1e-9 ? "ok" : "bad";
                  return (
                    <tr key={line.id}>
                      <td title={line.article_name}>{line.article_name}{line.unit_name ? <small> ({line.unit_name})</small> : null}</td>
                      <td>{line.lot_reference ?? "Sans référence"}</td>
                      <td className="num">{fmtQty(line.expected_base)}</td>
                      <td className="num">
                        {selected.status === "in_progress" ? (
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={raw}
                            style={{ width: 110, textAlign: "right" }}
                            onChange={(e) => setDraftCounts((current) => ({ ...current, [line.id]: e.target.value }))}
                          />
                        ) : fmtQty(line.counted_base)}
                      </td>
                      <td className={`num ${deltaClass}`}>{delta === null ? "—" : fmtQty(delta)}</td>
                      <td>
                        {selected.status === "in_progress" ? (
                          <input
                            type="text"
                            value={draftNotes[line.id] ?? ""}
                            onChange={(e) => setDraftNotes((current) => ({ ...current, [line.id]: e.target.value }))}
                          />
                        ) : (line.note ?? "—")}
                      </td>
                    </tr>
                  );
                })}
                {visibleLines.length === 0 && <tr><td className="empty" colSpan={6}>Aucune ligne</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {showCreate && (
        <Modal title="Nouvelle session d'inventaire" onClose={() => setShowCreate(false)}>
          <form className="form" onSubmit={(event) => void createSession(event)}>
            <div className="form-fields">
              <label><span>Emplacement *</span>
                <select name="location_id" required defaultValue={locations[0]?.id ?? ""}>
                  <option value="">—</option>
                  {locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}
                </select>
              </label>
              <label><span>Portée</span>
                <select name="scope" defaultValue="full">
                  <option value="full">Complet (tous les articles stockables)</option>
                  <option value="partial">Partiel (lots en stock uniquement)</option>
                </select>
              </label>
              <label><span>Note</span><textarea name="note" rows={2} /></label>
            </div>
            <footer className="form-actions">
              <button type="button" className="secondary" onClick={() => setShowCreate(false)}>Annuler</button>
              <button type="submit" className="primary" disabled={busy}>Créer</button>
            </footer>
          </form>
        </Modal>
      )}
    </div>
  );
}
