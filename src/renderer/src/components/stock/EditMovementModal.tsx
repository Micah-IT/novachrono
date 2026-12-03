import { useEffect, useState, type FormEvent } from "react";
import type {
  Article,
  ArticlePackaging,
  StockLocation,
  StockMovementUpdate,
  StockMovementView,
} from "@shared/types";
import { api } from "../../api";
import { Modal } from "../Modal";
import {
  formatMoney,
  formatQuantity,
  parseNumber,
  parseNumberSafe,
  toDateInputValue,
} from "./stock-format";

interface EditMovementModalProps {
  movement: StockMovementView;
  articles: Article[];
  locations: StockLocation[];
  packagings: ArticlePackaging[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}

export function EditMovementModal({
  movement,
  articles,
  locations,
  packagings,
  onClose,
  onSaved,
}: EditMovementModalProps) {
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
