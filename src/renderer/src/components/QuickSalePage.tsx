import { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCircle2, FileDown, Plus, Search, ShoppingCart, Trash2, X } from "lucide-react";
import type {
  Article,
  ArticlePackaging,
  CashDayView,
  Partner,
  QuickSaleResult,
  StockLevel,
  StockLocation,
} from "@shared/types";
import { api } from "../api";
import { errorMessage } from "../errors";
import { Modal } from "./Modal";

const money = new Intl.NumberFormat("fr-FR", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const qtyFmt = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 3 });
const fmtMoney = (v: number) => `${money.format(v || 0)} Ar`;
const fmtQty = (v: number) => qtyFmt.format(v || 0);
const round2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
const num = (value: string) => {
  const parsed = Number(value.replace(",", "."));
  return Number.isFinite(parsed) ? parsed : 0;
};

const PAYMENT_METHODS = [
  { value: "cash", label: "Espèces" },
  { value: "mobile_money", label: "Mobile money" },
  { value: "bank_transfer", label: "Virement" },
  { value: "check", label: "Chèque" },
  { value: "other", label: "Autre" },
] as const;

type PaymentMethod = (typeof PAYMENT_METHODS)[number]["value"];

interface CartLine {
  key: string;
  article_id: number;
  article_name: string;
  packaging_id: string;
  quantity: string;
  unit_price: string;
  discount: string;
  discountRate: string;
}

function clampRate(value: number): number {
  return Math.max(0, Math.min(100, value));
}

function lineTotal(line: CartLine): number {
  const gross = round2(num(line.quantity) * num(line.unit_price));
  const discount = Math.min(
    Math.max(0, gross),
    (Math.max(0, gross) * clampRate(num(line.discountRate))) / 100 + Math.max(0, num(line.discount)),
  );
  return round2(Math.max(0, gross - discount));
}

function salePriceFor(
  article: Article,
  packagingId: number,
  packagings: ArticlePackaging[],
): number {
  if (!packagingId) return article.unit_price || 0;
  const packaging = packagings.find((p) => p.id === packagingId);
  if (!packaging) return article.unit_price || 0;
  const price =
    packaging.unit_price > 0
      ? packaging.unit_price
      : (article.unit_price || 0) * packaging.base_unit_factor;
  return round2(price);
}

