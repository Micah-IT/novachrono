import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine, Play } from "lucide-react";
import type {
  Article,
  ArticleConsumption,
  ArticlePackaging,
  StockLevel,
  StockLocation,
  StockLotDetail,
  StockMovementView,
} from "@shared/types";
import { api } from "../api";
import { useAuth } from "../auth";
import { errorMessage } from "../errors";
import { EditMovementModal } from "./stock/EditMovementModal";
import { LevelsTable } from "./stock/LevelsTable";
import { LotsTable } from "./stock/LotsTable";
import { MovementsTable } from "./stock/MovementsTable";
import { OperationModal } from "./stock/OperationModal";
import type { StockOperation, StockTab } from "./stock/stock-format";
import { formatMoney, statusOf } from "./stock/stock-format";

export default function StockPage() {
  const { can } = useAuth();
  const canManage = can("stock.manage");
  const [levels, setLevels] = useState<StockLevel[]>([]);
  const [lotDetails, setLotDetails] = useState<StockLotDetail[]>([]);
  const [movements, setMovements] = useState<StockMovementView[]>([]);
  const [locations, setLocations] = useState<StockLocation[]>([]);
  const [articles, setArticles] = useState<Article[]>([]);
  const [packagings, setPackagings] = useState<ArticlePackaging[]>([]);
  const [consumptions, setConsumptions] = useState<ArticleConsumption[]>([]);
  const [tab, setTab] = useState<StockTab>("levels");
  const [search, setSearch] = useState("");
  const [operation, setOperation] = useState<StockOperation | null>(null);
  const [editingMovement, setEditingMovement] = useState<StockMovementView | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (): Promise<void> => {
    const [
      levelRows,
      lotRows,
      movementRows,
      locationRows,
      articleRows,
      packagingRows,
      consumptionRows,
    ] = await Promise.all([
      api.stock.levels(),
      api.stock.lotDetails(),
      api.stock.movements(),
      api.stockLocations.list(),
      api.articles.list(),
      api.articlePackaging.list(),
      api.articleConsumptions.list(),
    ]);
    setLevels(levelRows);
    setLotDetails(lotRows);
    setMovements(movementRows);
    setLocations(locationRows);
    setArticles(articleRows);
    setPackagings(packagingRows);
    setConsumptions(consumptionRows);
  }, []);

  useEffect(() => {
    let cancelled = false;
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

  const stockableArticles = useMemo(
    () => articles.filter((article) => article.stockable === 1),
    [articles],
  );

  const services = useMemo(
    () =>
      articles.filter(
        (article) =>
          article.stockable === 0 && consumptions.some((line) => line.article_id === article.id),
      ),
    [articles, consumptions],
  );

  const noLocation = locations.length === 0;
  const noStockable = stockableArticles.length === 0;
  const noService = services.length === 0;

  async function removeMovement(movement: StockMovementView): Promise<void> {
    const message =
      movement.kind === "transfer_in" || movement.kind === "transfer_out"
        ? "Supprimer ce transfert (les deux mouvements) ?"
        : movement.kind === "service"
          ? "Supprimer toute l'exécution de ce service ?"
          : "Supprimer ce mouvement de stock ?";
    if (!window.confirm(message)) return;

    setBusy(true);
    setError("");
    try {
      await api.stock.removeMovement(movement.id);
      await load();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  const stockStats = useMemo(() => {
    let value = 0;
    let low = 0;
    let out = 0;
    const articles = new Set<number>();
    for (const level of levels) {
      value += level.value;
      articles.add(level.article_id);
      const status = statusOf(level);
      if (status.className === "low") low += 1;
      else if (status.className === "out") out += 1;
    }
    return { value, articles: articles.size, low, out };
  }, [levels]);

  return (
    <div className="stock-page">
      <div className="page-header">
        <div className="page-heading">
          <h1>Stock</h1>
          <p>Niveaux FIFO, entrées, sorties, transferts et services</p>
        </div>
        <div className="page-spacer" />
        <input
          className="search"
          type="search"
          value={search}
          placeholder={
            tab === "levels"
              ? "Rechercher un article, un emplacement..."
              : tab === "lots"
                ? "Rechercher un article, un lot, un emplacement..."
                : "Rechercher un mouvement..."
          }
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>

      <div className="stock-toolbar">
        <div className="tabs" role="tablist" aria-label="Vue du stock">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "levels"}
            className={tab === "levels" ? "tab active" : "tab"}
            onClick={() => setTab("levels")}
          >
            Niveaux
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "lots"}
            className={tab === "lots" ? "tab active" : "tab"}
            onClick={() => setTab("lots")}
          >
            Lots
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "movements"}
            className={tab === "movements" ? "tab active" : "tab"}
            onClick={() => setTab("movements")}
          >
            Mouvements
          </button>
        </div>
        <div className="page-spacer" />
        {canManage && (
          <div className="stock-actions">
            <button
              type="button"
              className="secondary with-icon"
              disabled={noLocation || noStockable}
              title={noLocation ? "Créez d'abord un emplacement" : undefined}
              onClick={() => setOperation("receive")}
            >
              <ArrowDownToLine size={16} />
              Entrée
            </button>
            <button
              type="button"
              className="secondary with-icon"
              disabled={noLocation || noStockable}
              title={noLocation ? "Créez d'abord un emplacement" : undefined}
              onClick={() => setOperation("issue")}
            >
              <ArrowUpFromLine size={16} />
              Sortie
            </button>
            <button
              type="button"
              className="secondary with-icon"
              disabled={locations.length < 2 || noStockable}
              title={locations.length < 2 ? "Il faut au moins deux emplacements" : undefined}
              onClick={() => setOperation("transfer")}
            >
              <ArrowLeftRight size={16} />
              Transfert
            </button>
            <button
              type="button"
              className="secondary with-icon"
              disabled={noLocation || noService}
              title={noService ? "Aucun service avec des consommations" : undefined}
              onClick={() => setOperation("service")}
            >
              <Play size={16} />
              Exécuter un service
            </button>
          </div>
        )}
      </div>

      {error && <div className="error-banner">{error}</div>}

      {noLocation && (
        <div className="info-banner">
          Créez d'abord un emplacement dans <strong>Emplacements</strong> pour enregistrer du stock.
        </div>
      )}

      {!noLocation && noStockable && (
        <div className="info-banner">
          Marquez au moins un article « Suivi stock » dans le catalogue pour commencer.
        </div>
      )}

      <div className="summary-strip">
        <div className="summary-item tone-success">
          <span className="summary-label">Valeur du stock</span>
          <span className="summary-value">{formatMoney(stockStats.value)}</span>
          <span className="summary-detail">Valorisation FIFO des niveaux</span>
        </div>
        <div className="summary-item tone-info">
          <span className="summary-label">Articles en stock</span>
          <span className="summary-value">{stockStats.articles}</span>
          <span className="summary-detail">Articles avec un niveau suivi</span>
        </div>
        <div className={`summary-item ${stockStats.low > 0 ? "tone-warn" : "tone-success"}`}>
          <span className="summary-label">Sous le seuil</span>
          <span className="summary-value">{stockStats.low}</span>
          <span className="summary-detail">Niveaux à réapprovisionner</span>
        </div>
        <div className={`summary-item ${stockStats.out > 0 ? "tone-danger" : "tone-success"}`}>
          <span className="summary-label">En rupture</span>
          <span className="summary-value">{stockStats.out}</span>
          <span className="summary-detail">Niveaux à quantité nulle</span>
        </div>
      </div>

      {tab === "levels" ? (
        <LevelsTable rows={levels} search={search} loading={loading} />
      ) : tab === "lots" ? (
        <LotsTable rows={lotDetails} search={search} loading={loading} />
      ) : (
        <MovementsTable
          rows={movements}
          search={search}
          loading={loading}
          busy={busy}
          canManage={canManage}
          onEdit={setEditingMovement}
          onRemove={(movement) => void removeMovement(movement)}
        />
      )}

      {operation && (
        <OperationModal
          operation={operation}
          articles={articles}
          locations={locations}
          packagings={packagings}
          consumptions={consumptions}
          levels={levels}
          onClose={() => setOperation(null)}
          onSaved={load}
        />
      )}

      {editingMovement && (
        <EditMovementModal
          movement={editingMovement}
          articles={articles}
          locations={locations}
          packagings={packagings}
          onClose={() => setEditingMovement(null)}
          onSaved={load}
        />
      )}
    </div>
  );
}
