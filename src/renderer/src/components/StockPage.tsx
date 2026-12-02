import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  Play,
} from "lucide-react";
import type {
  Article,
  ArticleConsumption,
  ArticlePackaging,
  StockLevel,
  StockLocation,
  StockMovementView,
} from "@shared/types";
import { api } from "../api";
import { Modal } from "./Modal";

type StockTab = "levels" | "movements";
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
  const [movements, setMovements] = useState<StockMovementView[]>([]);
  const [locations, setLocations] = useState<StockLocation[]>([]);
  const [articles, setArticles] = useState<Article[]>([]);
  const [packagings, setPackagings] = useState<ArticlePackaging[]>([]);
  const [consumptions, setConsumptions] = useState<ArticleConsumption[]>([]);
  const [tab, setTab] = useState<StockTab>("levels");
  const [search, setSearch] = useState("");
  const [operation, setOperation] = useState<StockOperation | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  async function load(): Promise<void> {
    const [levelRows, movementRows, locationRows, articleRows, packagingRows, consumptionRows] =
      await Promise.all([
        api.stock.levels(),
        api.stock.movements(),
        api.stockLocations.list(),
        api.articles.list(),
        api.articlePackaging.list(),
        api.articleConsumptions.list(),
      ]);
    setLevels(levelRows);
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
      ) : (
        <MovementsTable rows={movements} search={search} loading={loading} />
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

function MovementsTable({
  rows,
  search,
  loading,
}: {
  rows: StockMovementView[];
  search: string;
  loading: boolean;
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
              <th>Coût</th>
              <th>Référence</th>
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
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr>
                <td className="empty" colSpan={7}>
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
        <span>Journal immuable, ordre FIFO.</span>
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
  const [totalCost, setTotalCost] = useState("0");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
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
  const costNumber = parseNumberSafe(totalCost);
  const baseQuantity =
    quantityNumber !== null && quantityNumber > 0 ? quantityNumber * factor : 0;
  const unitCost =
    baseQuantity > 0 && costNumber !== null ? costNumber / baseQuantity : 0;

  const available = useMemo(() => {
    const id = Number(articleId);
    const location = Number(locationId);
    return (
      levels.find(
        (level) => level.article_id === id && level.location_id === location,
      )?.quantity_base ?? 0
    );
  }, [levels, articleId, locationId]);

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
        const stock =
          levels.find(
            (level) =>
              level.article_id === line.consumed_article_id &&
              level.location_id === location,
          )?.quantity_base ?? 0;
        const article = articles.find(
          (item) => item.id === line.consumed_article_id,
        );
        return {
          id: line.id,
          name: article?.name ?? `Article #${line.consumed_article_id}`,
          required,
          available: stock,
          ok: stock + 1e-9 >= required,
        };
      });
  }, [serviceId, locationId, quantity, consumptions, packagings, levels, articles]);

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
      if (parsedQuantity <= 0) throw new Error("La quantité doit être supérieure à 0.");
      const parsedCost = parseNumber(totalCost, "Coût total");
      if (parsedCost < 0) throw new Error("Le coût total ne peut pas être négatif.");
      if (!locationId) throw new Error("Choisissez un emplacement.");
      const packaging = packagingId ? Number(packagingId) : null;

      if (operation === "receive") {
        if (!articleId) throw new Error("Choisissez un article.");
        await api.stock.receive({
          article_id: Number(articleId),
          location_id: Number(locationId),
          packaging_id: packaging,
          quantity: parsedQuantity,
          total_cost: parsedCost,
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
          reference: reference.trim() || null,
          note: note.trim() || null,
        });
      } else if (operation === "transfer") {
        if (!articleId) throw new Error("Choisissez un article.");
        if (!toLocationId) throw new Error("Choisissez l'emplacement d'arrivée.");
        if (locationId === toLocationId) {
          throw new Error("Les emplacements de départ et d'arrivée doivent être différents.");
        }
        await api.stock.transfer({
          article_id: Number(articleId),
          from_location_id: Number(locationId),
          to_location_id: Number(toLocationId),
          packaging_id: packaging,
          quantity: parsedQuantity,
          reference: reference.trim() || null,
          note: note.trim() || null,
        });
      } else {
        if (!serviceId) throw new Error("Choisissez un service.");
        await api.stock.runService({
          service_article_id: Number(serviceId),
          location_id: Number(locationId),
          quantity: parsedQuantity,
          reference: reference.trim() || null,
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

          {!isService && (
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

          {operation === "receive" && (
            <label>
              <span>Coût total (Ar) *</span>
              <input
                type="number"
                min="0"
                step="any"
                value={totalCost}
                onChange={(event) => setTotalCost(event.target.value)}
              />
            </label>
          )}

          {operation === "receive" && baseQuantity > 0 && (
            <div className="form-hint">
              Équivalent : {formatQuantity(baseQuantity)} unité(s) de base · coût
              unitaire : {formatMoney(unitCost)}
            </div>
          )}

          {operation !== "receive" && operation !== "service" && (
            <div className="form-hint">
              Disponible à cet emplacement : {formatQuantity(available)} unité(s)
              de base.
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
                </div>
              ))}
            </div>
          )}

          <label>
            <span>Référence</span>
            <input
              type="text"
              value={reference}
              onChange={(event) => setReference(event.target.value)}
            />
          </label>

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