function newKey(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export default function QuickSalePage() {
  const [articles, setArticles] = useState<Article[]>([]);
  const [packagings, setPackagings] = useState<ArticlePackaging[]>([]);
  const [partners, setPartners] = useState<Partner[]>([]);
  const [locations, setLocations] = useState<StockLocation[]>([]);
  const [levels, setLevels] = useState<StockLevel[]>([]);
  const [cashDay, setCashDay] = useState<CashDayView | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [search, setSearch] = useState("");
  const [locationId, setLocationId] = useState("");
  const [partnerId, setPartnerId] = useState("");
  const [contactName, setContactName] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [note, setNote] = useState("");
  const [tvaRate, setTvaRate] = useState("0");
  const [globalDiscountRate, setGlobalDiscountRate] = useState("0");
  const [globalDiscountAmount, setGlobalDiscountAmount] = useState("0");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("cash");
  const [received, setReceived] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [result, setResult] = useState<QuickSaleResult | null>(null);

  const load = useCallback(async () => {
    const [a, pk, p, l, s, cash] = await Promise.all([
      api.articles.list(),
      api.articlePackaging.list(),
      api.partners.list(),
      api.stockLocations.list(),
      api.stock.levels(),
      api.cash.current().catch(() => null),
    ]);
    setArticles(a.filter((item) => item.stockable === 1));
    setPackagings(pk);
    setPartners(p.filter((item) => item.kind !== "supplier"));
    setLocations(l);
    setLevels(s);
    setCashDay(cash);
    setLocationId((current) => current || (l[0] ? String(l[0].id) : ""));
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

  const levelsByArticle = useMemo(() => {
    const loc = Number(locationId);
    const map = new Map<number, StockLevel>();
    for (const level of levels) {
      if (level.location_id === loc) map.set(level.article_id, level);
    }
    return map;
  }, [levels, locationId]);

  const filteredArticles = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = q
      ? articles.filter((a) => [a.name, a.description ?? ""].join(" ").toLowerCase().includes(q))
      : articles;
    return rows.slice(0, 40);
  }, [articles, search]);

  const totals = useMemo(() => {
    let gross = 0;
    let lineDiscount = 0;
    for (const line of cart) {
      const lineGross = round2(num(line.quantity) * num(line.unit_price));
      const discount = Math.min(
        Math.max(0, lineGross),
        (Math.max(0, lineGross) * clampRate(num(line.discountRate))) / 100 +
          Math.max(0, num(line.discount)),
      );
      gross += lineGross;
      lineDiscount += discount;
    }
    const subtotal = Math.max(0, gross - lineDiscount);
    const globalDiscount = Math.min(
      subtotal,
      (subtotal * clampRate(num(globalDiscountRate))) / 100 + Math.max(0, num(globalDiscountAmount)),
    );
    const net = Math.max(0, subtotal - globalDiscount);
    const tva = (net * clampRate(num(tvaRate))) / 100;
    return {
      gross: round2(gross),
      net: round2(net),
      tva: round2(tva),
      ttc: round2(net + tva),
      globalDiscount: round2(globalDiscount),
    };
  }, [cart, globalDiscountAmount, globalDiscountRate, tvaRate]);

  const receivedValue = received.trim() === "" ? totals.ttc : num(received);
  const changePreview = round2(receivedValue - totals.ttc);

  function addArticle(article: Article) {
    const existing = cart.find((line) => line.article_id === article.id && line.packaging_id === "");
    if (existing) {
      setCart((current) =>
        current.map((line) =>
          line.key === existing.key
            ? { ...line, quantity: String(num(line.quantity) + 1) }
            : line,
        ),
      );
      return;
    }
    setCart((current) => [
      ...current,
      {
        key: newKey(),
        article_id: article.id,
        article_name: article.name,
        packaging_id: "",
        quantity: "1",
        unit_price: String(article.unit_price || 0),
        discount: "0",
        discountRate: "0",
      },
    ]);
  }

  function updateLine(key: string, patch: Partial<CartLine>) {
    setCart((current) =>
      current.map((line) => {
        if (line.key !== key) return line;
        const next = { ...line, ...patch };
        if (patch.packaging_id !== undefined) {
          const article = articles.find((a) => a.id === line.article_id);
          if (article) {
            next.unit_price = String(salePriceFor(article, Number(next.packaging_id), packagings));
          }
        }
        return next;
      }),
    );
  }

  function removeLine(key: string) {
    setCart((current) => current.filter((line) => line.key !== key));
  }

  async function submit() {
    setError("");
    setNotice("");
    if (!locationId) {
      setError("Choisissez un emplacement.");
      return;
    }
    if (cart.length === 0) {
      setError("Ajoutez au moins un article au panier.");
      return;
    }
    if (received.trim() !== "" && changePreview < -0.0001) {
      setError("Le montant remis est inférieur au total estimé.");
      return;
    }

    setBusy(true);
    try {
      const businessDate = cashDay?.business_date ?? new Date().toISOString().slice(0, 10);
      const payload = {
        partner_id: partnerId ? Number(partnerId) : null,
        contact_name: contactName.trim() || null,
        contact_phone: contactPhone.trim() || null,
        location_id: Number(locationId),
        date: businessDate,
        note: note.trim() || null,
        tva_rate: num(tvaRate),
        discount_rate: num(globalDiscountRate),
        discount_amount: num(globalDiscountAmount),
        lines: cart.map((line) => ({
          article_id: line.article_id,
          packaging_id: line.packaging_id ? Number(line.packaging_id) : null,
          quantity: num(line.quantity),
          unit_price: num(line.unit_price),
          discount_amount: num(line.discount),
          discount_rate: num(line.discountRate),
        })),
        payment: {
          received: received.trim() === "" ? undefined : num(received),
          paid_at: businessDate,
          method: paymentMethod,
          note: note.trim() || null,
        },
      };
      const sale = await api.trade.quickSale(payload);
      setResult(sale);
      setCart([]);
      setReceived("");
      setNote("");
      setContactName("");
      setContactPhone("");
      setPartnerId("");
      setNotice(`Vente ${sale.document.reference} enregistrée.`);
      await load();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  async function saveReceipt() {
    if (!result) return;
    setBusy(true);
    setError("");
    try {
      const saved = await api.pdf.saveTrade(result.document.reference);
      if (saved.saved) setNotice(`Reçu enregistré : ${saved.filePath ?? result.document.reference}`);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  const partnerOptions = partners;
  const selectedLocationName = locations.find((l) => String(l.id) === locationId)?.name ?? "—";

  return (
    <div className="stock-page quick-sale-page">
      <div className="page-header">
        <div className="page-heading">
          <h1>Vente rapide</h1>
          <p>Encaissez une vente comptoir en une seule action : stock sorti et paiement enregistré.</p>
        </div>
        <div className="page-spacer" />
        <span className={`badge ${cashDay ? "success" : "warn"}`}>
          {cashDay ? `Caisse ouverte · ${cashDay.business_date}` : "Caisse fermée"}
        </span>
      </div>

      {error && <div className="error-banner">{error}</div>}
      {notice && <div className="info-banner">{notice}</div>}
      {!cashDay && !loading && (
        <div className="info-banner">
          Aucune journée de caisse ouverte n'a été détectée. L'enregistrement sera refusé si la caisse n'est pas ouverte.
        </div>
      )}

      <div className="quick-sale-layout">
        <section className="card quick-sale-catalog">
          <div className="dashboard-panel-head">
            <h2>Articles</h2>
            <span className="badge">{filteredArticles.length}</span>
          </div>
          <div className="quick-sale-toolbar">
            <label className="quick-sale-search">
              <Search size={16} />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Rechercher un article..."
              />
            </label>
            <label className="quick-sale-location">
              <span>Emplacement</span>
              <select value={locationId} onChange={(e) => setLocationId(e.target.value)}>
                <option value="">Choisir...</option>
                {locations.map((location) => (
                  <option key={location.id} value={location.id}>
                    {location.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="table-scroll">
            <table className="stock-table">
              <thead>
                <tr>
                  <th>Article</th>
                  <th className="num">Prix</th>
                  <th className="num">Dispo ({selectedLocationName})</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {filteredArticles.map((article) => {
                  const level = levelsByArticle.get(article.id);
                  const available = level?.quantity_base ?? 0;
                  return (
                    <tr key={article.id}>
                      <td>
                        <div className="cell-strong">{article.name}</div>
                        {article.description ? <div className="table-note">{article.description}</div> : null}
                      </td>
                      <td className="num">{fmtMoney(article.unit_price || 0)}</td>
                      <td className="num">
                        <span className={available > 0 ? "money-strong" : "money-warn"}>
                          {fmtQty(available)}
                        </span>
                        {level?.unit_name ? <span className="table-note"> {level.unit_name}</span> : null}
                      </td>
                      <td className="actions">
                        <button
                          type="button"
                          className="icon-action success"
                          title="Ajouter"
                          aria-label={`Ajouter ${article.name}`}
                          onClick={() => addArticle(article)}
                        >
                          <Plus size={16} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {filteredArticles.length === 0 && (
                  <tr>
                    <td className="empty" colSpan={4}>
                      {loading ? "Chargement..." : "Aucun article trouvé."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="card quick-sale-cart">
          <div className="dashboard-panel-head">
            <h2>
              <span className="quick-sale-cart-title">
                <ShoppingCart size={16} /> Panier
              </span>
            </h2>
            <span className="badge">{cart.length} ligne{cart.length > 1 ? "s" : ""}</span>
          </div>

          <div className="quick-sale-cart-lines">
            {cart.length === 0 ? (
              <div className="quick-sale-empty">Ajoutez des articles depuis la liste.</div>
            ) : (
              cart.map((line) => {
                const article = articles.find((a) => a.id === line.article_id);
                const articlePackagings = packagings.filter((p) => p.article_id === line.article_id);
                const total = lineTotal(line);
                return (
                  <div className="quick-sale-line" key={line.key}>
                    <div className="quick-sale-line-main">
                      <div className="quick-sale-line-name">{line.article_name}</div>
                      <button
                        type="button"
                        className="icon-action danger"
                        aria-label="Retirer"
                        title="Retirer"
                        onClick={() => removeLine(line.key)}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                    <div className="quick-sale-line-fields">
                      <label>
                        <span>Qté</span>
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={line.quantity}
                          onChange={(e) => updateLine(line.key, { quantity: e.target.value })}
                        />
                      </label>
                      <label>
                        <span>Conditionnement</span>
                        <select
                          value={line.packaging_id}
                          onChange={(e) => updateLine(line.key, { packaging_id: e.target.value })}
                        >
                          <option value="">{article?.name ? "Unité de base" : "Unité"}</option>
                          {articlePackagings.map((packaging) => (
                            <option key={packaging.id} value={packaging.id}>
                              {packaging.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        <span>PU</span>
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={line.unit_price}
                          onChange={(e) => updateLine(line.key, { unit_price: e.target.value })}
                        />
                      </label>
                      <label>
                        <span>Remise %</span>
                        <input
                          type="number"
                          min="0"
                          max="100"
                          step="any"
                          value={line.discountRate}
                          onChange={(e) => updateLine(line.key, { discountRate: e.target.value })}
                        />
                      </label>
                      <label>
                        <span>Remise</span>
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={line.discount}
                          onChange={(e) => updateLine(line.key, { discount: e.target.value })}
                        />
                      </label>
                      <div className="quick-sale-line-total">
                        <span>Total</span>
                        <strong>{fmtMoney(total)}</strong>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <div className="quick-sale-checkout">
            <div className="quick-sale-meta">
              <label>
                <span>Client (optionnel)</span>
                <select
                  value={partnerId}
                  onChange={(e) => {
                    const value = e.target.value;
                    setPartnerId(value);
                    const partner = partnerOptions.find((p) => String(p.id) === value);
                    setContactName(partner?.name ?? "");
                    setContactPhone(partner?.phone ?? "");
                  }}
                >
                  <option value="">Client comptoir</option>
                  {partnerOptions.map((partner) => (
                    <option key={partner.id} value={partner.id}>
                      {partner.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>Contact</span>
                <input value={contactName} onChange={(e) => setContactName(e.target.value)} placeholder="Nom" />
              </label>
              <label>
                <span>Téléphone</span>
                <input value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} placeholder="Téléphone" />
              </label>
            </div>

            <div className="quick-sale-meta">
              <label>
                <span>TVA %</span>
                <input type="number" min="0" step="any" value={tvaRate} onChange={(e) => setTvaRate(e.target.value)} />
              </label>
              <label>
                <span>Remise globale %</span>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={globalDiscountRate}
                  onChange={(e) => setGlobalDiscountRate(e.target.value)}
                />
              </label>
              <label>
                <span>Remise globale</span>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={globalDiscountAmount}
                  onChange={(e) => setGlobalDiscountAmount(e.target.value)}
                />
              </label>
            </div>

            <div className="quick-sale-totals">
              <div className="quick-sale-total-row">
                <span>Sous-total HT</span>
                <strong>{fmtMoney(totals.net)}</strong>
              </div>
              <div className="quick-sale-total-row">
                <span>TVA</span>
                <strong>{fmtMoney(totals.tva)}</strong>
              </div>
              <div className="quick-sale-total-row grand">
                <span>Total à encaisser</span>
                <strong>{fmtMoney(totals.ttc)}</strong>
              </div>
            </div>

            <div className="quick-sale-meta">
              <label>
                <span>Mode de paiement</span>
                <select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}>
                  {PAYMENT_METHODS.map((method) => (
                    <option key={method.value} value={method.value}>
                      {method.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>Montant remis</span>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={received}
                  onChange={(e) => setReceived(e.target.value)}
                  placeholder={fmtMoney(totals.ttc)}
                />
              </label>
              <div className="quick-sale-change">
                <span>Monnaie à rendre</span>
                <strong className={changePreview < -0.0001 ? "money-warn" : "money-strong"}>
                  {fmtMoney(Math.max(0, changePreview))}
                </strong>
              </div>
            </div>

            <label className="quick-sale-note">
              <span>Note</span>
              <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder="Note de vente (optionnel)" />
            </label>

            <p className="quick-sale-hint">
              Le total exact est recalculé côté serveur selon les lots FIFO. Le paiement enregistré correspond au total exact.
            </p>

            <div className="form-actions">
              <button
                type="button"
                className="secondary"
                disabled={busy || cart.length === 0}
                onClick={() => {
                  setCart([]);
                  setReceived("");
                  setNote("");
                  setError("");
                }}
              >
                Vider
              </button>
              <button
                type="button"
                className="primary with-icon"
                disabled={busy || loading || cart.length === 0}
                onClick={() => void submit()}
              >
                <CheckCircle2 size={16} /> {busy ? "Enregistrement..." : "Valider l'encaissement"}
              </button>
            </div>
          </div>
        </section>
      </div>

      {result && (
        <Modal title="Vente enregistrée" onClose={() => setResult(null)}>
          <div className="quick-sale-receipt">
            <p className="quick-sale-receipt-ref">{result.document.reference}</p>
            <div className="quick-sale-totals">
              <div className="quick-sale-total-row">
                <span>Total TTC</span>
                <strong>
                  {fmtMoney(
                    round2(result.document.total_amount * (1 + (result.document.tva_rate ?? 0) / 100)),
                  )}
                </strong>
              </div>
              <div className="quick-sale-total-row">
                <span>Montant encaissé</span>
                <strong>{fmtMoney(result.document.paid_amount)}</strong>
              </div>
              <div className="quick-sale-total-row">
                <span>Monnaie rendue</span>
                <strong className="money-strong">{fmtMoney(result.change)}</strong>
              </div>
            </div>
            <div className="modal-actions">
              <button type="button" className="secondary with-icon" disabled={busy} onClick={() => void saveReceipt()}>
                <FileDown size={16} /> Reçu PDF
              </button>
              <button type="button" className="primary" onClick={() => setResult(null)}>
                Nouvelle vente
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
