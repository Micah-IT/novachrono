import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { CheckCircle2, Pencil, Plus, Trash2, XCircle } from "lucide-react";
import type {
  Article,
  ArticlePackaging,
  Partner,
  StockLocation,
  TradeDocumentView,
  TradeKind,
  TradeLineView,
} from "@shared/types";
import { api } from "../api";
import { Modal } from "./Modal";

const money = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qtyFmt = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 3 });
const fmtMoney = (v: number) => `${money.format(v || 0)} Ar`;
const fmtQty = (v: number) => qtyFmt.format(v || 0);
const fmtDate = (v: string) => {
  const d = new Date(v.includes("T") ? v : `${v}T00:00:00`);
  return Number.isNaN(d.getTime()) ? v : d.toLocaleDateString("fr-FR");
};

const STATUS: Record<string, string> = { draft: "Brouillon", validated: "Validé", cancelled: "Annulé" };

interface DraftLine {
  article_id: string;
  packaging_id: string;
  quantity: string;
  unit_price: string;
  note: string;
}

function emptyLine(): DraftLine {
  return { article_id: "", packaging_id: "", quantity: "1", unit_price: "0", note: "" };
}

export default function TradePage({ kind }: { kind: TradeKind }) {
  const isPurchase = kind === "purchase";
  const title = isPurchase ? "Achats" : "Ventes";
  const singular = isPurchase ? "achat" : "vente";
  const partnerLabel = isPurchase ? "Fournisseur" : "Client";

  const [docs, setDocs] = useState<TradeDocumentView[]>([]);
  const [partners, setPartners] = useState<Partner[]>([]);
  const [locations, setLocations] = useState<StockLocation[]>([]);
  const [articles, setArticles] = useState<Article[]>([]);
  const [packagings, setPackagings] = useState<ArticlePackaging[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<{ document: TradeDocumentView; lines: TradeLineView[] } | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<TradeDocumentView | null>(null);

  const [partnerId, setPartnerId] = useState("");
  const [locationId, setLocationId] = useState("");
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [note, setNote] = useState("");
  const [lines, setLines] = useState<DraftLine[]>([emptyLine()]);

  const load = useCallback(async () => {
    const [d, p, l, a, pk] = await Promise.all([
      api.trade.documents(kind),
      api.partners.list(),
      api.stockLocations.list(),
      api.articles.list(),
      api.articlePackaging.list(),
    ]);
    setDocs(d); setPartners(p); setLocations(l); setArticles(a); setPackagings(pk);
  }, [kind]);

  const loadDetail = useCallback(async (id: number) => {
    setDetail(await api.trade.get(id));
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void load().catch((r: unknown) => { if (!cancelled) setError(String(r)); }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [load]);

  useEffect(() => {
    if (selectedId === null) { setDetail(null); return; }
    let cancelled = false;
    void loadDetail(selectedId).catch((r: unknown) => { if (!cancelled) setError(String(r)); });
    return () => { cancelled = true; };
  }, [selectedId, loadDetail]);

  const stockableArticles = useMemo(() => articles.filter((a) => a.stockable === 1), [articles]);
  const filteredPartners = useMemo(
    () => partners.filter((p) => isPurchase ? p.kind !== "customer" : p.kind !== "supplier"),
    [partners, isPurchase],
  );

  function openCreate() {
    setEditing(null);
    setPartnerId(filteredPartners[0] ? String(filteredPartners[0].id) : "");
    setLocationId(locations[0] ? String(locations[0].id) : "");
    setDate(new Date().toISOString().slice(0, 10));
    setNote("");
    setLines([emptyLine()]);
    setShowForm(true);
  }

  function openEdit(doc: TradeDocumentView, docLines: TradeLineView[]) {
    setEditing(doc);
    setPartnerId(String(doc.partner_id));
    setLocationId(String(doc.location_id));
    setDate(doc.date);
    setNote(doc.note ?? "");
    setLines(docLines.map((l) => ({
      article_id: String(l.article_id),
      packaging_id: l.packaging_id ? String(l.packaging_id) : "",
      quantity: String(l.quantity),
      unit_price: String(l.unit_price),
      note: l.note ?? "",
    })));
    setShowForm(true);
  }

  async function refresh(id = selectedId) {
    await load();
    if (id !== null) await loadDetail(id).catch(() => setSelectedId(null));
  }

  function updateLine(index: number, patch: Partial<DraftLine>) {
    setLines((current) => current.map((line, i) => i === index ? { ...line, ...patch } : line));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError("");
    try {
      if (!partnerId) throw new Error(`Choisissez un ${partnerLabel.toLowerCase()}.`);
      if (!locationId) throw new Error("Choisissez un emplacement.");
      const payloadLines = lines.map((line) => {
        if (!line.article_id) throw new Error("Chaque ligne doit avoir un article.");
        const quantity = Number(line.quantity.replace(",", "."));
        const unit_price = Number(line.unit_price.replace(",", "."));
        if (!Number.isFinite(quantity) || quantity <= 0) throw new Error("Quantité invalide.");
        if (!Number.isFinite(unit_price) || unit_price < 0) throw new Error("Prix unitaire invalide.");
        return {
          article_id: Number(line.article_id),
          packaging_id: line.packaging_id ? Number(line.packaging_id) : null,
          quantity,
          unit_price,
          note: line.note.trim() || null,
        };
      });
      const payload = {
        kind,
        partner_id: Number(partnerId),
        location_id: Number(locationId),
        date,
        note: note.trim() || null,
        lines: payloadLines,
      };
      if (editing) await api.trade.update(editing.id, payload);
      else {
        const created = await api.trade.create(payload);
        setSelectedId(created.id);
      }
      setShowForm(false);
      await refresh(editing?.id ?? selectedId);
    } catch (r) { setError(r instanceof Error ? r.message : String(r)); }
    finally { setBusy(false); }
  }

  async function validateDoc(id: number) {
    if (!window.confirm(`Valider ce ${singular} ? Le stock sera mis à jour.`)) return;
    setBusy(true); setError("");
    try { await api.trade.validate(id); await refresh(id); }
    catch (r) { setError(r instanceof Error ? r.message : String(r)); }
    finally { setBusy(false); }
  }
  async function cancelDoc(id: number) {
    if (!window.confirm(`Annuler ce ${singular} ?`)) return;
    setBusy(true); setError("");
    try { await api.trade.cancel(id); await refresh(id); }
    catch (r) { setError(r instanceof Error ? r.message : String(r)); }
    finally { setBusy(false); }
  }
  async function removeDoc(id: number) {
    if (!window.confirm(`Supprimer ce ${singular} ?`)) return;
    setBusy(true); setError("");
    try { await api.trade.remove(id); if (selectedId === id) setSelectedId(null); await load(); }
    catch (r) { setError(r instanceof Error ? r.message : String(r)); }
    finally { setBusy(false); }
  }

  const draftTotal = useMemo(() => lines.reduce((sum, l) => {
    const q = Number(l.quantity.replace(",", ".")); const p = Number(l.unit_price.replace(",", "."));
    return sum + (Number.isFinite(q) && Number.isFinite(p) ? q * p : 0);
  }, 0), [lines]);

  const selected = detail?.document;

  return (
    <div className="stock-page">
      <div className="page-header">
        <div className="page-heading"><h1>{title}</h1><p>{isPurchase ? "Réceptions fournisseurs et entrées de stock" : "Livraisons clients et sorties de stock"}</p></div>
        <div className="page-spacer" />
        <button type="button" className="primary with-icon" onClick={openCreate} disabled={filteredPartners.length === 0 || locations.length === 0}><Plus size={16} /> Nouveau</button>
      </div>
      {error && <div className="error-banner">{error}</div>}
      {(filteredPartners.length === 0 || locations.length === 0) && <div className="info-banner">Créez d'abord {filteredPartners.length === 0 ? `un ${partnerLabel.toLowerCase()}` : ""}{filteredPartners.length === 0 && locations.length === 0 ? " et " : ""}{locations.length === 0 ? "un emplacement" : ""}.</div>}

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="table-scroll">
          <table className="stock-table">
            <thead><tr><th>Référence</th><th>Date</th><th>{partnerLabel}</th><th>Emplacement</th><th>Statut</th><th className="num">Lignes</th><th className="num">Total</th><th>Actions</th></tr></thead>
            <tbody>
              {docs.map((doc) => (
                <tr key={doc.id} className={selectedId === doc.id ? "row-selected" : undefined}>
                  <td><button type="button" className="link-button" onClick={() => setSelectedId(doc.id)}>{doc.reference}</button></td>
                  <td>{fmtDate(doc.date)}</td>
                  <td title={doc.partner_name}>{doc.partner_name}</td>
                  <td>{doc.location_name}</td>
                  <td><span className={`stock-badge ${doc.status === "validated" ? "ok" : doc.status === "cancelled" ? "out" : "low"}`}>{STATUS[doc.status]}</span></td>
                  <td className="num">{doc.line_count}</td>
                  <td className="num">{fmtMoney(doc.total_amount)}</td>
                  <td className="actions"><div className="row-actions">
                    {doc.status === "draft" && <button type="button" className="icon-action" title="Modifier" aria-label="Modifier" onClick={async () => { const d = await api.trade.get(doc.id); openEdit(d.document, d.lines); }}><Pencil size={16} /></button>}
                    {doc.status !== "validated" && <button type="button" className="icon-action danger" title="Supprimer" aria-label="Supprimer" disabled={busy} onClick={() => void removeDoc(doc.id)}><Trash2 size={16} /></button>}
                  </div></td>
                </tr>
              ))}
              {docs.length === 0 && <tr><td className="empty" colSpan={8}>{loading ? "Chargement..." : `Aucun ${singular}`}</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {selected && detail && (
        <div className="card">
          <div className="page-header" style={{ padding: "16px 16px 0" }}>
            <div className="page-heading">
              <h2 style={{ margin: 0, fontSize: 18 }}>{selected.reference} — {selected.partner_name}</h2>
              <p>{fmtDate(selected.date)} · {selected.location_name} · {STATUS[selected.status]}</p>
            </div>
            <div className="page-spacer" />
            {selected.status === "draft" && <>
              <button type="button" className="primary with-icon" disabled={busy} onClick={() => void validateDoc(selected.id)}><CheckCircle2 size={16} /> Valider</button>
              <button type="button" className="secondary with-icon" disabled={busy} onClick={() => void cancelDoc(selected.id)}><XCircle size={16} /> Annuler</button>
            </>}
          </div>
          <div className="table-scroll">
            <table className="stock-table">
              <thead><tr><th>Article</th><th>Conditionnement</th><th className="num">Qté</th><th className="num">PU</th><th className="num">Total</th><th>Note</th></tr></thead>
              <tbody>
                {detail.lines.map((line) => (
                  <tr key={line.id}>
                    <td>{line.article_name}</td>
                    <td>{line.packaging_name ?? "Unité de base"}</td>
                    <td className="num">{fmtQty(line.quantity)}</td>
                    <td className="num">{fmtMoney(line.unit_price)}</td>
                    <td className="num">{fmtMoney(line.line_total)}</td>
                    <td>{line.note ?? "—"}</td>
                  </tr>
                ))}
                {detail.lines.length === 0 && <tr><td className="empty" colSpan={6}>Aucune ligne</td></tr>}
              </tbody>
            </table>
          </div>
          <div className="table-footer"><span className="pagination-info">{detail.lines.length} ligne(s)</span><span>Total : <strong>{fmtMoney(selected.total_amount)}</strong></span></div>
        </div>
      )}

      {showForm && (
        <Modal title={`${editing ? "Modifier" : "Nouveau"} ${singular}`} onClose={() => setShowForm(false)}>
          <form className="form" onSubmit={(event) => void submit(event)}>
            <div className="form-fields">
              <label><span>{partnerLabel} *</span>
                <select value={partnerId} onChange={(e) => setPartnerId(e.target.value)}>
                  <option value="">—</option>
                  {filteredPartners.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </label>
              <label><span>Emplacement *</span>
                <select value={locationId} onChange={(e) => setLocationId(e.target.value)}>
                  <option value="">—</option>
                  {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
              </label>
              <label><span>Date *</span><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
              <label><span>Note</span><textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></label>

              <div className="service-preview" style={{ gridColumn: "1 / -1" }}>
                <strong>Lignes</strong>
                {lines.map((line, index) => {
                  const articlePkgs = packagings.filter((p) => p.article_id === Number(line.article_id));
                  return (
                    <div key={index} style={{ display: "grid", gridTemplateColumns: "2fr 1.5fr 1fr 1fr auto", gap: 8, alignItems: "end" }}>
                      <label><span>Article</span>
                        <select value={line.article_id} onChange={(e) => updateLine(index, { article_id: e.target.value, packaging_id: "" })}>
                          <option value="">—</option>
                          {stockableArticles.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                        </select>
                      </label>
                      <label><span>Conditionnement</span>
                        <select value={line.packaging_id} onChange={(e) => updateLine(index, { packaging_id: e.target.value })}>
                          <option value="">Unité de base</option>
                          {articlePkgs.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                        </select>
                      </label>
                      <label><span>Qté</span><input type="number" min="0" step="any" value={line.quantity} onChange={(e) => updateLine(index, { quantity: e.target.value })} /></label>
                      <label><span>PU (Ar)</span><input type="number" min="0" step="any" value={line.unit_price} onChange={(e) => updateLine(index, { unit_price: e.target.value })} /></label>
                      <button type="button" className="icon-action danger" disabled={lines.length === 1} onClick={() => setLines((c) => c.filter((_, i) => i !== index))} aria-label="Supprimer ligne"><Trash2 size={16} /></button>
                    </div>
                  );
                })}
                <button type="button" className="secondary with-icon" onClick={() => setLines((c) => [...c, emptyLine()])}><Plus size={16} /> Ajouter une ligne</button>
                <div className="form-hint">Total : <strong>{fmtMoney(draftTotal)}</strong></div>
              </div>

              {error && <div className="error-banner">{error}</div>}
            </div>
            <footer className="form-actions">
              <button type="button" className="secondary" onClick={() => setShowForm(false)}>Annuler</button>
              <button type="submit" className="primary" disabled={busy}>Enregistrer</button>
            </footer>
          </form>
        </Modal>
      )}
    </div>
  );
}
