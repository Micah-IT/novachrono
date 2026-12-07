import { useEffect, useState, type FormEvent } from "react";
import { Building2, Save } from "lucide-react";
import type { CompanySettings, CompanySettingsInput } from "@shared/types";
import { api } from "../api";
import { useAuth } from "../auth";
import { errorMessage } from "../errors";

const EMPTY: CompanySettingsInput = {
  name: "",
  address: null,
  phone: null,
  email: null,
  nif: null,
  stat: null,
  rcs: null,
  logo: null,
};

function toForm(value: CompanySettings): CompanySettingsInput {
  return {
    name: value.name,
    address: value.address,
    phone: value.phone,
    email: value.email,
    nif: value.nif,
    stat: value.stat,
    rcs: value.rcs,
    logo: value.logo,
  };
}

function normalize(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

export default function CompanySettingsPage() {
  const { can } = useAuth();
  const canManage = can("company.manage");
  const [form, setForm] = useState<CompanySettingsInput>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void api.company
      .get()
      .then((data) => {
        if (!cancelled) setForm(toForm(data));
      })
      .catch((reason: unknown) => {
        if (!cancelled) setError(errorMessage(reason));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  function setField(key: keyof CompanySettingsInput, value: string) {
    setForm((current) => ({ ...current, [key]: value }));
    setNotice("");
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const saved = await api.company.update({
        name: form.name.trim(),
        address: normalize(form.address ?? ""),
        phone: normalize(form.phone ?? ""),
        email: normalize(form.email ?? ""),
        nif: normalize(form.nif ?? ""),
        stat: normalize(form.stat ?? ""),
        rcs: normalize(form.rcs ?? ""),
        logo: normalize(form.logo ?? ""),
      });
      setForm(toForm(saved));
      setNotice("Configuration enregistrée.");
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stock-page">
      <div className="page-header">
        <div className="page-heading">
          <h1>Configuration entreprise</h1>
          <p>Informations affichées sur les documents commerciaux</p>
        </div>
      </div>

      {error && <div className="error-banner">{error}</div>}
      {notice && <div className="info-banner">{notice}</div>}

      <div className="summary-strip">
        <div className="summary-item tone-info">
          <span className="summary-label">Entreprise</span>
          <span className="summary-value">{form.name.trim() || "—"}</span>
          <span className="summary-detail">Nom utilisé sur les factures</span>
        </div>
        <div className="summary-item">
          <span className="summary-label">NIF</span>
          <span className="summary-value">{form.nif?.trim() || "Non renseigné"}</span>
          <span className="summary-detail">Identifiant fiscal</span>
        </div>
        <div className="summary-item">
          <span className="summary-label">STAT</span>
          <span className="summary-value">{form.stat?.trim() || "Non renseigné"}</span>
          <span className="summary-detail">Carte statistique</span>
        </div>
        <div className="summary-item">
          <span className="summary-label">Contact</span>
          <span className="summary-value">{form.phone?.trim() || form.email?.trim() || "—"}</span>
          <span className="summary-detail">Téléphone ou e-mail</span>
        </div>
      </div>

      <section className="card dashboard-panel">
        <div className="dashboard-panel-head">
          <h2>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
              <Building2 size={16} /> Identité de l'entreprise
            </span>
          </h2>
          <span className="badge">Document</span>
        </div>

        <form className="form" onSubmit={(event) => void submit(event)}>
          <div className="form-fields">
            <div className="form-grid-2">
              <label>
                <span>Nom de l'entreprise *</span>
                <input
                  value={form.name}
                  onChange={(e) => setField("name", e.target.value)}
                  placeholder="Ex. NovaChrono"
                  required
                  disabled={loading || busy || !canManage}
                />
              </label>
              <label>
                <span>Téléphone</span>
                <input
                  value={form.phone ?? ""}
                  onChange={(e) => setField("phone", e.target.value)}
                  placeholder="Ex. +261 34 00 000 00"
                  disabled={loading || busy || !canManage}
                />
              </label>
              <label>
                <span>E-mail</span>
                <input
                  type="email"
                  value={form.email ?? ""}
                  onChange={(e) => setField("email", e.target.value)}
                  placeholder="contact@entreprise.mg"
                  disabled={loading || busy || !canManage}
                />
              </label>
              <label>
                <span>Adresse</span>
                <input
                  value={form.address ?? ""}
                  onChange={(e) => setField("address", e.target.value)}
                  placeholder="Adresse complète"
                  disabled={loading || busy || !canManage}
                />
              </label>
            </div>

            <div className="form-grid-3">
              <label>
                <span>NIF</span>
                <input
                  value={form.nif ?? ""}
                  onChange={(e) => setField("nif", e.target.value)}
                  placeholder="Numéro d'identification fiscale"
                  disabled={loading || busy || !canManage}
                />
              </label>
              <label>
                <span>STAT</span>
                <input
                  value={form.stat ?? ""}
                  onChange={(e) => setField("stat", e.target.value)}
                  placeholder="Numéro statistique"
                  disabled={loading || busy || !canManage}
                />
              </label>
              <label>
                <span>RCS</span>
                <input
                  value={form.rcs ?? ""}
                  onChange={(e) => setField("rcs", e.target.value)}
                  placeholder="Registre du commerce"
                  disabled={loading || busy || !canManage}
                />
              </label>
            </div>

            <div className="form-hint">
              Ces informations seront utilisées dans l'en-tête des bons de vente et d'achat.
            </div>
          </div>
          <footer className="form-actions">
            {canManage ? (
              <button type="submit" className="primary" disabled={loading || busy}>
                <Save size={14} /> {busy ? "Enregistrement..." : "Enregistrer"}
              </button>
            ) : (
              <span className="form-hint">
                Consultation seule : votre rôle ne permet pas de modifier ces informations.
              </span>
            )}
          </footer>
        </form>
      </section>
    </div>
  );
}
