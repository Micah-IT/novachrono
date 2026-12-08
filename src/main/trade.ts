import type { DatabaseSync } from "node:sqlite";
import {
  assertPaymentDayNotClosed,
  requireOpenCashDay,
  requireOpenCashDayForDate,
} from "./cash.ts";
import type {
  CreateTradeDocumentInput,
  CreateTradePaymentInput,
  QuickSaleInput,
  QuickSaleResult,
  TradeDocument,
  TradeDocumentView,
  TradeKind,
  TradeLineInput,
  TradeLineView,
  TradePayment,
  UpdateTradeDocumentInput,
} from "../shared/types";
import { roundQuantity } from "./consumption.ts";
import { explicitLotPrice } from "./lot-prices.ts";
import {
  fromBaseQuantity,
  issueStock,
  planFifoBatch,
  receiveStock,
  toBaseQuantity,
} from "./stock.ts";

function now(): string {
  return new Date().toISOString().slice(0, 19).replace("T", " ");
}

function withSavepoint<T>(db: DatabaseSync, fn: () => T): T {
  db.exec("SAVEPOINT trade_change");
  try {
    const result = fn();
    db.exec("RELEASE trade_change");
    return result;
  } catch (error) {
    db.exec("ROLLBACK TO trade_change");
    db.exec("RELEASE trade_change");
    throw error;
  }
}

function getDocument(db: DatabaseSync, id: number): TradeDocument {
  const row = db.prepare("SELECT * FROM trade_documents WHERE id = ?").get(id) as unknown as
    TradeDocument | undefined;
  if (!row) throw new Error("Document introuvable.");
  return row;
}

function nextReference(db: DatabaseSync, kind: TradeKind, isReturn: boolean): string {
  const prefix = isReturn
    ? kind === "purchase"
      ? "AVF"
      : "AVC"
    : kind === "purchase"
      ? "ACH"
      : kind === "purchase_order"
        ? "BC"
        : kind === "quote"
          ? "DEV"
          : "VTE";
  const year = new Date().getFullYear();
  const base = `${prefix}-${year}-`;
  const row = db
    .prepare(
      "SELECT reference FROM trade_documents WHERE reference LIKE ? ORDER BY reference DESC LIMIT 1",
    )
    .get(`${base}%`) as { reference: string } | undefined;
  let next = 1;
  if (row) {
    const parsed = Number(row.reference.slice(base.length));
    if (Number.isFinite(parsed)) next = parsed + 1;
  }
  return `${base}${String(next).padStart(4, "0")}`;
}

function normalizeDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error("Date invalide.");
  return date.toISOString().slice(0, 10);
}

function assertPartnerKind(db: DatabaseSync, partnerId: number | null, kind: TradeKind): void {
  if (partnerId === null) {
    if (kind === "purchase" || kind === "purchase_order")
      throw new Error("Le fournisseur est obligatoire pour un achat.");
    return;
  }
  const row = db.prepare("SELECT kind FROM partners WHERE id = ?").get(partnerId) as
    { kind: string } | undefined;
  if (!row) throw new Error("Tiers introuvable.");
  const expected = kind === "purchase" || kind === "purchase_order" ? "supplier" : "customer";
  const ok = row.kind === "both" || row.kind === expected;
  if (!ok) throw new Error("Le type de tiers ne correspond pas au document.");
}

function normalizeContact(value: string | null | undefined): string | null {
  const text = value?.trim() ?? "";
  return text.length > 0 ? text : null;
}

function assertLocation(db: DatabaseSync, locationId: number): void {
  const row = db.prepare("SELECT id FROM stock_locations WHERE id = ?").get(locationId);
  if (!row) throw new Error("Emplacement introuvable.");
}

function normalizeDiscountRate(value: number | null | undefined, label: string): number {
  const rate = roundQuantity(Number(value ?? 0));
  if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
    throw new Error(`${label} doit être comprise entre 0 et 100 %.`);
  }
  return rate;
}

function normalizeDiscountAmount(value: number | null | undefined, label: string): number {
  const amount = roundQuantity(Number(value ?? 0));
  if (!Number.isFinite(amount) || amount < 0) {
    throw new Error(`${label} ne peut pas être négative.`);
  }
  return amount;
}

/** Remise effective : pourcentage puis montant fixe, plafonnée au montant brut. */
function effectiveDiscount(gross: number, rate: number, amount: number): number {
  const base = Math.max(0, gross);
  const value = (base * Math.max(0, rate)) / 100 + Math.max(0, amount);
  return roundQuantity(Math.min(base, value));
}

