import { useState } from "react";
import { BookOpen } from "lucide-react";
import type { Partner, PartnerStatement } from "@shared/types";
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

export default function PartnersPage() {
  const { can } = useAuth();
  const [statement, setStatement] = useState<PartnerStatement | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function openStatement(partner: Partner) {
    setLoading(true);
    setError("");
    try {
      setStatement(await api.partners.statement(partner.id));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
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
                      <td className="num">{fmtMoney(d.total_amount)}</td>
                      <td className="num">{fmtMoney(d.paid_amount)}</td>
                      <td className={`num${d.balance !== 0 ? " statement-due" : ""}`}>
                        {fmtMoney(d.balance)}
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
    </>
  );
}
