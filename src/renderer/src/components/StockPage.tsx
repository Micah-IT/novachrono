import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  Pencil,
  Play,
  Trash2,
} from "lucide-react";
import type {
  Article,
  ArticleConsumption,
  ArticlePackaging,
  StockLevel,
  StockLocation,
  StockLot,
  StockLotDetail,
  StockMovementUpdate,
  StockMovementView,
} from "@shared/types";
import { api } from "../api";
import { Modal } from "./Modal";

type StockTab = "levels" | "lots" | "movements";
type StockOperation = "receive" | "issue" | "transfer" | "service";

const quantityFormatter = new Intl.NumberFormat("fr-FR", {
  maximumFractionDigits: 3,
});
const moneyFormatter = new Intl.NumberFormat("fr-FR", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const dateFormatter = new Intl.DateTimeFormat("fr-FR", {
  dateStyle: "short",
  timeStyle: "short",
});

function formatQuantity(value: number): string {
  return quantityFormatter.format(Number(value) || 0);
}

function formatMoney(value: number): string {
  return `${moneyFormatter.format(Number(value) || 0)} Ar`;
}

function formatDate(value: string): string {
  const normalized = value.includes("T") ? value : `${value.replace(" ", "T")}Z`;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? value : dateFormatter.format(date);
}

/** Valeur locale « YYYY-MM-DDTHH:MM » pour un input datetime-local. */
function toDateInputValue(value: string | Date): string {
  const date =
    value instanceof Date
      ? value
      : new Date(value.includes("T") ? value : `${value.replace(" ", "T")}Z`);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

function nowDateInputValue(): string {
  return toDateInputValue(new Date());
}

function parseNumber(raw: string, label: string): number {
  const value = Number(raw.replace(",", "."));
  if (!Number.isFinite(value)) throw new Error(`${label} invalide.`);
  return value;
}

function movementLabel(movement: StockMovementView): string {
  switch (movement.kind) {
    case "in":
      return "Entrée";
    case "out":
      return "Sortie";
    case "transfer_in":
      return "Transfert reçu";
    case "transfer_out":
      return "Transfert envoyé";
    case "adjustment":
      return "Ajustement";
    case "service":
      return movement.service_article_name
        ? `Service — ${movement.service_article_name}`
        : "Service";
    default:
      return movement.kind;
  }
}

function movementLocation(movement: StockMovementView): string {
  if (movement.kind === "transfer_out" && movement.related_location_name) {
    return `${movement.location_name} → ${movement.related_location_name}`;
  }
  if (movement.kind === "transfer_in" && movement.related_location_name) {
    return `${movement.related_location_name} → ${movement.location_name}`;
  }
  return movement.location_name;
}

function statusOf(level: StockLevel): { label: string; className: string } {
  if (level.quantity_base <= 0) {
    return { label: "Rupture", className: "out" };
  }
  if (level.min_stock > 0 && level.quantity_base <= level.min_stock) {
    return { label: "Sous le seuil", className: "low" };
  }
  return { label: "OK", className: "ok" };
}

export default function StockPage() {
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
  const [editingMovement, setEditingMovement] = useState<StockMovementView | null>(
    null,
  );
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  async function load(): Promise<void> {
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
  }

  useEffect(() => {
    void load()
      .catch((reason: unknown) => setError(String(reason)))
      .finally(() => setLoading(false));
  }, []);

  const stockableArticles = useMemo(
    () => articles.filter((article) => article.stockable === 1),
    [articles],
  );

  const services = useMemo(
    () =>
      articles.filter(
        (article) =>
          article.stockable === 0 &&
          consumptions.some((line) => line.article_id === article.id),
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
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }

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
            title={
              locations.length < 2
                ? "Il faut au moins deux emplacements"
                : undefined
            }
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
      </div>

      {error && <div className="error-banner">{error}</div>}

      {noLocation && (
        <div className="info-banner">
          Créez d'abord un emplacement dans <strong>Emplacements</strong> pour
          enregistrer du stock.
        </div>
      )}

      {!noLocation && noStockable && (
        <div className="info-banner">
          Marquez au moins un article « Suivi stock » dans le catalogue pour
          commencer.
        </div>
      )}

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
          onSaved={async () => {
            await load();
          }}
        />
      )}

      {editingMovement && (
        <EditMovementModal
          movement={editingMovement}
          articles={articles}
          locations={locations}
          packagings={packagings}
          onClose={() => setEditingMovement(null)}
          onSaved={async () => {
            await load();
          }}
        />
      )}
    </div>
  );
}

