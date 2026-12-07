import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Coins,
  Lock,
  LockOpen,
  Plus,
  Receipt,
  RefreshCw,
  Wallet,
} from "lucide-react";
import type { CashDayDetail, CashDayView, CashMovementKind } from "@shared/types";
import { api } from "../api";
import { useAuth } from "../auth";
import { errorMessage } from "../errors";
import { formatMoney } from "./stock/stock-format";

function pad(part: number): string {
  return String(part).padStart(2, "0");
}

function todayLocal(): string {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value.includes("T") ? value : `${value.replace(" ", "T")}Z`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("fr-FR");
}

function formatDate(value: string): string {
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("fr-FR");
}

function SummaryCard(props: {
  label: string;
  value: string;
  detail?: string;
  tone?: string;
  icon?: ReactNode;
}) {
  return (
    <article className={`dashboard-stat dashboard-stat-${props.tone ?? "default"}`}>
      <div className="dashboard-stat-head">
        <span>{props.label}</span>
        {props.icon && <span className="dashboard-stat-icon">{props.icon}</span>}
      </div>
      <strong className="dashboard-stat-value">{props.value}</strong>
      {props.detail && <span className="dashboard-stat-detail">{props.detail}</span>}
    </article>
  );
}

export default function CashPage() {
  const { can } = useAuth();
  const canManage = can("cash.manage");
  const [current, setCurrent] = useState<CashDayView | null>(null);
  const [detail, setDetail] = useState<CashDayDetail | null>(null);
  const [history, setHistory] = useState<CashDayView[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [openDate, setOpenDate] = useState(todayLocal());
  const [openingAmount, setOpeningAmount] = useState("0");
  const [openNote, setOpenNote] = useState("");

  const [moveKind, setMoveKind] = useState<CashMovementKind>("in");
  const [moveAmount, setMoveAmount] = useState("");
  const [moveReason, setMoveReason] = useState("");
  const [moveNote, setMoveNote] = useState("");

  const [closingCounted, setClosingCounted] = useState("");
  const [closingNote, setClosingNote] = useState("");

  const load = useCallback(async () => {
    const [currentDay, days] = await Promise.all([api.cash.current(), api.cash.list(20)]);
    setCurrent(currentDay);
    setHistory(days);
    if (currentDay) {
      setDetail(await api.cash.get(currentDay.id));
    } else {
      setDetail(null);
    }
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

  async function handleOpen(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api.cash.open({
        business_date: openDate,
        opening_amount: Number(openingAmount || 0),
        note: openNote.trim() || null,
      });
      setOpenNote("");
      setOpeningAmount("0");
      setNotice("Journée de caisse ouverte.");
      await load();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  async function handleAddMovement(event: FormEvent) {
    event.preventDefault();
    if (!detail) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api.cash.addMovement({
        day_id: detail.day.id,
        kind: moveKind,
        amount: Number(moveAmount),
        reason: moveReason.trim(),
        note: moveNote.trim() || null,
      });
      setMoveAmount("");
      setMoveReason("");
      setMoveNote("");
      setNotice("Mouvement de caisse enregistré.");
      await load();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  async function handleClose(event: FormEvent) {
    event.preventDefault();
    if (!detail) return;
    const counted = Number(closingCounted);
    const expected = detail.day.summary.expected;
    const diff = counted - expected;
    const confirmed = window.confirm(
      `Clôturer la journée du ${formatDate(detail.day.business_date)} ?\n\nThéorique : ${formatMoney(expected)}\nCompté : ${formatMoney(counted)}\nÉcart : ${formatMoney(diff)}`,
    );
    if (!confirmed) return;

    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api.cash.close(detail.day.id, {
        closing_counted: counted,
        closing_note: closingNote.trim() || null,
      });
      setClosingCounted("");
      setClosingNote("");
      setNotice("Journée de caisse clôturée.");
      await load();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  const closePreview = useMemo(() => {
    if (!detail || closingCounted.trim() === "") return null;
    const counted = Number(closingCounted);
    if (!Number.isFinite(counted)) return null;
    return counted - detail.day.summary.expected;
  }, [closingCounted, detail]);

  return (
    <div className="stock-page cash-page">
      <div className="page-header">
        <div className="page-heading">
          <h1>Caisse / Journée</h1>
          <p>Ouverture, mouvements manuels, clôture et contrôle de caisse</p>
        </div>
        <div className="page-spacer" />
        <button
          type="button"
          className="secondary"
          onClick={() => void refresh()}
          disabled={loading || busy}
        >
          <RefreshCw size={14} /> Actualiser
        </button>
      </div>

      {error && <div className="error-banner">{error}</div>}
      {notice && <div className="info-banner">{notice}</div>}
      {!current && !loading && (
        <div className="info-banner">
          Aucune journée ouverte. Les ventes et paiements sont bloqués tant qu'une journée n'est pas
          ouverte.
        </div>
      )}

      {!current && canManage && (
        <section className="card dashboard-panel">
          <div className="dashboard-panel-head">
            <h2>Ouvrir une journée</h2>
            <span className="badge">
              <LockOpen size={14} />
            </span>
          </div>
          <form className="cash-form" onSubmit={handleOpen}>
            <label className="form-field">
              <span>Date</span>
              <input
                type="date"
                value={openDate}
                onChange={(e) => setOpenDate(e.target.value)}
                required
              />
            </label>
            <label className="form-field">
              <span>Fond de caisse</span>
              <input
                type="number"
                min="0"
                step="0.01"
                value={openingAmount}
                onChange={(e) => setOpeningAmount(e.target.value)}
                required
              />
            </label>
            <label className="form-field cash-form-wide">
              <span>Note</span>
              <input
                value={openNote}
                onChange={(e) => setOpenNote(e.target.value)}
                placeholder="Optionnel"
              />
            </label>
            <div className="cash-form-actions">
              <button type="submit" className="primary" disabled={busy}>
                <LockOpen size={14} /> Ouvrir la journée
              </button>
            </div>
          </form>
        </section>
      )}

      {detail && (
        <>
          <div className="dashboard-grid">
            <SummaryCard
              label="Fond de caisse"
              value={formatMoney(detail.day.opening_amount)}
              detail={`Ouverte le ${formatDateTime(detail.day.opened_at)}`}
              icon={<Wallet size={18} />}
            />
            <SummaryCard
              label="Ventes encaissées"
              value={formatMoney(detail.day.summary.sales_in)}
              detail={`Date ${formatDate(detail.day.business_date)}`}
              tone="success"
              icon={<ArrowUpRight size={18} />}
            />
            <SummaryCard
              label="Achats payés"
              value={formatMoney(detail.day.summary.purchases_out)}
              detail="Sorties liées aux achats"
              icon={<ArrowDownLeft size={18} />}
            />
            <SummaryCard
              label="Dépenses (espèces)"
              value={formatMoney(detail.day.summary.expenses_out)}
              detail="Sorties liées aux dépenses"
              icon={<Receipt size={18} />}
            />
            <SummaryCard
              label="Mouvements manuels"
              value={formatMoney(detail.day.summary.manual_in - detail.day.summary.manual_out)}
              detail={`+${formatMoney(detail.day.summary.manual_in)} / -${formatMoney(detail.day.summary.manual_out)}`}
              icon={<Plus size={18} />}
            />
            <SummaryCard
              label="Théorique caisse"
              value={formatMoney(detail.day.summary.expected)}
              detail="Fond + entrées - sorties"
              tone="warn"
              icon={<Coins size={18} />}
            />
          </div>

          <div className="dashboard-panels">
            {canManage && (
              <>
                <section className="card dashboard-panel">
                  <div className="dashboard-panel-head">
                    <h2>Mouvement manuel</h2>
                  </div>
                  <form className="cash-form" onSubmit={handleAddMovement}>
                    <label className="form-field">
                      <span>Type</span>
                      <select
                        value={moveKind}
                        onChange={(e) => setMoveKind(e.target.value as CashMovementKind)}
                      >
                        <option value="in">Entrée</option>
                        <option value="out">Sortie</option>
                      </select>
                    </label>
                    <label className="form-field">
                      <span>Montant</span>
                      <input
                        type="number"
                        min="0.01"
                        step="0.01"
                        value={moveAmount}
                        onChange={(e) => setMoveAmount(e.target.value)}
                        required
                      />
                    </label>
                    <label className="form-field cash-form-wide">
                      <span>Motif</span>
                      <input
                        value={moveReason}
                        onChange={(e) => setMoveReason(e.target.value)}
                        required
                        placeholder="Ex: Appoint, retrait, dépense..."
                      />
                    </label>
                    <label className="form-field cash-form-wide">
                      <span>Note</span>
                      <input
                        value={moveNote}
                        onChange={(e) => setMoveNote(e.target.value)}
                        placeholder="Optionnel"
                      />
                    </label>
                    <div className="cash-form-actions">
                      <button type="submit" className="secondary" disabled={busy}>
                        <Plus size={14} /> Ajouter
                      </button>
                    </div>
                  </form>
                </section>

                <section className="card dashboard-panel">
                  <div className="dashboard-panel-head">
                    <h2>Clôturer la journée</h2>
                    <span className="badge">
                      <Lock size={14} />
                    </span>
                  </div>
                  <form className="cash-form" onSubmit={handleClose}>
                    <label className="form-field">
                      <span>Montant compté</span>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={closingCounted}
                        onChange={(e) => setClosingCounted(e.target.value)}
                        required
                      />
                    </label>
                    <label className="form-field">
                      <span>Écart</span>
                      <input
                        readOnly
                        value={closePreview === null ? "—" : formatMoney(closePreview)}
                        className={
                          closePreview !== null && closePreview !== 0 ? "input-warning" : ""
                        }
                      />
                    </label>
                    <label className="form-field cash-form-wide">
                      <span>Note de clôture</span>
                      <input
                        value={closingNote}
                        onChange={(e) => setClosingNote(e.target.value)}
                        placeholder="Optionnel"
                      />
                    </label>
                    <div className="cash-form-actions">
                      <button type="submit" className="primary" disabled={busy}>
                        <Lock size={14} /> Clôturer
                      </button>
                    </div>
                  </form>
                </section>
              </>
            )}
          </div>

          <section className="card dashboard-panel">
            <div className="dashboard-panel-head">
              <h2>Mouvements manuels de la journée</h2>
              <span className="badge">{detail.movements.length}</span>
            </div>
            <div className="table-scroll">
              <table className="stock-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Type</th>
                    <th>Motif</th>
                    <th className="num">Montant</th>
                    <th>Note</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.movements.map((movement) => (
                    <tr key={movement.id}>
                      <td>{formatDateTime(movement.occurred_at)}</td>
                      <td>
                        <span className={`stock-badge ${movement.kind === "in" ? "ok" : "out"}`}>
                          {movement.kind === "in" ? "Entrée" : "Sortie"}
                        </span>
                      </td>
                      <td>
                        <span className="cell-strong">{movement.reason}</span>
                      </td>
                      <td className="num">
                        <span className={movement.kind === "out" ? "money-danger" : "money-ok"}>
                          {movement.kind === "out" ? "−" : "+"}
                          {formatMoney(movement.amount)}
                        </span>
                      </td>
                      <td>{movement.note ?? "—"}</td>
                    </tr>
                  ))}
                  {detail.movements.length === 0 && (
                    <tr>
                      <td className="empty" colSpan={5}>
                        Aucun mouvement manuel.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      <section className="card dashboard-panel">
        <div className="dashboard-panel-head">
          <h2>Historique des journées</h2>
          <span className="badge">{history.length}</span>
        </div>
        <div className="table-scroll">
          <table className="stock-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Statut</th>
                <th className="num">Fond</th>
                <th className="num">Théorique</th>
                <th className="num">Compté</th>
                <th className="num">Écart</th>
              </tr>
            </thead>
            <tbody>
              {history.map((day) => (
                <tr key={day.id}>
                  <td>{formatDate(day.business_date)}</td>
                  <td>
                    <span className={`stock-badge ${day.status === "open" ? "low" : "ok"}`}>
                      {day.status === "open" ? "Ouverte" : "Clôturée"}
                    </span>
                  </td>
                  <td className="num">{formatMoney(day.opening_amount)}</td>
                  <td className="num">{formatMoney(day.summary.expected)}</td>
                  <td className="num">
                    {day.closing_counted === null ? "—" : formatMoney(day.closing_counted)}
                  </td>
                  <td className="num">
                    {day.difference === null ? (
                      "—"
                    ) : Math.abs(day.difference) < 0.005 ? (
                      <span className="money-ok">0,00 Ar</span>
                    ) : (
                      <span className={day.difference > 0 ? "money-warn" : "money-danger"}>
                        {day.difference > 0 ? "+" : ""}
                        {formatMoney(day.difference)}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
              {!loading && history.length === 0 && (
                <tr>
                  <td className="empty" colSpan={6}>
                    Aucune journée enregistrée.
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