function normalizeTvaRate(value: number | null | undefined): number {
  const rate = roundQuantity(Number(value ?? 0));
  if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
    throw new Error("Le taux de TVA doit être compris entre 0 et 100 %.");
  }
  return rate;
}

interface NormalizedTradeLine {
  article_id: number;
  packaging_id: number | null;
  quantity: number;
  unit_price: number;
  line_total: number;
  discount_amount: number;
  discount_rate: number;
  reference: string | null;
  reference_locked: 0 | 1;
  note: string | null;
  /** Quantité en unité de base, utilisée pour le FIFO. */
  base_quantity: number;
}

function normalizeLines(
  db: DatabaseSync,
  lines: TradeLineInput[],
  _kind: TradeKind,
): NormalizedTradeLine[] {
  if (!lines.length) throw new Error("Ajoutez au moins une ligne.");
  return lines.map((line) => {
    const article = db
      .prepare("SELECT id, stockable, name FROM articles WHERE id = ?")
      .get(line.article_id) as { id: number; stockable: number; name: string } | undefined;
    if (!article) throw new Error("Article introuvable.");
    if (!article.stockable) {
      throw new Error(`L'article « ${article.name} » n'est pas suivi en stock.`);
    }
    if (!Number.isFinite(line.quantity) || line.quantity <= 0) {
      throw new Error("La quantité doit être supérieure à 0.");
    }
    if (!Number.isFinite(line.unit_price) || line.unit_price < 0) {
      throw new Error("Le prix unitaire doit être supérieur ou égal à 0.");
    }
    const discountRate = normalizeDiscountRate(
      line.discount_rate,
      "La remise en pourcentage de la ligne",
    );
    const discountAmount = normalizeDiscountAmount(line.discount_amount, "La remise de la ligne");
    if (line.packaging_id !== null && line.packaging_id !== undefined) {
      const pkg = db
        .prepare("SELECT article_id FROM article_packaging WHERE id = ?")
        .get(line.packaging_id) as { article_id: number } | undefined;
      if (!pkg) throw new Error("Conditionnement introuvable.");
      if (pkg.article_id !== line.article_id) {
        throw new Error("Le conditionnement n'appartient pas à l'article.");
      }
    }
    const quantity = roundQuantity(line.quantity);
    const unit_price = roundQuantity(line.unit_price);
    const reference = line.reference?.trim() || null;
    const reference_locked = line.lot_locked === true || reference !== null ? 1 : 0;
    const gross = roundQuantity(quantity * unit_price);
    const lineTotal = roundQuantity(
      Math.max(0, gross - effectiveDiscount(gross, discountRate, discountAmount)),
    );
    return {
      article_id: line.article_id,
      packaging_id: line.packaging_id ?? null,
      quantity,
      unit_price,
      line_total: lineTotal,
      discount_amount: discountAmount,
      discount_rate: discountRate,
      reference,
      reference_locked: reference_locked as 0 | 1,
      note: line.note?.trim() || null,
      base_quantity: toBaseQuantity(db, line.article_id, line.packaging_id ?? null, quantity),
    };
  });
}

function recalcDocumentTotal(db: DatabaseSync, documentId: number): void {
  const row = db
    .prepare(
      "SELECT COALESCE(SUM(line_total), 0) AS subtotal FROM trade_lines WHERE document_id = ?",
    )
    .get(documentId) as { subtotal: number };
  const doc = getDocument(db, documentId);
  const subtotal = roundQuantity(Number(row.subtotal) || 0);
  const discount = effectiveDiscount(subtotal, doc.discount_rate ?? 0, doc.discount_amount ?? 0);
  db.prepare("UPDATE trade_documents SET total_amount = ? WHERE id = ?").run(
    roundQuantity(Math.max(0, subtotal - discount)),
    documentId,
  );
}