function LevelsTable({
  rows,
  search,
  loading,
}: {
  rows: StockLevel[];
  search: string;
  loading: boolean;
}) {
  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return rows;
    return rows.filter((row) => {
      const status = statusOf(row).label;
      return [row.article_name, row.location_name, row.unit_name ?? "", status]
        .join(" ")
        .toLowerCase()
        .includes(query);
    });
  }, [rows, search]);

  return (
    <div className="card">
      <div className="table-scroll">
        <table className="stock-table">
          <thead>
            <tr>
              <th>Article</th>
              <th>Emplacement</th>
              <th>Quantité</th>
              <th>Valeur</th>
              <th>Seuil</th>
              <th>État</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((row) => {
              const status = statusOf(row);
              return (
                <tr key={`${row.article_id}-${row.location_id}`}>
                  <td title={row.article_name}>{row.article_name}</td>
                  <td title={row.location_name}>{row.location_name}</td>
                  <td>
                    {formatQuantity(row.quantity_base)}
                    {row.unit_name ? ` ${row.unit_name}` : ""}
                  </td>
                  <td>{formatMoney(row.value)}</td>
                  <td>{row.min_stock > 0 ? formatQuantity(row.min_stock) : "—"}</td>
                  <td>
                    <span className={`stock-badge ${status.className}`}>
                      {status.label}
                    </span>
                  </td>
                </tr>
              );
            })}
            {filtered.length === 0 && (
              <tr>
                <td className="empty" colSpan={6}>
                  {loading ? "Chargement..." : "Aucun niveau de stock à afficher"}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="table-footer">
        <span className="pagination-info">
          {filtered.length} ligne{filtered.length > 1 ? "s" : ""}
        </span>
        <span>Les quantités sont exprimées en unité de base.</span>
      </div>
    </div>
  );
}

