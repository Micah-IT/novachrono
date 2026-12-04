import type { StockLevel, StockMovementView } from "@shared/types";

export type StockTab = "levels" | "lots" | "movements";
export type StockOperation = "receive" | "issue" | "transfer" | "service";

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

function pad(part: number): string {
  return String(part).padStart(2, "0");
}

export function formatQuantity(value: number): string {
  return quantityFormatter.format(Number(value) || 0);
}

export function formatMoney(value: number): string {
  return `${moneyFormatter.format(Number(value) || 0)} Ar`;
}

export function formatDate(value: string): string {
  const normalized = value.includes("T") ? value : `${value.replace(" ", "T")}Z`;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? value : dateFormatter.format(date);
}

/** Valeur locale « YYYY-MM-DDTHH:MM » pour un input datetime-local. */
export function toDateInputValue(value: string | Date): string {
  const date =
    value instanceof Date
      ? value
      : new Date(value.includes("T") ? value : `${value.replace(" ", "T")}Z`);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

export function nowDateInputValue(): string {
  return toDateInputValue(new Date());
}

export function parseNumber(raw: string, label: string): number {
  const value = Number(raw.replace(",", "."));
  if (!Number.isFinite(value)) throw new Error(`${label} invalide.`);
  return value;
}

export function parseNumberSafe(raw: string): number | null {
  const value = Number(raw.replace(",", "."));
  return Number.isFinite(value) ? value : null;
}

export function movementLabel(movement: StockMovementView): string {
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

export function movementLocation(movement: StockMovementView): string {
  if (movement.kind === "transfer_out" && movement.related_location_name) {
    return `${movement.location_name} → ${movement.related_location_name}`;
  }
  if (movement.kind === "transfer_in" && movement.related_location_name) {
    return `${movement.related_location_name} → ${movement.location_name}`;
  }
  return movement.location_name;
}

export function statusOf(level: StockLevel): { label: string; className: string } {
  if (level.quantity_base <= 0) {
    return { label: "Rupture", className: "out" };
  }
  if (level.min_stock > 0 && level.quantity_base <= level.min_stock) {
    return { label: "Sous le seuil", className: "low" };
  }
  return { label: "OK", className: "ok" };
}