function replaceLines(
  db: DatabaseSync,
  documentId: number,
  lines: ReturnType<typeof normalizeLines>,
) {
  db.prepare("DELETE FROM trade_lines WHERE document_id = ?").run(documentId);
  const insert = db.prepare(
    `INSERT INTO trade_lines (document_id, article_id, packaging_id, quantity, unit_price, line_total, discount_amount, discount_rate, reference, reference_locked, note)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const line of lines) {
    insert.run(
      documentId,
      line.article_id,
      line.packaging_id,
      line.quantity,
      line.unit_price,
      line.line_total,
      line.discount_amount,
      line.discount_rate,
      line.reference,
      line.reference_locked,
      line.note,
    );
  }
  recalcDocumentTotal(db, documentId);
}

/**
 * Répartit les lignes d'une vente sur les lots consommés (FIFO ou lot choisi)
 * et applique à chaque fraction le prix de vente de son lot.
 *
 * Les lignes verrouillées sur un lot sont réservées en premier pour qu'une
 * ligne FIFO ne leur prenne pas le stock. Si le stock manque :
 * - à la création (`strict = false`), les lignes de cet article restent telles
 *   quelles (brouillon possible avant réception) ;
 * - à la validation (`strict = true`), l'erreur est propagée.
 */
function expandSaleLines(
  db: DatabaseSync,
  locationId: number,
  lines: NormalizedTradeLine[],
  options: { strict?: boolean; onlyUnlocked?: boolean } = {},
): NormalizedTradeLine[] {
  const strict = options.strict === true;
  const onlyUnlocked = options.onlyUnlocked === true;
  const indicesByArticle = new Map<number, number[]>();
  lines.forEach((line, index) => {
    const indices = indicesByArticle.get(line.article_id) ?? [];
    indices.push(index);
    indicesByArticle.set(line.article_id, indices);
  });

  const expandedByArticle = new Map<number, NormalizedTradeLine[]>();
  const keepOriginal = new Set<number>();

  for (const [articleId, indices] of indicesByArticle) {
    const hasUnlocked = indices.some((index) => lines[index].reference_locked !== 1);
    if (onlyUnlocked && !hasUnlocked) {
      keepOriginal.add(articleId);
      continue;
    }

    // Réserver d'abord les lots explicitement choisis.
    const ordered = [...indices].toSorted((a, b) => {
      const left = lines[a].reference_locked === 1 ? 0 : 1;
      const right = lines[b].reference_locked === 1 ? 0 : 1;
      return left - right || a - b;
    });

    let plans;
    try {
      plans = planFifoBatch(
        db,
        articleId,
        locationId,
        ordered.map((index) => ({
          quantity_base: lines[index].base_quantity,
          reference: lines[index].reference,
          locked: lines[index].reference_locked === 1,
        })),
      );
    } catch (error) {
      if (strict) throw error;
      keepOriginal.add(articleId);
      continue;
    }

    const splitsByIndex = new Map<number, NormalizedTradeLine[]>();
    ordered.forEach((lineIndex, requestIndex) => {
      const line = lines[lineIndex];
      const grouped = new Map<string | null, number>();
      for (const allocation of plans[requestIndex]) {
        grouped.set(
          allocation.reference,
          roundQuantity((grouped.get(allocation.reference) ?? 0) + allocation.quantity_base),
        );
      }

      const splits: NormalizedTradeLine[] = [];
      for (const [reference, quantityBase] of grouped) {
        const quantity = fromBaseQuantity(db, articleId, line.packaging_id, quantityBase);
        if (quantity <= 0) continue;
        // Le prix explicite du lot gagne ; sinon on garde le prix saisi
        // (catalogue ou ajustement manuel de la ligne).
        const unit_price =
          explicitLotPrice(db, articleId, reference, line.packaging_id) ?? line.unit_price;
        const gross = roundQuantity(quantity * unit_price);
        // Une remise fixe saisie sur la ligne est répartie entre les lots
        // au prorata de la quantité pour ne jamais la compter plusieurs fois.
        const ratio = line.base_quantity > 0 ? quantityBase / line.base_quantity : 1;
        const fixedDiscount = roundQuantity((line.discount_amount ?? 0) * ratio);
        const discount = effectiveDiscount(gross, line.discount_rate ?? 0, fixedDiscount);
        splits.push({
          article_id: articleId,
          packaging_id: line.packaging_id,
          quantity,
          unit_price,
          line_total: roundQuantity(Math.max(0, gross - discount)),
          discount_amount: fixedDiscount,
          discount_rate: line.discount_rate ?? 0,
          reference,
          reference_locked: 1,
          note: line.note,
          base_quantity: quantityBase,
        });
      }
      splitsByIndex.set(lineIndex, splits);
    });

    const flattened: NormalizedTradeLine[] = [];
    for (const index of indices) {
      flattened.push(...(splitsByIndex.get(index) ?? []));
    }
    expandedByArticle.set(articleId, flattened);
  }

  const result: NormalizedTradeLine[] = [];
  const emitted = new Set<number>();
  for (const line of lines) {
    if (keepOriginal.has(line.article_id)) {
      result.push(line);
      continue;
    }
    if (emitted.has(line.article_id)) continue;
    emitted.add(line.article_id);
    result.push(...(expandedByArticle.get(line.article_id) ?? []));
  }
  return result;
}

export function listTradeDocuments(db: DatabaseSync, kind?: TradeKind): TradeDocumentView[] {
  const where = kind ? "WHERE d.kind = ?" : "";
  const params = kind ? [kind] : [];
  return db
    .prepare(
      `SELECT d.*,
              COALESCE(p.name, NULLIF(TRIM(d.contact_name), ''), 'Client comptoir') AS partner_name,
              l.name AS location_name,
              COUNT(tl.id) AS line_count
       FROM trade_documents d
       LEFT JOIN partners p ON p.id = d.partner_id
       JOIN stock_locations l ON l.id = d.location_id
       LEFT JOIN trade_lines tl ON tl.document_id = d.id
       ${where}
       GROUP BY d.id
       ORDER BY d.date DESC, d.id DESC`,
    )
    .all(...params) as unknown as TradeDocumentView[];
}

export function getTradeDocument(
  db: DatabaseSync,
  id: number,
): { document: TradeDocumentView; lines: TradeLineView[] } {
  const document = db
    .prepare(
      `SELECT d.*,
              COALESCE(p.name, NULLIF(TRIM(d.contact_name), ''), 'Client comptoir') AS partner_name,
              l.name AS location_name,
              COUNT(tl.id) AS line_count
       FROM trade_documents d
       LEFT JOIN partners p ON p.id = d.partner_id
       JOIN stock_locations l ON l.id = d.location_id
       LEFT JOIN trade_lines tl ON tl.document_id = d.id
       WHERE d.id = ?
       GROUP BY d.id`,
    )
    .get(id) as unknown as TradeDocumentView | undefined;
  if (!document) throw new Error("Document introuvable.");
  const lines = db
    .prepare(
      `SELECT tl.*, a.name AS article_name, ap.name AS packaging_name, u.name AS unit_name
       FROM trade_lines tl
       JOIN articles a ON a.id = tl.article_id
       LEFT JOIN units u ON u.id = a.unit_id
       LEFT JOIN article_packaging ap ON ap.id = tl.packaging_id
       WHERE tl.document_id = ?
       ORDER BY tl.id`,
    )
    .all(id) as unknown as TradeLineView[];
  return { document, lines };
}

function normalizePaymentMethod(
  value: unknown,
): "cash" | "mobile_money" | "bank_transfer" | "check" | "other" {
  return value === "mobile_money" ||
    value === "bank_transfer" ||
    value === "check" ||
    value === "other"
    ? value
    : "cash";
}

function totalTtc(doc: { total_amount: number; tva_rate: number }): number {
  return roundQuantity(doc.total_amount * (1 + (doc.tva_rate ?? 0) / 100));
}

function insertCommercialDraft(db: DatabaseSync, input: CreateTradeDocumentInput): TradeDocument {
  return withSavepoint(db, () => {
    const isReturn = input.is_return === true;
    assertPartnerKind(db, input.partner_id ?? null, input.kind);
    assertLocation(db, input.location_id);
    let lines = normalizeLines(db, input.lines, input.kind);
    if (input.kind === "sale" && !isReturn) {
      lines = expandSaleLines(db, input.location_id, lines);
    }
    if (input.kind === "purchase" && isReturn) {
      // Retour fournisseur : on sort du stock, donc on vérifie la dispo par lot.
      lines = expandSaleLines(db, input.location_id, lines);
    }
    const reference = nextReference(db, input.kind, isReturn);
    const date = normalizeDate(input.date);
    const note = input.note?.trim() || null;
    const contactName = normalizeContact(input.contact_name);
    const contactPhone = normalizeContact(input.contact_phone);
    const tvaRate = normalizeTvaRate(input.tva_rate);
    const discountRate = normalizeDiscountRate(
      input.discount_rate,
      "La remise globale en pourcentage",
    );
    const discountAmount = normalizeDiscountAmount(input.discount_amount, "La remise globale");
    const sourceId =
      typeof input.source_document_id === "number" && Number.isFinite(input.source_document_id)
        ? input.source_document_id
        : null;
    const info = db
      .prepare(
        `INSERT INTO trade_documents (reference, kind, partner_id, contact_name, contact_phone, location_id, status, date, note, total_amount, is_return, source_document_id, tva_rate, discount_rate, discount_amount)
         VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, ?, 0, ?, ?, ?, ?, ?)`,
      )
      .run(
        reference,
        input.kind,
        input.partner_id ?? null,
        contactName,
        contactPhone,
        input.location_id,
        date,
        note,
        isReturn ? 1 : 0,
        sourceId,
        tvaRate,
        discountRate,
        discountAmount,
      );
    const id = Number(info.lastInsertRowid);
    replaceLines(db, id, lines);
    if (input.payment) {
      const created = getDocument(db, id);
      const total = totalTtc(created);
      const amount =
        input.payment.full === true ? roundQuantity(total) : roundQuantity(input.payment.amount);
      if (!Number.isFinite(amount) || amount <= 0) {
        throw new Error("Le montant du paiement doit être supérieur à 0.");
      }
      if (amount > roundQuantity(total) + 0.0001) {
        throw new Error("Le paiement dépasse le total du document.");
      }
      const paidAt = normalizeDate(input.payment.paid_at || date);
      requireOpenCashDayForDate(db, paidAt);
      db.prepare(
        "INSERT INTO trade_payments (document_id, amount, paid_at, note, method) VALUES (?, ?, ?, ?, ?)",
      ).run(
        id,
        amount,
        paidAt,
        input.payment.note?.trim() || null,
        normalizePaymentMethod(input.payment.method),
      );
      refreshDocumentPayment(db, id);
    }
    return getDocument(db, id);
  });
}

export function createTradeDocument(
  db: DatabaseSync,
  input: CreateTradeDocumentInput,
): TradeDocument {
  return withSavepoint(db, () => {
    if (
      input.kind !== "purchase" &&
      input.kind !== "sale" &&
      input.kind !== "quote" &&
      input.kind !== "purchase_order"
    ) {
      throw new Error("Type de document invalide.");
    }
    // Les devis et bons de commande n'engagent pas la caisse (pas de mouvement).
    if (input.kind === "purchase" || input.kind === "sale") requireOpenCashDay(db);
    return insertCommercialDraft(db, input);
  });
}

/**
 * Vente comptoir en une seule transaction : brouillon, validation FIFO puis
 * encaissement du total exact recalculé après découpage des lots.
 *
 * Le montant remis par le client ne fixe pas le paiement : seule la part qui
 * couvre le total exact est enregistrée, le reste est rendu. Si le total exact
 * dépasse le montant remis, tout est annulé : aucun brouillon orphelin.
 */
export function quickSale(db: DatabaseSync, input: QuickSaleInput): QuickSaleResult {
  return withSavepoint(db, () => {
    requireOpenCashDay(db);
    const draft = insertCommercialDraft(db, {
      ...input,
      kind: "sale",
      is_return: false,
      source_document_id: null,
      payment: null,
    });
    const validated = validateTradeDocument(db, draft.id);
    let change = 0;

    if (input.payment) {
      const total = totalTtc(validated);
      const received =
        input.payment.received === undefined
          ? total
          : roundQuantity(Number(input.payment.received) || 0);
      if (received + 0.0001 < total) {
        throw new Error(
          `Le montant remis (${received.toFixed(2)}) ne couvre pas le total exact (${total.toFixed(2)}).`,
        );
      }
      addTradePayment(db, {
        document_id: validated.id,
        amount: total,
        paid_at: input.payment.paid_at || validated.date,
        note: input.payment.note,
        method: input.payment.method,
      });
      change = roundQuantity(received - total);
    }

    const result = getTradeDocument(db, validated.id);
    return { ...result, change };
  });
}

export function updateTradeDocument(
  db: DatabaseSync,
  id: number,
  input: UpdateTradeDocumentInput,
): TradeDocument {
  return withSavepoint(db, () => {
    const doc = getDocument(db, id);
    if (doc.status !== "draft") throw new Error("Seul un brouillon peut être modifié.");
    const partnerId = input.partner_id !== undefined ? input.partner_id : doc.partner_id;
    const contactName =
      input.contact_name !== undefined ? normalizeContact(input.contact_name) : doc.contact_name;
    const contactPhone =
      input.contact_phone !== undefined ? normalizeContact(input.contact_phone) : doc.contact_phone;
    const locationId = input.location_id ?? doc.location_id;
    const date = input.date ? normalizeDate(input.date) : doc.date;
    const note = input.note !== undefined ? input.note?.trim() || null : doc.note;
    const tvaRate =
      input.tva_rate !== undefined ? normalizeTvaRate(input.tva_rate) : (doc.tva_rate ?? 0);
    const discountRate =
      input.discount_rate !== undefined
        ? normalizeDiscountRate(input.discount_rate, "La remise globale en pourcentage")
        : (doc.discount_rate ?? 0);
    const discountAmount =
      input.discount_amount !== undefined
        ? normalizeDiscountAmount(input.discount_amount, "La remise globale")
        : (doc.discount_amount ?? 0);
    assertPartnerKind(db, partnerId, doc.kind);
    assertLocation(db, locationId);
    db.prepare(
      "UPDATE trade_documents SET partner_id = ?, contact_name = ?, contact_phone = ?, location_id = ?, date = ?, note = ?, tva_rate = ?, discount_rate = ?, discount_amount = ? WHERE id = ?",
    ).run(
      partnerId,
      contactName,
      contactPhone,
      locationId,
      date,
      note,
      tvaRate,
      discountRate,
      discountAmount,
      id,
    );
    if (input.lines) {
      let lines = normalizeLines(db, input.lines, doc.kind);
      const isReturn = (doc as TradeDocument & { is_return?: number }).is_return === 1;
      const issuesStock =
        (doc.kind === "sale" && !isReturn) || (doc.kind === "purchase" && isReturn);
      if (issuesStock) {
        lines = expandSaleLines(db, locationId, lines);
      }
      replaceLines(db, id, lines);
    } else {
      recalcDocumentTotal(db, id);
    }
    refreshDocumentPayment(db, id);
    const updated = getDocument(db, id);
    if (updated.paid_amount > totalTtc(updated) + 0.0001) {
      throw new Error("Le total ne peut pas être inférieur aux paiements déjà enregistrés.");
    }
    return updated;
  });
}

interface StoredTradeLine {
  id: number;
  article_id: number;
  packaging_id: number | null;
  quantity: number;
  unit_price: number;
  line_total: number;
  discount_amount: number;
  discount_rate: number;
  reference: string | null;
  reference_locked: 0 | 1;
  note: string | null;
}

function readTradeLines(db: DatabaseSync, documentId: number): StoredTradeLine[] {
  return db
    .prepare("SELECT * FROM trade_lines WHERE document_id = ? ORDER BY id")
    .all(documentId) as unknown as StoredTradeLine[];
}

export function validateTradeDocument(db: DatabaseSync, id: number): TradeDocument {
  return withSavepoint(db, () => {
    const doc = getDocument(db, id);
    if (doc.status !== "draft") throw new Error("Seul un brouillon peut être validé.");
    if (doc.kind !== "purchase" && doc.kind !== "sale") {
      throw new Error("Seul un document commercial (achat ou vente) peut être validé.");
    }
    let lines = readTradeLines(db, id);
    if (!lines.length) throw new Error("Le document ne contient aucune ligne.");

    const isReturn = (doc as TradeDocument & { is_return?: number }).is_return === 1;
    const issuesStock = (doc.kind === "sale" && !isReturn) || (doc.kind === "purchase" && isReturn);

    if (issuesStock) {
      const normalized: NormalizedTradeLine[] = lines.map((line) => ({
        ...line,
        base_quantity: toBaseQuantity(db, line.article_id, line.packaging_id, line.quantity),
      }));
      const hasUnlocked = normalized.some((line) => line.reference_locked !== 1);
      if (hasUnlocked) {
        const expanded = expandSaleLines(db, doc.location_id, normalized, {
          strict: true,
          onlyUnlocked: true,
        });
        replaceLines(db, id, expanded);
        refreshDocumentPayment(db, id);
        const updated = getDocument(db, id);
        if (updated.paid_amount > totalTtc(updated) + 0.0001) {
          throw new Error("Le total recalculé est inférieur aux paiements déjà enregistrés.");
        }
        lines = readTradeLines(db, id);
      }
    }

    const label = isReturn
      ? doc.kind === "purchase"
        ? "Retour fournisseur"
        : "Avoir client"
      : doc.kind === "purchase"
        ? "Achat"
        : "Vente";
    const groupNote = `${label} ${doc.reference}`;
    // La date du document peut être passée ; on garde alors la fin de ce jour.
    // Si elle est aujourd'hui ou future, on prend l'heure réelle de validation
    // pour ne jamais créer un mouvement daté dans le futur.
    const endOfDocumentDay = new Date(`${doc.date}T23:59:59`);
    const occurredAt =
      endOfDocumentDay.getTime() > Date.now()
        ? new Date().toISOString()
        : endOfDocumentDay.toISOString();
    // La remise globale réduit aussi le coût d'entrée en stock (valeur HT).
    const subtotal = roundQuantity(lines.reduce((sum, line) => sum + line.line_total, 0));
    const globalDiscount = effectiveDiscount(
      subtotal,
      doc.discount_rate ?? 0,
      doc.discount_amount ?? 0,
    );
    for (const line of lines) {
      if (issuesStock) {
        issueStock(db, {
          article_id: line.article_id,
          location_id: doc.location_id,
          packaging_id: line.packaging_id,
          quantity: line.quantity,
          reference: line.reference,
          lot_locked: line.reference_locked === 1,
          note: groupNote,
          occurred_at: occurredAt,
          trade_line_id: line.id,
        });
      } else {
        const lineCost =
          subtotal > 0
            ? roundQuantity(line.line_total - globalDiscount * (line.line_total / subtotal))
            : 0;
        receiveStock(db, {
          article_id: line.article_id,
          location_id: doc.location_id,
          packaging_id: line.packaging_id,
          quantity: line.quantity,
          total_cost: lineCost,
          reference: line.reference ?? doc.reference,
          note: groupNote,
          occurred_at: occurredAt,
          trade_line_id: line.id,
        });
      }
    }

    db.prepare(
      "UPDATE trade_documents SET status = 'validated', validated_at = ? WHERE id = ?",
    ).run(now(), id);
    return getDocument(db, id);
  });
}

export function cancelTradeDocument(db: DatabaseSync, id: number): TradeDocument {
  return withSavepoint(db, () => {
    const doc = getDocument(db, id);
    if (doc.status !== "draft") throw new Error("Seul un brouillon peut être annulé.");
    db.prepare(
      "UPDATE trade_documents SET status = 'cancelled', cancelled_at = ? WHERE id = ?",
    ).run(now(), id);
    return getDocument(db, id);
  });
}

function refreshDocumentPayment(db: DatabaseSync, documentId: number): void {
  const row = db
    .prepare("SELECT COALESCE(SUM(amount), 0) AS paid FROM trade_payments WHERE document_id = ?")
    .get(documentId) as { paid: number };
  const doc = getDocument(db, documentId);
  const paid = roundQuantity(Number(row.paid) || 0);
  const total = totalTtc(doc);
  const status = paid <= 0 ? "unpaid" : paid + 0.0001 >= total ? "paid" : "partial";
  db.prepare("UPDATE trade_documents SET paid_amount = ?, payment_status = ? WHERE id = ?").run(
    paid,
    status,
    documentId,
  );
}

export function listTradePayments(db: DatabaseSync, documentId: number): TradePayment[] {
  getDocument(db, documentId);
  return db
    .prepare("SELECT * FROM trade_payments WHERE document_id = ? ORDER BY paid_at DESC, id DESC")
    .all(documentId) as unknown as TradePayment[];
}

export function addTradePayment(db: DatabaseSync, input: CreateTradePaymentInput): TradePayment {
  return withSavepoint(db, () => {
    const doc = getDocument(db, input.document_id);
    if (doc.status === "cancelled") {
      throw new Error("Impossible d'ajouter un paiement à un document annulé.");
    }
    if (!Number.isFinite(input.amount) || input.amount <= 0) {
      throw new Error("Le montant du paiement doit être supérieur à 0.");
    }
    const paidRow = db
      .prepare("SELECT COALESCE(SUM(amount), 0) AS paid FROM trade_payments WHERE document_id = ?")
      .get(input.document_id) as { paid: number };
    const remaining = roundQuantity(totalTtc(doc) - (Number(paidRow.paid) || 0));
    if (roundQuantity(input.amount) > remaining + 0.0001) {
      throw new Error(`Le montant dépasse le reste à payer (${remaining.toFixed(2)}).`);
    }
    const paidAt = normalizeDate(input.paid_at);
    requireOpenCashDayForDate(db, paidAt);
    const info = db
      .prepare(
        "INSERT INTO trade_payments (document_id, amount, paid_at, note, method) VALUES (?, ?, ?, ?, ?)",
      )
      .run(
        input.document_id,
        roundQuantity(input.amount),
        paidAt,
        input.note?.trim() || null,
        normalizePaymentMethod((input as { method?: unknown }).method),
      );
    refreshDocumentPayment(db, doc.id);
    const payment = db
      .prepare("SELECT * FROM trade_payments WHERE id = ?")
      .get(Number(info.lastInsertRowid)) as unknown as TradePayment;
    return payment;
  });
}

export function removeTradePayment(db: DatabaseSync, documentId: number, paymentId: number): void {
  withSavepoint(db, () => {
    const payment = db
      .prepare("SELECT id, paid_at FROM trade_payments WHERE id = ? AND document_id = ?")
      .get(paymentId, documentId) as { id: number; paid_at: string } | undefined;
    if (!payment) throw new Error("Paiement introuvable.");
    assertPaymentDayNotClosed(db, payment.paid_at);
    db.prepare("DELETE FROM trade_payments WHERE id = ?").run(paymentId);
    refreshDocumentPayment(db, documentId);
  });
}

export function removeTradeDocument(db: DatabaseSync, id: number): void {
  withSavepoint(db, () => {
    const doc = getDocument(db, id);
    if (doc.status === "validated") {
      throw new Error("Impossible de supprimer un document validé.");
    }
    const paymentDates = db
      .prepare("SELECT DISTINCT paid_at FROM trade_payments WHERE document_id = ?")
      .all(id) as unknown as { paid_at: string }[];
    for (const payment of paymentDates) {
      assertPaymentDayNotClosed(db, payment.paid_at);
    }
    db.prepare("DELETE FROM trade_documents WHERE id = ?").run(id);
  });
}

/** Crée un brouillon d'avoir/retour à partir d'un document validé. */
export function createReturnDraft(db: DatabaseSync, sourceId: number): TradeDocument {
  return withSavepoint(db, () => {
    const source = getDocument(db, sourceId);
    if (source.status !== "validated") {
      throw new Error("Seul un document validé peut faire l'objet d'un avoir/retour.");
    }
    const lines = readTradeLines(db, sourceId);
    if (!lines.length) throw new Error("Le document source ne contient aucune ligne.");
    const isReturn = (source as TradeDocument & { is_return?: number }).is_return === 1;
    if (isReturn) {
      throw new Error("Impossible de créer un avoir à partir d'un avoir/retour.");
    }
    return createTradeDocument(db, {
      kind: source.kind,
      partner_id: source.partner_id,
      contact_name: source.contact_name,
      contact_phone: source.contact_phone,
      location_id: source.location_id,
      date: new Date().toISOString().slice(0, 10),
      note: `Avoir/retour de ${source.reference}`,
      tva_rate: source.tva_rate,
      discount_rate: source.discount_rate,
      discount_amount: source.discount_amount,
      is_return: true,
      source_document_id: source.id,
      lines: lines.map((line) => ({
        article_id: line.article_id,
        packaging_id: line.packaging_id,
        quantity: line.quantity,
        unit_price: line.unit_price,
        discount_amount: line.discount_amount,
        discount_rate: line.discount_rate,
        reference: line.reference,
        lot_locked: line.reference_locked === 1,
        note: line.note,
      })),
    });
  });
}

/**
 * Convertit un devis (en vente) ou un bon de commande (en achat) en un
 * document commercial brouillon, opposé côté flux, avec ses lignes.
 */
export function convertTradeDocument(db: DatabaseSync, sourceId: number): TradeDocument {
  return withSavepoint(db, () => {
    const source = getDocument(db, sourceId);
    if (source.kind !== "quote" && source.kind !== "purchase_order") {
      throw new Error("Seul un devis ou un bon de commande peut être converti.");
    }
    if (source.status !== "draft") {
      throw new Error("Seul un document en brouillon peut être converti.");
    }
    const lines = readTradeLines(db, sourceId);
    if (!lines.length) throw new Error("Le document source ne contient aucune ligne.");
    const targetKind: TradeKind = source.kind === "quote" ? "sale" : "purchase";
    const converted = insertCommercialDraft(db, {
      kind: targetKind,
      partner_id: source.partner_id,
      contact_name: source.contact_name,
      contact_phone: source.contact_phone,
      location_id: source.location_id,
      date: source.date,
      note: source.note,
      tva_rate: source.tva_rate,
      discount_rate: source.discount_rate,
      discount_amount: source.discount_amount,
      lines: lines.map((line) => ({
        article_id: line.article_id,
        packaging_id: line.packaging_id,
        quantity: line.quantity,
        unit_price: line.unit_price,
        discount_amount: line.discount_amount,
        discount_rate: line.discount_rate,
        reference: line.reference,
        lot_locked: line.reference_locked === 1,
        note: line.note,
      })),
      source_document_id: sourceId,
    });
    return converted;
  });
}
