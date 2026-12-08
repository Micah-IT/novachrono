import { useState, type FormEvent } from "react";
import { BookOpen, Wallet } from "lucide-react";
import type {
  CashDayView,
  Partner,
  PartnerStatement,
  PartnerStatementLine,
  PaymentMethod,
} from "@shared/types";
import { api } from "../api";
import { errorMessage } from "../errors";
import { CrudPage } from "./CrudPage";
import { Modal } from "./Modal";
import { partnerFields } from "../catalog/fields";
import { useAuth } from "../auth";

function fmtMoney(n: number) {
  return `${Math.round((Number(n) || 0) * 100) / 100} Ar`;
}

function fmtDate(value: string) {
  const date = new Date(value.includes("T") ? value : `${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("fr-FR");
}

const STATUS_LABEL: Record<string, string> = {
  draft: "Brouillon",
  validated: "Validé",
  cancelled: "Annulé",
};

const STATUS_TONE: Record<string, string> = {
  draft: "neutral",
  validated: "ok",
  cancelled: "out",
};

const PAYMENT_METHODS: Array<{ value: PaymentMethod; label: string }> = [
  { value: "cash", label: "Espèces" },
  { value: "mobile_money", label: "Mobile money" },
  { value: "bank_transfer", label: "Virement" },
  { value: "check", label: "Chèque" },
  { value: "other", label: "Autre" },
];

function round2(n: number) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

/** Montant TTC d'un document : net HT majoré de la TVA documentaire. */
function ttcOf(doc: { total_amount: number; tva_rate: number }) {
  return round2(doc.total_amount * (1 + (Number(doc.tva_rate) || 0) / 100));
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

export default function PartnersPage() {
  const { can } = useAuth();
  const [statement, setStatement] = useState<PartnerStatement | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [cashDay, setCashDay] = useState<CashDayView | null>(null);
  const [cashChecked, setCashChecked] = useState(false);
  const [payDocId, setPayDocId] = useState<number | null>(null);
  const [payDate, setPayDate] = useState("");
  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState<PaymentMethod>("cash");
  const [payNote, setPayNote] = useState("");
  const [payBusy, setPayBusy] = useState(false);
  const [payError, setPayError] = useState("");

  const canPayTrade = (doc: PartnerStatementLine) =>
    doc.status !== "cancelled" &&
    doc.balance > 0 &&
    can("cash.view") &&
    can(doc.kind === "sale" ? "sales.manage" : "purchases.manage");

  const payableDocuments = statement?.documents.filter(canPayTrade) ?? [];
  const payDoc = statement?.documents.find((d) => d.id === payDocId) ?? null;

  async function openStatement(partner: Partner) {
    setLoading(true);
    setError("");
    setNotice("");
    setPayDocId(null);
    try {
      setStatement(await api.partners.statement(partner.id));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }

  async function openPayment(documentId?: number) {
    const target = payableDocuments.find((d) => d.id === documentId) ?? payableDocuments[0];
    if (!target) return;

    setPayDocId(target.id);
    setPayAmount(String(round2(target.balance)));
    setPayMethod("cash");
    setPayNote("");
    setPayError("");
    setNotice("");
    setCashDay(null);
    setCashChecked(false);
    setPayDate(today());
    setPayBusy(true);
    try {
      const day = await api.cash.current();
      setCashDay(day);
      setPayDate(day?.business_date ?? today());
      if (!day) {
        setPayError(
          "Aucune journée de caisse n'est ouverte. Ouvrez une journée avant d'enregistrer un paiement.",
        );
      }
    } catch (e) {
      setPayError(errorMessage(e));
    } finally {
      setCashChecked(true);
      setPayBusy(false);
    }
  }

  function selectPayDoc(id: number) {
    setPayDocId(id);
    const doc = statement?.documents.find((d) => d.id === id);
    setPayAmount(doc ? String(round2(doc.balance)) : "");
    setPayError("");
  }

  async function submitPayment(event: FormEvent) {
    event.preventDefault();
    if (!statement || !payDoc) return;
    setPayBusy(true);
    setPayError("");
    try {
      const amount = Number(payAmount.replace(",", "."));
      if (!Number.isFinite(amount) || amount <= 0) {
        throw new Error("Le montant du paiement doit être supérieur à 0.");
      }
      if (amount > payDoc.balance + 0.0001) {
        throw new Error(`Le montant dépasse le reste à payer (${fmtMoney(payDoc.balance)}).`);
      }
      await api.trade.addPayment({
        document_id: payDoc.id,
        amount,
        paid_at: payDate || cashDay?.business_date || today(),
        note: payNote.trim() || null,
        method: payMethod,
      });
      setStatement(await api.partners.statement(statement.partner.id));
      setPayDocId(null);
      setNotice(`Paiement de ${fmtMoney(amount)} enregistré sur ${payDoc.reference}.`);
    } catch (e) {
      setPayError(errorMessage(e));
    } finally {
      setPayBusy(false);
    }
  }

  return (
    <>
      {error && <div className="error-banner">{error}</div>}
      <CrudPage
        title="Tiers"
        subtitle="Fournisseurs et clients"
        resource={api.partners}
        fields={partnerFields}
        canManage={can("partners.manage")}
        renderRowActions={(row) => (
          <button
            type="button"
            className="icon-action"
            title="Relevé de compte"
            aria-label="Relevé de compte"
            disabled={loading}
            onClick={() => void openStatement(row as Partner)}
          >
            <BookOpen size={16} />
          </button>
        )}
      />
      {statement && (
        <Modal
          title={`Relevé — ${statement.partner.name}`}
          onClose={() => setStatement(null)}
          className="modal-statement"
        >
          <div className="modal-content statement-content">
            {notice && <div className="info-banner">{notice}</div>}
            <div className="summary-strip">
              <div className="summary-item tone-info">
                <span className="summary-label">Ventes</span>
                <span className="summary-value">{fmtMoney(statement.totals.sales_total)}</span>
              </div>
              <div className="summary-item">
                <span className="summary-label">Achats</span>
                <span className="summary-value">{fmtMoney(statement.totals.purchases_total)}</span>
              </div>
              <div className="summary-item tone-success">
                <span className="summary-label">Payé</span>
                <span className="summary-value">{fmtMoney(statement.totals.paid)}</span>
              </div>
              <div
                className={`summary-item ${statement.totals.balance > 0 ? "tone-warn" : statement.totals.balance < 0 ? "tone-danger" : "tone-success"}`}
              >
                <span className="summary-label">Solde</span>
                <span className="summary-value">{fmtMoney(statement.totals.balance)}</span>
                <span className="summary-detail">Positif = le tiers vous doit</span>
              </div>
            </div>
            <div className="statement-toolbar">
              <span className="form-hint">
                {statement.documents.length} document{statement.documents.length > 1 ? "s" : ""}
              </span>
              <div className="page-spacer" />
              {payableDocuments.length > 0 && (
                <button
                  type="button"
                  className="primary with-icon"
                  onClick={() => void openPayment()}
                >
                  <Wallet size={16} /> Enregistrer un paiement
                </button>
              )}
            </div>
            <div className="table-scroll statement-table-wrap">
              <table className="stock-table statement-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Référence</th>
                    <th>Type</th>
                    <th>Statut</th>
                    <th className="num">Total</th>
                    <th className="num">Payé</th>
                    <th className="num">Reste</th>
                  </tr>
                </thead>
                <tbody>
                  {statement.documents.map((d) => (
                    <tr key={d.id}>
                      <td>{fmtDate(d.date)}</td>
                      <td>
                        <span className="statement-reference">{d.reference}</span>
                        {d.is_return === 1 && <span className="stock-badge neutral">Avoir</span>}
                      </td>
                      <td>{d.kind === "sale" ? "Vente" : "Achat"}</td>
                      <td>
                        <span className={`stock-badge ${STATUS_TONE[d.status] ?? "neutral"}`}>
                          {STATUS_LABEL[d.status] ?? d.status}
                        </span>
                      </td>
                      <td className="num">
                        <span className="money-strong">{fmtMoney(ttcOf(d))}</span>
                        {d.tva_rate > 0 && (
                          <span className="money-muted">HT {fmtMoney(d.total_amount)}</span>
                        )}
                      </td>
                      <td className="num">{fmtMoney(d.paid_amount)}</td>
                      <td className={`num${d.balance !== 0 ? " statement-due" : ""}`}>
                        <span className="statement-due-cell">
                          <span>{fmtMoney(d.balance)}</span>
                          {canPayTrade(d) && (
                            <button
                              type="button"
                              className="statement-pay-link"
                              title={`Enregistrer un paiement sur ${d.reference}`}
                              onClick={() => void openPayment(d.id)}
                            >
                              <Wallet size={12} /> Payer
                            </button>
                          )}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {statement.documents.length === 0 && (
                    <tr>
                      <td className="empty" colSpan={7}>
                        Aucun document pour ce tiers.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </Modal>
      )}
      {statement && payDoc && (
        <Modal
          title={`Paiement — ${payDoc.reference}`}
          onClose={() => setPayDocId(null)}
          className="modal-payment"
        >
          <form className="form" onSubmit={(event) => void submitPayment(event)}>
            <div className="form-fields">
              {payError && <div className="error-banner">{payError}</div>}
              <div className="payment-summary">
                <div>
                  <span>Partenaire</span>
                  <strong>{statement.partner.name}</strong>
                </div>
                <div>
                  <span>Total</span>
                  <strong>{fmtMoney(ttcOf(payDoc))}</strong>
                </div>
                <div>
                  <span>Payé</span>
                  <strong>{fmtMoney(payDoc.paid_amount)}</strong>
                </div>
                <div>
                  <span>Reste</span>
                  <strong>{fmtMoney(payDoc.balance)}</strong>
                </div>
              </div>
              <div className="payment-form-grid">
                <label className="payment-doc">
                  <span>Document</span>
                  <select value={payDoc.id} onChange={(e) => selectPayDoc(Number(e.target.value))}>
                    {payableDocuments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.reference} — reste {fmtMoney(d.balance)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>Date du paiement</span>
                  <input
                    type="date"
                    value={payDate}
                    min={cashDay?.business_date ?? undefined}
                    max={cashDay?.business_date ?? undefined}
                    onChange={(e) => setPayDate(e.target.value)}
                  />
                  {cashDay ? (
                    <span className="form-hint">
                      Journée ouverte du {fmtDate(cashDay.business_date)}
                    </span>
                  ) : cashChecked ? (
                    <span className="form-hint">Aucune journée de caisse ouverte</span>
                  ) : (
                    <span className="form-hint">Vérification de la journée de caisse…</span>
                  )}
                </label>
                <label>
                  <span>Montant (Ar)</span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={payAmount}
                    onChange={(e) => setPayAmount(e.target.value)}
                  />
                </label>
                <label>
                  <span>Mode</span>
                  <select
                    value={payMethod}
                    onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
                  >
                    {PAYMENT_METHODS.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="payment-note">
                  <span>Note</span>
                  <input
                    type="text"
                    value={payNote}
                    placeholder="Espèces, virement, chèque..."
                    onChange={(e) => setPayNote(e.target.value)}
                  />
                </label>
              </div>
            </div>
            <footer className="form-actions">
              <button type="button" className="secondary" onClick={() => setPayDocId(null)}>
                Annuler
              </button>
              <button type="submit" className="primary" disabled={payBusy || !cashDay}>
                Enregistrer le paiement
              </button>
            </footer>
          </form>
        </Modal>
      )}
    </>
  );
}
