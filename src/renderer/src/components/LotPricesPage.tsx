import { useCallback, useEffect, useMemo, useState } from "react";
import { Pencil, Tags } from "lucide-react";
import type { Article, ArticlePackaging, LotSalePriceView, StockLotDetail } from "@shared/types";
import { api } from "../api";
import { useAuth } from "../auth";
import { errorMessage } from "../errors";
import { Modal } from "./Modal";

const money = new Intl.NumberFormat("fr-FR", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const qtyFmt = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 3 });
const fmtMoney = (value: number) => `${money.format(value || 0)} Ar`;
const fmtQty = (value: number) => qtyFmt.format(value || 0);

interface LotRow {
  key: string;
  article_id: number;
  article_name: string;
  reference: string | null;
  quantity_base: number;
  unit_name: string | null;
}

interface PriceDraft {
  packaging_id: number | null;
  label: string;
  catalog_price: number;
  /** Valeur saisie ; vide = utiliser le prix du catalogue. */
  value: string;
}

function lotKey(articleId: number, reference: string | null): string {
  return `${articleId}::${reference ?? ""}`;
}

function catalogPrice(article: Article, packaging: ArticlePackaging | null): number {
  if (!packaging) return article.unit_price;
  return packaging.unit_price > 0
    ? packaging.unit_price
    : article.unit_price * packaging.base_unit_factor;
}