function LotsTable({
  rows,
  search,
  loading,
}: {
  rows: StockLotDetail[];
  search: string;
  loading: boolean;
}) {
  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return rows;
    return rows.filter((row) => {
      return [
        row.article_name,
        row.reference ?? "",
        row.location_name,
        row.unit_name ?? "",
      ]
        .join(" ")
        .toLowerCase()
        .includes(query);
    });
  }, [rows, search]);

  const totalValue = useMemo(
    () => filtered.reduce((sum, row) => sum + row.value, 0),
    [filtered],
  );

  return (
    <div className="card">
      <div className="table-scroll">
        <table className="stock-table">
          <thead>
            <tr>
              <th>Article</th>
              <th>Lot / Référence</th>
              <th>Emplacement</th>
              <th>Quantité dispo</th>
              <th>Prix unitaire</th>
              <th>Valeur</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((row) => (
              <tr
                key={`${row.article_id}-${row.location_id}-${row.reference ?? ""}-${row.unit_cost_base}`}
              >
                <td title={row.article_name}>{row.article_name}</td>
                <td title={row.reference ?? ""}>
                  {row.reference ?? "Sans référence"}
                </td>
                <td title={row.location_name}>{row.location_name}</td>
                <td>
                  {formatQuantity(row.quantity_base)}
                  {row.unit_name ? ` ${row.unit_name}` : ""}
                </td>
                <td>
                  {formatMoney(row.unit_cost_base)}
                  {row.unit_name ? ` / ${row.unit_name}` : ""}
                </td>
                <td>{formatMoney(row.value)}</td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr>
                <td className="empty" colSpan={6}>
                  {loading ? "Chargement..." : "Aucun lot en stock"}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="table-footer">
        <span className="pagination-info">
          {filtered.length} lot{filtered.length > 1 ? "s" : ""}
        </span>
        <span>
          Valeur totale : <strong>{formatMoney(totalValue)}</strong> · chaque
          prix distinct d'un lot forme une ligne.
        </span>
      </div>
    </div>
  );
}

function MovementsTable({
  rows,
  search,
  loading,
  busy,
  onEdit,
  onRemove,
}: {
  rows: StockMovementView[];
  search: string;
  loading: boolean;
  busy: boolean;
  onEdit: (movement: StockMovementView) => void;
  onRemove: (movement: StockMovementView) => void;
}) {
  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return rows;
    return rows.filter((row) => {
      return [
        row.occurred_at,
        movementLabel(row),
        row.article_name,
        row.location_name,
        row.related_location_name ?? "",
        row.reference ?? "",
        row.note ?? "",
      ]
        .join(" ")
        .toLowerCase()
        .includes(query);
    });
  }, [rows, search]);

  return (
    <div className="card">
      <div className="table-scroll">
        <table className="stock-table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Type</th>
              <th>Article</th>
              <th>Emplacement</th>
              <th>Quantité</th>
              <th>Coût total</th>
              <th>Référence</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((row) => (
              <tr key={row.id}>
                <td>{formatDate(row.occurred_at)}</td>
                <td>{movementLabel(row)}</td>
                <td title={row.article_name}>{row.article_name}</td>
                <td>{movementLocation(row)}</td>
                <td>{formatQuantity(row.quantity_base)}</td>
                <td>{formatMoney(row.total_cost)}</td>
                <td title={row.reference ?? ""}>{row.reference ?? "—"}</td>
                <td className="actions">
                  <div className="row-actions">
                    <button
                      type="button"
                      className="icon-action"
                      title="Modifier"
                      aria-label="Modifier"
                      onClick={() => onEdit(row)}
                    >
                      <Pencil size={16} />
                    </button>
                    <button
                      type="button"
                      className="icon-action danger"
                      title={
                        row.kind === "transfer_in" || row.kind === "transfer_out"
                          ? "Supprimer tout le transfert"
                          : row.kind === "service"
                            ? "Supprimer toute l'exécution du service"
                            : "Supprimer"
                      }
                      aria-label="Supprimer"
                      disabled={busy}
                      onClick={() => onRemove(row)}
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr>
                <td className="empty" colSpan={8}>
                  {loading ? "Chargement..." : "Aucun mouvement de stock"}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="table-footer">
        <span className="pagination-info">
          {filtered.length} mouvement{filtered.length > 1 ? "s" : ""}
        </span>
        <span>Modifier ou supprimer un mouvement recalcule le FIFO.</span>
      </div>
    </div>
  );
}

function OperationModal({
  operation,
  articles,
  locations,
  packagings,
  consumptions,
  levels,
  onClose,
  onSaved,
}: {
  operation: StockOperation;
  articles: Article[];
  locations: StockLocation[];
  packagings: ArticlePackaging[];
  consumptions: ArticleConsumption[];
  levels: StockLevel[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const stockable = useMemo(
    () => articles.filter((article) => article.stockable === 1),
    [articles],
  );
  const services = useMemo(
    () =>
      articles.filter(
        (article) =>
          article.stockable === 0 &&
          consumptions.some((line) => line.article_id === article.id),
      ),
    [articles, consumptions],
  );

  const [articleId, setArticleId] = useState(
    stockable[0] ? String(stockable[0].id) : "",
  );
  const [serviceId, setServiceId] = useState(
    services[0] ? String(services[0].id) : "",
  );
  const [locationId, setLocationId] = useState(
    locations[0] ? String(locations[0].id) : "",
  );
  const [toLocationId, setToLocationId] = useState(
    locations[1] ? String(locations[1].id) : "",
  );
  const [packagingId, setPackagingId] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [unitPrice, setUnitPrice] = useState("0");
  const [occurredAt, setOccurredAt] = useState(nowDateInputValue());
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [lots, setLots] = useState<StockLot[]>([]);
  const [existingReferences, setExistingReferences] = useState<string[]>([]);
  const [lotQuantities, setLotQuantities] = useState<Record<number, string>>({});
  const [issueLot, setIssueLot] = useState("");
  const [serviceLots, setServiceLots] = useState<Record<number, string>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const isService = operation === "service";
  const title =
    operation === "receive"
      ? "Entrée de stock"
      : operation === "issue"
        ? "Sortie de stock"
        : operation === "transfer"
          ? "Transfert de stock"
          : "Exécuter un service";

  useEffect(() => {
    const id = Number(locationId);
    if (!id) {
      setLots([]);
      return;
    }
    let cancelled = false;
    void api.stock
      .lots(id)
      .then((rows) => {
        if (!cancelled) setLots(rows);
      })
      .catch(() => {
        if (!cancelled) setLots([]);
      });
    return () => {
      cancelled = true;
    };
  }, [locationId]);

  useEffect(() => {
    const id = Number(articleId);
    if (!id) {
      setExistingReferences([]);
      return;
    }
    let cancelled = false;
    void api.stock
      .references(id)
      .then((rows) => {
        if (!cancelled) setExistingReferences(rows);
      })
      .catch(() => {
        if (!cancelled) setExistingReferences([]);
      });
    return () => {
      cancelled = true;
    };
  }, [articleId]);

  useEffect(() => {
    setLotQuantities({});
    setIssueLot("");
  }, [articleId, locationId]);

  useEffect(() => {
    setServiceLots({});
  }, [serviceId, locationId]);

  const articleLots = useMemo(
    () => lots.filter((lot) => lot.article_id === Number(articleId)),
    [lots, articleId],
  );

  const articlePackagings = useMemo(
    () =>
      packagings.filter((item) => item.article_id === Number(articleId)),
    [packagings, articleId],
  );

  const selectedPackaging = packagings.find(
    (item) => item.id === Number(packagingId),
  );
  const factor = selectedPackaging?.base_unit_factor ?? 1;
  const quantityNumber = parseNumberSafe(quantity);
  const unitPriceNumber = parseNumberSafe(unitPrice);
  const baseQuantity =
    quantityNumber !== null && quantityNumber > 0 ? quantityNumber * factor : 0;
  const totalCost =
    quantityNumber !== null && quantityNumber > 0 && unitPriceNumber !== null
      ? unitPriceNumber * quantityNumber
      : 0;
  const unitCost =
    factor > 0 && unitPriceNumber !== null ? unitPriceNumber / factor : 0;
  const unitLabel = selectedPackaging
    ? selectedPackaging.name
    : "unité de base";

  const selectedIssueLot =
    issueLot === "" ? null : lots[Number(issueLot)] ?? null;

  const available = useMemo(() => {
    if (selectedIssueLot) return selectedIssueLot.quantity_base;
    const id = Number(articleId);
    const location = Number(locationId);
    return (
      levels.find(
        (level) => level.article_id === id && level.location_id === location,
      )?.quantity_base ?? 0
    );
  }, [levels, articleId, locationId, selectedIssueLot]);

  const serviceLines = useMemo(() => {
    const id = Number(serviceId);
    const location = Number(locationId);
    const count = parseNumberSafe(quantity);
    if (!id || !location || count === null || count <= 0) return [];

    return consumptions
      .filter((line) => line.article_id === id)
      .map((line) => {
        const packaging = packagings.find(
          (item) => item.id === line.consumed_packaging_id,
        );
        const lineFactor = packaging?.base_unit_factor ?? 1;
        const required = line.quantity * lineFactor * count;
        const chosen = serviceLots[line.consumed_article_id];
        const chosenLot =
          chosen !== undefined && chosen !== "" ? lots[Number(chosen)] : null;
        const stock = chosenLot
          ? chosenLot.quantity_base
          : levels.find(
              (level) =>
                level.article_id === line.consumed_article_id &&
                level.location_id === location,
            )?.quantity_base ?? 0;
        const article = articles.find(
          (item) => item.id === line.consumed_article_id,
        );
        return {
          id: line.id,
          consumed_article_id: line.consumed_article_id,
          name: article?.name ?? `Article #${line.consumed_article_id}`,
          required,
          available: stock,
          ok: stock + 1e-9 >= required,
        };
      });
  }, [
    serviceId,
    locationId,
    quantity,
    consumptions,
    packagings,
    levels,
    articles,
    lots,
    serviceLots,
  ]);

  const quantityLabel = isService
    ? "Nombre de services *"
    : selectedPackaging
      ? `Quantité (${selectedPackaging.name}) *`
      : "Quantité (unité de base) *";

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const parsedQuantity = parseNumber(quantity, "Quantité");
      if (operation !== "transfer" && parsedQuantity <= 0) {
        throw new Error("La quantité doit être supérieure à 0.");
      }
      let parsedTotalCost = 0;
      if (operation === "receive") {
        const parsedUnitPrice = parseNumber(unitPrice, "Coût unitaire");
        if (parsedUnitPrice < 0) {
          throw new Error("Le coût unitaire ne peut pas être négatif.");
        }
        parsedTotalCost = parsedUnitPrice * parsedQuantity;
      }
      if (!locationId) throw new Error("Choisissez un emplacement.");
      if (!occurredAt) throw new Error("Choisissez la date du mouvement.");
      const packaging = packagingId ? Number(packagingId) : null;

      if (operation === "receive") {
        if (!articleId) throw new Error("Choisissez un article.");
        await api.stock.receive({
          article_id: Number(articleId),
          location_id: Number(locationId),
          packaging_id: packaging,
          quantity: parsedQuantity,
          total_cost: parsedTotalCost,
          occurred_at: occurredAt,
          reference: reference.trim() || null,
          note: note.trim() || null,
        });
      } else if (operation === "issue") {
        if (!articleId) throw new Error("Choisissez un article.");
        await api.stock.issue({
          article_id: Number(articleId),
          location_id: Number(locationId),
          packaging_id: packaging,
          quantity: parsedQuantity,
          occurred_at: occurredAt,
          reference: selectedIssueLot ? selectedIssueLot.reference : null,
          lot_locked: selectedIssueLot !== null,
          note: note.trim() || null,
        });
      } else if (operation === "transfer") {
        if (!articleId) throw new Error("Choisissez un article.");
        if (!toLocationId) throw new Error("Choisissez l'emplacement d'arrivée.");
        if (locationId === toLocationId) {
          throw new Error("Les emplacements de départ et d'arrivée doivent être différents.");
        }
        const lines = articleLots
          .map((lot) => {
            const raw = lotQuantities[lots.indexOf(lot)] ?? "";
            return {
              reference: lot.reference,
              quantity: parseNumberSafe(raw) ?? 0,
            };
          })
          .filter((line) => line.quantity > 0);
        if (lines.length === 0) {
          throw new Error(
            "Indiquez la quantité à transférer pour au moins un lot.",
          );
        }
        const total = lines.reduce((sum, line) => sum + line.quantity, 0);
        await api.stock.transfer({
          article_id: Number(articleId),
          from_location_id: Number(locationId),
          to_location_id: Number(toLocationId),
          packaging_id: null,
          quantity: total,
          lots: lines,
          occurred_at: occurredAt,
          note: note.trim() || null,
        });
      } else {
        if (!serviceId) throw new Error("Choisissez un service.");
        const lotSelections = serviceLines
          .map((line) => {
            const value = serviceLots[line.consumed_article_id] ?? "";
            const lot = value === "" ? null : lots[Number(value)];
            if (!lot) return null;
            return {
              consumed_article_id: line.consumed_article_id,
              reference: lot.reference,
              locked: true,
            };
          })
          .filter(
            (
              line,
            ): line is {
              consumed_article_id: number;
              reference: string | null;
              locked: boolean;
            } => line !== null,
          );
        await api.stock.runService({
          service_article_id: Number(serviceId),
          location_id: Number(locationId),
          quantity: parsedQuantity,
          lots: lotSelections,
          occurred_at: occurredAt,
          note: note.trim() || null,
        });
      }

      await onSaved();
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={title} onClose={onClose}>
      <form className="form" onSubmit={(event) => void submit(event)}>
        <div className="form-fields">
          <label>
            <span>Date du mouvement *</span>
            <input
              type="datetime-local"
              value={occurredAt}
              onChange={(event) => setOccurredAt(event.target.value)}
            />
          </label>

          {isService ? (
            <label>
              <span>Service *</span>
              <select
                value={serviceId}
                onChange={(event) => setServiceId(event.target.value)}
              >
                <option value="">—</option>
                {services.map((service) => (
                  <option key={service.id} value={service.id}>
                    {service.name}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <label>
              <span>Article *</span>
              <select
                value={articleId}
                onChange={(event) => {
                  setArticleId(event.target.value);
                  setPackagingId("");
                }}
              >
                <option value="">—</option>
                {stockable.map((article) => (
                  <option key={article.id} value={article.id}>
                    {article.name}
                  </option>
                ))}
              </select>
            </label>
          )}

          <label>
            <span>
              {operation === "transfer" ? "Emplacement de départ *" : "Emplacement *"}
            </span>
            <select
              value={locationId}
              onChange={(event) => {
                const next = event.target.value;
                setLocationId(next);
                if (operation === "transfer" && next === toLocationId) {
                  const alternative = locations.find(
                    (location) => String(location.id) !== next,
                  );
                  setToLocationId(alternative ? String(alternative.id) : "");
                }
              }}
            >
              <option value="">—</option>
              {locations.map((location) => (
                <option key={location.id} value={location.id}>
                  {location.name}
                </option>
              ))}
            </select>
          </label>

          {operation === "transfer" && (
            <label>
              <span>Emplacement d'arrivée *</span>
              <select
                value={toLocationId}
                onChange={(event) => setToLocationId(event.target.value)}
              >
                <option value="">—</option>
                {locations
                  .filter((location) => String(location.id) !== locationId)
                  .map((location) => (
                    <option key={location.id} value={location.id}>
                      {location.name}
                    </option>
                  ))}
              </select>
            </label>
          )}

          {!isService && operation !== "transfer" && (
            <label>
              <span>Conditionnement</span>
              <select
                value={packagingId}
                onChange={(event) => setPackagingId(event.target.value)}
              >
                <option value="">Unité de base</option>
                {articlePackagings.map((packaging) => (
                  <option key={packaging.id} value={packaging.id}>
                    {packaging.name} ({formatQuantity(packaging.base_unit_factor)}{" "}
                    unités)
                  </option>
                ))}
              </select>
            </label>
          )}

          {operation !== "transfer" && (
            <label>
              <span>{quantityLabel}</span>
              <input
                type="number"
                min="0"
                step="any"
                value={quantity}
                onChange={(event) => setQuantity(event.target.value)}
              />
            </label>
          )}

          {operation === "issue" && articleLots.length > 0 && (
            <label>
              <span>Lot à sortir</span>
              <select
                value={issueLot}
                onChange={(event) => setIssueLot(event.target.value)}
              >
                <option value="">FIFO — lot le plus ancien</option>
                {articleLots.map((lot) => (
                  <option
                    key={`${lot.article_id}-${lots.indexOf(lot)}`}
                    value={String(lots.indexOf(lot))}
                  >
                    {lot.reference ?? "Sans référence"} —{" "}
                    {formatQuantity(lot.quantity_base)} dispo.
                  </option>
                ))}
              </select>
            </label>
          )}

          {operation === "receive" && (
            <label>
              <span>Coût unitaire (Ar / {unitLabel}) *</span>
              <input
                type="number"
                min="0"
                step="any"
                value={unitPrice}
                onChange={(event) => setUnitPrice(event.target.value)}
              />
            </label>
          )}

          {operation === "receive" &&
            baseQuantity > 0 &&
            unitPriceNumber !== null && (
              <div className="form-hint">
                Total : {formatMoney(totalCost)} Ar ·{" "}
                {formatQuantity(baseQuantity)} unité(s) de base ·{" "}
                {formatMoney(unitCost)} Ar / unité de base.
              </div>
            )}

          {operation !== "receive" && operation !== "service" && (
            <div className="form-hint">
              Disponible à cet emplacement : {formatQuantity(available)} unité(s)
              de base.
            </div>
          )}

          {operation === "transfer" && (
            <div className="service-preview">
              <strong>Lots à transférer (unités de base)</strong>
              {articleLots.map((lot) => {
                const index = lots.indexOf(lot);
                return (
                  <label key={`${lot.article_id}-${index}`}>
                    <span>
                      {lot.reference ?? "Sans référence"} · dispo{" "}
                      {formatQuantity(lot.quantity_base)}
                    </span>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      placeholder="0"
                      value={lotQuantities[index] ?? ""}
                      onChange={(event) =>
                        setLotQuantities((current) => ({
                          ...current,
                          [index]: event.target.value,
                        }))
                      }
                    />
                  </label>
                );
              })}
              {articleLots.length === 0 && (
                <div className="form-hint">
                  Aucun lot disponible à cet emplacement.
                </div>
              )}
            </div>
          )}

          {isService && serviceLines.length > 0 && (
            <div className="service-preview">
              <strong>Consommation prévue</strong>
              {serviceLines.map((line) => (
                <div
                  key={line.id}
                  className={line.ok ? "service-line ok" : "service-line bad"}
                >
                  <span>{line.name}</span>
                  <span>
                    {formatQuantity(line.required)} requis /{" "}
                    {formatQuantity(line.available)} dispo.
                  </span>
                  <select
                    value={serviceLots[line.consumed_article_id] ?? ""}
                    onChange={(event) =>
                      setServiceLots((current) => ({
                        ...current,
                        [line.consumed_article_id]: event.target.value,
                      }))
                    }
                  >
                    <option value="">FIFO (défaut)</option>
                    {lots
                      .map((lot, index) => ({ lot, index }))
                      .filter(
                        ({ lot }) =>
                          lot.article_id === line.consumed_article_id,
                      )
                      .map(({ lot, index }) => (
                        <option key={index} value={String(index)}>
                          {lot.reference ?? "Sans référence"} (
                          {formatQuantity(lot.quantity_base)})
                        </option>
                      ))}
                  </select>
                </div>
              ))}
            </div>
          )}

          {operation === "receive" && (
            <label>
              <span>Référence du lot</span>
              <input
                type="text"
                list="stock-reference-options"
                value={reference}
                placeholder="Nouvelle ou existante"
                onChange={(event) => setReference(event.target.value)}
              />
              <datalist id="stock-reference-options">
                {existingReferences.map((item) => (
                  <option key={item} value={item} />
                ))}
              </datalist>
            </label>
          )}

          <label>
            <span>Note</span>
            <textarea
              rows={2}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>

          {error && <div className="error-banner">{error}</div>}
        </div>

        <footer className="form-actions">
          <button type="button" className="secondary" onClick={onClose}>
            Annuler
          </button>
          <button type="submit" className="primary" disabled={busy}>
            Enregistrer
          </button>
        </footer>
      </form>
    </Modal>
  );
}

function EditMovementModal({
  movement,
  articles,
  locations,
  packagings,
  onClose,
  onSaved,
}: {
  movement: StockMovementView;
  articles: Article[];
  locations: StockLocation[];
  packagings: ArticlePackaging[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const isService = movement.kind === "service";
  const isTransfer =
    movement.kind === "transfer_in" || movement.kind === "transfer_out";
  const article = articles.find((item) => item.id === movement.article_id);
  const location = locations.find((item) => item.id === movement.location_id);
  const articlePackagings = packagings.filter(
    (item) => item.article_id === movement.article_id,
  );

  const [packagingId, setPackagingId] = useState(
    movement.packaging_id ? String(movement.packaging_id) : "",
  );
  const initialQuantity =
    movement.packaging_id && movement.input_quantity !== null
      ? movement.input_quantity
      : movement.quantity_base;
  const [quantity, setQuantity] = useState(String(initialQuantity));
  const [unitPrice, setUnitPrice] = useState(
    initialQuantity > 0
      ? String(Number((movement.total_cost / initialQuantity).toFixed(6)))
      : "0",
  );
  const [occurredAt, setOccurredAt] = useState(
    toDateInputValue(movement.occurred_at),
  );
  const [reference, setReference] = useState(movement.reference ?? "");
  const [existingReferences, setExistingReferences] = useState<string[]>([]);
  const [note, setNote] = useState(movement.note ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void api.stock
      .references(movement.article_id)
      .then((rows) => {
        if (!cancelled) setExistingReferences(rows);
      })
      .catch(() => {
        if (!cancelled) setExistingReferences([]);
      });
    return () => {
      cancelled = true;
    };
  }, [movement.article_id]);

  const selectedPackaging = packagings.find(
    (item) => item.id === Number(packagingId),
  );
  const factor = selectedPackaging?.base_unit_factor ?? 1;
  const quantityNumber = parseNumberSafe(quantity);
  const unitPriceNumber = parseNumberSafe(unitPrice);
  const baseQuantity =
    quantityNumber !== null && quantityNumber > 0 ? quantityNumber * factor : 0;
  const totalCost =
    quantityNumber !== null && quantityNumber > 0 && unitPriceNumber !== null
      ? unitPriceNumber * quantityNumber
      : 0;
  const unitCost =
    factor > 0 && unitPriceNumber !== null ? unitPriceNumber / factor : 0;
  const unitLabel = selectedPackaging
    ? selectedPackaging.name
    : "unité de base";

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (!occurredAt) throw new Error("Choisissez la date du mouvement.");
      const payload: StockMovementUpdate = {
        occurred_at: occurredAt,
        note: note.trim() || null,
      };

      if (!isService) {
        const nextReference = reference.trim() || null;
        const referenceChanged = nextReference !== movement.reference;
        let lotLocked = movement.reference_locked === 1;
        if (movement.kind === "in") {
          lotLocked = false;
        } else if (isTransfer) {
          lotLocked = movement.reference_locked === 1 || nextReference !== null;
        } else if (referenceChanged) {
          lotLocked = nextReference !== null;
        }
        payload.reference = nextReference;
        payload.lot_locked = lotLocked;
      }

      if (!isService) {
        const parsedQuantity = parseNumber(quantity, "Quantité");
        if (parsedQuantity <= 0) {
          throw new Error("La quantité doit être supérieure à 0.");
        }
        payload.quantity = parsedQuantity;
        payload.packaging_id = packagingId ? Number(packagingId) : null;

        if (movement.kind === "in") {
          const parsedUnitPrice = parseNumber(unitPrice, "Coût unitaire");
          if (parsedUnitPrice < 0) {
            throw new Error("Le coût unitaire ne peut pas être négatif.");
          }
          payload.total_cost = parsedUnitPrice * parsedQuantity;
        }
      }

      await api.stock.updateMovement(movement.id, payload);
      await onSaved();
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Modifier le mouvement" onClose={onClose}>
      <form className="form" onSubmit={(event) => void submit(event)}>
        <div className="form-fields">
          <label>
            <span>Date du mouvement *</span>
            <input
              type="datetime-local"
              value={occurredAt}
              onChange={(event) => setOccurredAt(event.target.value)}
            />
          </label>

          <div className="form-hint">
            {article?.name ?? `Article #${movement.article_id}`} —{" "}
            {location?.name ?? `Emplacement #${movement.location_id}`}
            {isTransfer && movement.related_location_name
              ? movement.kind === "transfer_out"
                ? ` · ${movement.location_name} → ${movement.related_location_name}`
                : ` · ${movement.related_location_name} → ${movement.location_name}`
              : ""}
          </div>

          {isService ? (
            <div className="form-hint">
              La quantité consommée découle de la recette du service ; seules la
              date, la référence et la note sont modifiables.
            </div>
          ) : (
            <>
              <label>
                <span>Conditionnement</span>
                <select
                  value={packagingId}
                  onChange={(event) => setPackagingId(event.target.value)}
                >
                  <option value="">Unité de base</option>
                  {articlePackagings.map((packaging) => (
                    <option key={packaging.id} value={packaging.id}>
                      {packaging.name} ({formatQuantity(packaging.base_unit_factor)}{" "}
                      unités)
                    </option>
                  ))}
                </select>
              </label>

              <label>
                <span>
                  {selectedPackaging
                    ? `Quantité (${selectedPackaging.name}) *`
                    : "Quantité (unité de base) *"}
                </span>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={quantity}
                  onChange={(event) => setQuantity(event.target.value)}
                />
              </label>

              {movement.kind === "in" && (
                <>
                  <label>
                    <span>Coût unitaire (Ar / {unitLabel}) *</span>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={unitPrice}
                      onChange={(event) => setUnitPrice(event.target.value)}
                    />
                  </label>
                  {baseQuantity > 0 && unitPriceNumber !== null && (
                    <div className="form-hint">
                      Total : {formatMoney(totalCost)} Ar ·{" "}
                      {formatQuantity(baseQuantity)} unité(s) de base ·{" "}
                      {formatMoney(unitCost)} Ar / unité de base.
                    </div>
                  )}
                </>
              )}
            </>
          )}

          {!isService && (
            <label>
              <span>
                {movement.kind === "in"
                  ? "Référence du lot"
                  : isTransfer
                    ? "Référence du lot transféré"
                    : "Lot ciblé"}
              </span>
              <input
                type="text"
                list="edit-stock-references"
                value={reference}
                placeholder={
                  movement.kind === "out" ? "Vide = FIFO" : "Nouvelle ou existante"
                }
                onChange={(event) => setReference(event.target.value)}
              />
              <datalist id="edit-stock-references">
                {existingReferences.map((item) => (
                  <option key={item} value={item} />
                ))}
              </datalist>
            </label>
          )}

          {movement.kind === "out" && (
            <div className="form-hint">
              Laisser vide pour consommer le lot le plus ancien (FIFO).
            </div>
          )}

          <label>
            <span>Note</span>
            <textarea
              rows={2}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>

          {error && <div className="error-banner">{error}</div>}
        </div>

        <footer className="form-actions">
          <button type="button" className="secondary" onClick={onClose}>
            Annuler
          </button>
          <button type="submit" className="primary" disabled={busy}>
            Enregistrer
          </button>
        </footer>
      </form>
    </Modal>
  );
}

function parseNumberSafe(raw: string): number | null {
  const value = Number(raw.replace(",", "."));
  return Number.isFinite(value) ? value : null;
}
