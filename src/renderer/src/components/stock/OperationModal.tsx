import { useEffect, useMemo, useState, type FormEvent } from "react";
import type {
  Article,
  ArticleConsumption,
  ArticlePackaging,
  StockLevel,
  StockLocation,
  StockLot,
} from "@shared/types";
import { api } from "../../api";
import { Modal } from "../Modal";
import {
  formatMoney,
  formatQuantity,
  nowDateInputValue,
  parseNumber,
  parseNumberSafe,
  type StockOperation,
} from "./stock-format";

interface OperationModalProps {
  operation: StockOperation;
  articles: Article[];
  locations: StockLocation[];
  packagings: ArticlePackaging[];
  consumptions: ArticleConsumption[];
  levels: StockLevel[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}

function lotKey(lot: StockLot): string {
  return `${lot.article_id}::${lot.reference ?? ""}`;
}

export function OperationModal({
  operation,
  articles,
  locations,
  packagings,
  consumptions,
  levels,
  onClose,
  onSaved,
}: OperationModalProps) {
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
  const [lotQuantities, setLotQuantities] = useState<Record<string, string>>({});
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
    issueLot === "" ? null : lots.find((lot) => lotKey(lot) === issueLot) ?? null;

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
          chosen !== undefined && chosen !== ""
            ? lots.find((lot) => lotKey(lot) === chosen)
            : null;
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
            const raw = lotQuantities[lotKey(lot)] ?? "";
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
            const lot = value === "" ? null : lots.find((item) => lotKey(item) === value);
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
                  <option key={lotKey(lot)} value={lotKey(lot)}>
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
                const key = lotKey(lot);
                return (
                  <label key={key}>
                    <span>
                      {lot.reference ?? "Sans référence"} · dispo{" "}
                      {formatQuantity(lot.quantity_base)}
                    </span>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      placeholder="0"
                      value={lotQuantities[key] ?? ""}
                      onChange={(event) =>
                        setLotQuantities((current) => ({
                          ...current,
                          [key]: event.target.value,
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
                      .filter((lot) => lot.article_id === line.consumed_article_id)
                      .map((lot) => (
                        <option key={lotKey(lot)} value={lotKey(lot)}>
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