export default function LotPricesPage() {
  const { can } = useAuth();
  const canManage = can("lotPrices.manage");
  const [lotDetails, setLotDetails] = useState<StockLotDetail[]>([]);
  const [prices, setPrices] = useState<LotSalePriceView[]>([]);
  const [articles, setArticles] = useState<Article[]>([]);
  const [packagings, setPackagings] = useState<ArticlePackaging[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<LotRow | null>(null);
  const [drafts, setDrafts] = useState<PriceDraft[]>([]);

  const load = useCallback(async () => {
    const [details, priceRows, articleRows, packagingRows] = await Promise.all([
      api.stock.lotDetails(),
      api.lotPrices.list(),
      api.articles.list(),
      api.articlePackaging.list(),
    ]);
    setLotDetails(details);
    setPrices(priceRows);
    setArticles(articleRows);
    setPackagings(packagingRows);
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

  const articleById = useMemo(
    () => new Map(articles.map((article) => [article.id, article])),
    [articles],
  );

  const rows = useMemo(() => {
    const byLot = new Map<string, LotRow>();
    for (const detail of lotDetails) {
      const key = lotKey(detail.article_id, detail.reference);
      const existing = byLot.get(key);
      if (existing) {
        existing.quantity_base += detail.quantity_base;
      } else {
        byLot.set(key, {
          key,
          article_id: detail.article_id,
          article_name: detail.article_name,
          reference: detail.reference,
          quantity_base: detail.quantity_base,
          unit_name: detail.unit_name,
        });
      }
    }
    // Les prix enregistrés pour un lot désormais vide restent modifiables.
    for (const price of prices) {
      const key = lotKey(price.article_id, price.reference);
      if (!byLot.has(key)) {
        byLot.set(key, {
          key,
          article_id: price.article_id,
          article_name: price.article_name,
          reference: price.reference,
          quantity_base: 0,
          unit_name: null,
        });
      }
    }
    return [...byLot.values()].toSorted((a, b) => {
      const name = a.article_name.localeCompare(b.article_name, "fr");
      if (name !== 0) return name;
      return (a.reference ?? "").localeCompare(b.reference ?? "", "fr");
    });
  }, [lotDetails, prices]);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return rows;
    return rows.filter((row) =>
      [row.article_name, row.reference ?? "Sans référence"].join(" ").toLowerCase().includes(query),
    );
  }, [rows, search]);

  const pricesByLot = useMemo(() => {
    const map = new Map<string, LotSalePriceView[]>();
    for (const price of prices) {
      const key = lotKey(price.article_id, price.reference);
      const list = map.get(key);
      if (list) list.push(price);
      else map.set(key, [price]);
    }
    return map;
  }, [prices]);

  const stats = useMemo(() => {
    const custom = rows.filter((row) => (pricesByLot.get(row.key)?.length ?? 0) > 0).length;
    const out = rows.filter((row) => row.quantity_base <= 0).length;
    return { lots: rows.length, custom, catalog: rows.length - custom, out };
  }, [rows, pricesByLot]);

  function openEditor(row: LotRow) {
    const article = articleById.get(row.article_id);
    if (!article) return;
    const articlePackagings = packagings
      .filter((packaging) => packaging.article_id === row.article_id)
      .toSorted((a, b) => a.name.localeCompare(b.name, "fr"));
    const explicit = new Map<number, number>();
    for (const price of pricesByLot.get(row.key) ?? []) {
      explicit.set(price.packaging_id ?? 0, price.unit_price);
    }

    const next: PriceDraft[] = [
      {
        packaging_id: null,
        label: "Unité de base",
        catalog_price: catalogPrice(article, null),
        value: explicit.has(0) ? String(explicit.get(0)) : "",
      },
      ...articlePackagings.map((packaging) => ({
        packaging_id: packaging.id,
        label: packaging.name,
        catalog_price: catalogPrice(article, packaging),
        value: explicit.has(packaging.id) ? String(explicit.get(packaging.id)) : "",
      })),
    ];
    setDrafts(next);
    setEditing(row);
    setError("");
  }

  async function savePrices() {
    if (!editing) return;
    setBusy(true);
    setError("");
    try {
      const explicit = new Map<number, number>();
      for (const price of pricesByLot.get(editing.key) ?? []) {
        explicit.set(price.packaging_id ?? 0, price.unit_price);
      }
      for (const draft of drafts) {
        const raw = draft.value.trim();
        const id = draft.packaging_id ?? 0;
        const previous = explicit.get(id);
        if (raw === "") {
          if (previous !== undefined) {
            await api.lotPrices.set({
              article_id: editing.article_id,
              reference: editing.reference,
              packaging_id: draft.packaging_id,
              unit_price: 0,
            });
          }
          continue;
        }
        const price = Number(raw.replace(",", "."));
        if (!Number.isFinite(price) || price < 0) {
          throw new Error(`Prix invalide pour « ${draft.label} ».`);
        }
        if (previous !== undefined && Math.abs(previous - price) < 0.005) continue;
        if (previous === undefined && price === 0) continue;
        await api.lotPrices.set({
          article_id: editing.article_id,
          reference: editing.reference,
          packaging_id: draft.packaging_id,
          unit_price: price,
        });
      }
      setEditing(null);
      await load();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  const customDraftCount = drafts.filter((draft) => draft.value.trim() !== "").length;

  return (
    <div className="stock-page">
      <div className="page-header">
        <div className="page-heading">
          <h1>Prix des lots</h1>
          <p>Prix de vente par lot et par conditionnement, indépendant du coût FIFO</p>
        </div>
        <div className="page-spacer" />
        <input
          className="search-input"
          type="search"
          placeholder="Rechercher un article ou un lot..."
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>

      {error && <div className="error-banner">{error}</div>}
      <div className="info-banner">
        Un prix laissé vide utilise le <strong>prix du catalogue</strong>. Si une vente traverse
        plusieurs lots, elle est automatiquement découpée par lot et par prix.
      </div>

      <div className="summary-strip">
        <div className="summary-item tone-info">
          <span className="summary-label">Lots suivis</span>
          <span className="summary-value">{stats.lots}</span>
          <span className="summary-detail">Articles et références confondus</span>
        </div>
        <div className="summary-item tone-success">
          <span className="summary-label">Prix personnalisés</span>
          <span className="summary-value">{stats.custom}</span>
          <span className="summary-detail">Lots avec au moins un prix dédié</span>
        </div>
        <div className="summary-item">
          <span className="summary-label">Prix catalogue</span>
          <span className="summary-value">{stats.catalog}</span>
          <span className="summary-detail">Aucun prix de lot explicite</span>
        </div>
        <div className={`summary-item ${stats.out > 0 ? "tone-danger" : "tone-success"}`}>
          <span className="summary-label">Lots épuisés</span>
          <span className="summary-value">{stats.out}</span>
          <span className="summary-detail">Prix conservés mais stock nul</span>
        </div>
      </div>

      <div className="card">
        <div className="table-scroll">
          <table className="stock-table">
            <thead>
              <tr>
                <th>Article</th>
                <th>Référence du lot</th>
                <th className="num">Stock</th>
                <th>Prix définis</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((row) => {
                const lotPrices = pricesByLot.get(row.key) ?? [];
                return (
                  <tr key={row.key}>
                    <td>
                      <span className="cell-strong">{row.article_name}</span>
                    </td>
                    <td>
                      <span className={`lot-ref${row.reference ? "" : " is-empty"}`}>
                        {row.reference ?? "Sans référence"}
                      </span>
                    </td>
                    <td className="num">
                      {row.quantity_base > 0 ? (
                        <strong>
                          {fmtQty(row.quantity_base)}
                          {row.unit_name ? ` ${row.unit_name}` : ""}
                        </strong>
                      ) : (
                        <span className="stock-badge out">Épuisé</span>
                      )}
                    </td>
                    <td>
                      {lotPrices.length === 0 ? (
                        <span className="catalogue-tag">Prix du catalogue</span>
                      ) : (
                        <div className="price-chips">
                          {lotPrices.map((price) => (
                            <span className="price-chip" key={price.id}>
                              <span className="price-chip-label">
                                {price.packaging_name ?? "Unité de base"}
                              </span>
                              <strong>{fmtMoney(price.unit_price)}</strong>
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="actions">
                      {canManage && (
                        <div className="row-actions">
                          <button
                            type="button"
                            className="secondary with-icon"
                            onClick={() => openEditor(row)}
                          >
                            <Pencil size={15} /> Prix
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td className="empty" colSpan={5}>
                    {loading
                      ? "Chargement..."
                      : "Aucun lot. Les lots apparaissent après une entrée de stock."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {editing && (
        <Modal
          title={`Prix — ${editing.article_name} · ${editing.reference ?? "Sans référence"}`}
          onClose={() => setEditing(null)}
        >
          <div className="form">
            <div className="form-fields">
              <div className="form-hint">
                Laissez vide pour facturer le prix du catalogue. Le prix du lot s'applique aux
                ventes qui sortent ce lot.
              </div>
              <div className="price-grid">
                <div className="price-grid-head">
                  <span>Conditionnement</span>
                  <span className="num">Prix catalogue</span>
                  <span className="num">Prix du lot (Ar)</span>
                </div>
                {drafts.map((draft, index) => {
                  const raw = draft.value.trim();
                  const value = raw === "" ? null : Number(raw.replace(",", "."));
                  const custom = raw !== "";
                  const delta =
                    value !== null && Number.isFinite(value) && draft.catalog_price > 0
                      ? ((value - draft.catalog_price) / draft.catalog_price) * 100
                      : null;
                  return (
                    <div
                      className={`price-grid-row${custom ? " is-custom" : ""}`}
                      key={draft.packaging_id ?? "base"}
                    >
                      <span className="price-label">{draft.label}</span>
                      <span className="num muted price-catalog">
                        <span>{fmtMoney(draft.catalog_price)}</span>
                        {delta !== null && (
                          <span
                            className={`price-delta ${
                              delta > 0.01 ? "up" : delta < -0.01 ? "down" : "flat"
                            }`}
                          >
                            {delta > 0 ? "+" : ""}
                            {delta.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} %
                          </span>
                        )}
                      </span>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        placeholder={String(Math.round(draft.catalog_price * 100) / 100)}
                        value={draft.value}
                        onChange={(event) =>
                          setDrafts((current) =>
                            current.map((item, itemIndex) =>
                              itemIndex === index ? { ...item, value: event.target.value } : item,
                            ),
                          )
                        }
                      />
                    </div>
                  );
                })}
              </div>
              <div className="form-hint">
                {customDraftCount === 0
                  ? "Tous les conditionnements utilisent le prix du catalogue."
                  : `${customDraftCount} conditionnement${
                      customDraftCount > 1 ? "s" : ""
                    } avec un prix de lot spécifique.`}
              </div>
            </div>
            <footer className="form-actions">
              <button
                type="button"
                className="secondary"
                onClick={() => setEditing(null)}
                disabled={busy}
              >
                Annuler
              </button>
              <button
                type="button"
                className="primary with-icon"
                onClick={() => void savePrices()}
                disabled={busy}
              >
                <Tags size={16} /> Enregistrer
              </button>
            </footer>
          </div>
        </Modal>
      )}
    </div>
  );
}
