import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import {
  ArrowRightLeft,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FileDown,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  Wallet,
  XCircle,
} from "lucide-react";
import type {
  Article,
  ArticlePackaging,
  CashDayView,
  CompanySettings,
  LotSalePriceView,
  Partner,
  StockLocation,
  StockLot,
  TradeDocumentView,
  TradeKind,
  TradeLineView,
  TradePayment,
} from "@shared/types";
import type { Permission } from "@shared/permissions";
import { api } from "../api";
import { useAuth } from "../auth";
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
/** Montant TTC d'un document : net HT majoré de la TVA documentaire. */
const ttcOf = (doc: { total_amount: number; tva_rate: number }) =>
  round2(doc.total_amount * (1 + (doc.tva_rate ?? 0) / 100));
const num = (value: string) => {
  const parsed = Number(value.replace(",", "."));
  return Number.isFinite(parsed) ? parsed : 0;
};
const fmtDate = (v: string) => {
  const d = new Date(v.includes("T") ? v : `${v}T00:00:00`);
  return Number.isNaN(d.getTime()) ? v : d.toLocaleDateString("fr-FR");
};

const STATUS: Record<string, string> = {
  draft: "Brouillon",
  validated: "Validé",
  cancelled: "Annulé",
};
const PAYMENT: Record<string, string> = { unpaid: "Non payé", partial: "Partiel", paid: "Payé" };
const PAYMENT_METHODS: Array<{
  value: "cash" | "mobile_money" | "bank_transfer" | "check" | "other";
  label: string;
}> = [
  { value: "cash", label: "Espèces" },
  { value: "mobile_money", label: "Mobile money" },
  { value: "bank_transfer", label: "Virement" },
  { value: "check", label: "Chèque" },
  { value: "other", label: "Autre" },
];
const PAYMENT_METHOD_LABEL: Record<string, string> = Object.fromEntries(
  PAYMENT_METHODS.map((m) => [m.value, m.label]),
);
const PAGE_SIZES = [10, 25, 50];

interface DraftLine {
  article_id: string;
  packaging_id: string;
  quantity: string;
  unit_price: string;
  reference: string;
  lot_locked: boolean;
  note: string;
  discount: string;
  discountRate: string;
}

function emptyLine(): DraftLine {
  return {
    article_id: "",
    packaging_id: "",
    quantity: "1",
    unit_price: "0",
    reference: "",
    lot_locked: false,
    note: "",
    discount: "0",
    discountRate: "0",
  };
}

interface DraftTotals {
  gross: number;
  lineDiscount: number;
  globalDiscount: number;
  net: number;
  tvaAmount: number;
  ttc: number;
}

function clampRate(value: number): number {
  return Math.max(0, Math.min(100, value));
}

function computeDraftTotals(
  lines: DraftLine[],
  tvaRate: string,
  globalRate: string,
  globalAmount: string,
): DraftTotals {
  let gross = 0;
  let lineDiscount = 0;
  for (const line of lines) {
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
    (subtotal * clampRate(num(globalRate))) / 100 + Math.max(0, num(globalAmount)),
  );
  const net = Math.max(0, subtotal - globalDiscount);
  const tvaAmount = (net * clampRate(num(tvaRate))) / 100;
  return {
    gross: round2(gross),
    lineDiscount: round2(lineDiscount),
    globalDiscount: round2(globalDiscount),
    net: round2(net),
    tvaAmount: round2(tvaAmount),
    ttc: round2(net + tvaAmount),
  };
}

function lotKey(lot: StockLot): string {
  return `${lot.article_id}::${lot.reference ?? ""}`;
}

type SortDir = "asc" | "desc";
function toggleSort<T extends string>(
  current: { key: T; dir: SortDir } | null,
  key: T,
): { key: T; dir: SortDir } | null {
  if (!current || current.key !== key) return { key, dir: "asc" };
  if (current.dir === "asc") return { key, dir: "desc" };
  return null;
}
function sortMark<T extends string>(current: { key: T; dir: SortDir } | null, key: T): string {
  if (!current || current.key !== key) return "↕";
  return current.dir === "asc" ? "↑" : "↓";
}

export default function TradePage({ kind }: { kind: TradeKind }) {
  const { can } = useAuth();
  const isSaleDoc = kind === "sale" || kind === "quote";
  const isPurchaseDoc = kind === "purchase" || kind === "purchase_order";
  const managePermission: Permission = isSaleDoc ? "sales.manage" : "purchases.manage";
  const canManage = can(managePermission);
  const isPurchase = isPurchaseDoc;
  const isQuote = kind === "quote";
  const isOrder = kind === "purchase_order";
  const title = isQuote ? "Devis" : isOrder ? "Bons de commande" : isPurchase ? "Achats" : "Ventes";
  const singular = isQuote ? "devis" : isOrder ? "bon de commande" : isPurchase ? "achat" : "vente";
  const partnerLabel = isPurchase ? "Fournisseur" : "Client";

  const [docs, setDocs] = useState<TradeDocumentView[]>([]);
  const [partners, setPartners] = useState<Partner[]>([]);
  const [locations, setLocations] = useState<StockLocation[]>([]);
  const [articles, setArticles] = useState<Article[]>([]);
  const [packagings, setPackagings] = useState<ArticlePackaging[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<{
    document: TradeDocumentView;
    lines: TradeLineView[];
  } | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<TradeDocumentView | null>(null);

  const [partnerId, setPartnerId] = useState("");
  const [contactName, setContactName] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [locationId, setLocationId] = useState("");
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [note, setNote] = useState("");
  const [lines, setLines] = useState<DraftLine[]>([emptyLine()]);

  const [paymentDoc, setPaymentDoc] = useState<TradeDocumentView | null>(null);
  const [payments, setPayments] = useState<TradePayment[]>([]);
  const [paymentAmount, setPaymentAmount] = useState("");
  const [paymentDate, setPaymentDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [paymentNote, setPaymentNote] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<
    "cash" | "mobile_money" | "bank_transfer" | "check" | "other"
  >("cash");
  const [payNow, setPayNow] = useState(false);
  const [payNowAmount, setPayNowAmount] = useState("");
  const [payNowDate, setPayNowDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [payNowNote, setPayNowNote] = useState("");
  const [payNowMethod, setPayNowMethod] = useState<
    "cash" | "mobile_money" | "bank_transfer" | "check" | "other"
  >("cash");
  const [tvaRate, setTvaRate] = useState("0");
  const [globalDiscountRate, setGlobalDiscountRate] = useState("0");
  const [globalDiscountAmount, setGlobalDiscountAmount] = useState("0");
  const [pdfData, setPdfData] = useState<{
    document: TradeDocumentView;
    lines: TradeLineView[];
  } | null>(null);

  const [lots, setLots] = useState<StockLot[]>([]);
  const [lotPrices, setLotPrices] = useState<LotSalePriceView[]>([]);
  const [refsByArticle, setRefsByArticle] = useState<Record<number, string[]>>({});
  const [cashDay, setCashDay] = useState<CashDayView | null>(null);
  const [company, setCompany] = useState<CompanySettings | null>(null);

  const [docSearch, setDocSearch] = useState("");
  const [docSort, setDocSort] = useState<{
    key: "reference" | "date" | "partner" | "location" | "status" | "total";
    dir: SortDir;
  } | null>({ key: "date", dir: "desc" });
  const [docPage, setDocPage] = useState(1);
  const [docPageSize, setDocPageSize] = useState(10);

  const [lineSearch, setLineSearch] = useState("");
  const [lineSort, setLineSort] = useState<{
    key: "article" | "qty" | "pu" | "total";
    dir: SortDir;
  } | null>(null);
  const [linePage, setLinePage] = useState(1);
  const [linePageSize, setLinePageSize] = useState(10);

  const load = useCallback(async () => {
    const [d, p, l, a, pk, lp, cash, companySettings] = await Promise.all([
      api.trade.documents(kind),
      api.partners.list(),
      api.stockLocations.list(),
      api.articles.list(),
      api.articlePackaging.list(),
      api.lotPrices.list(),
      // La caisse et l'entreprise ne sont pas nécessaires à la consultation seule :
      // un rôle sans ces accès doit tout de même pouvoir ouvrir la page.
      api.cash.current().catch(() => null),
      api.company.get().catch(() => null),
    ]);
    setDocs(d);
    setPartners(p);
    setLocations(l);
    setArticles(a);
    setPackagings(pk);
    setLotPrices(lp);
    setCashDay(cash);
    setCompany(companySettings);
  }, [kind]);

  const loadDetail = useCallback(async (id: number) => {
    setDetail(await api.trade.get(id));
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void load()
      .catch((r: unknown) => {
        if (!cancelled) setError(errorMessage(r));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [load]);

  useEffect(() => {
    if (selectedId === null) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    void loadDetail(selectedId).catch((r: unknown) => {
      if (!cancelled) setError(errorMessage(r));
    });
    return () => {
      cancelled = true;
    };
  }, [selectedId, loadDetail]);

  useEffect(() => {
    setDocPage(1);
  }, [docSearch, docPageSize, kind]);
  useEffect(() => {
    setLinePage(1);
    setLineSearch("");
    setLineSort(null);
  }, [selectedId]);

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

  const stockableArticles = useMemo(() => articles.filter((a) => a.stockable === 1), [articles]);
  const filteredPartners = useMemo(
    () => partners.filter((p) => (isPurchase ? p.kind !== "customer" : p.kind !== "supplier")),
    [partners, isPurchase],
  );

  const filteredDocs = useMemo(() => {
    const q = docSearch.trim().toLowerCase();
    let rows = q
      ? docs.filter((d) =>
          [d.reference, d.partner_name, d.location_name, STATUS[d.status], d.note ?? ""]
            .join(" ")
            .toLowerCase()
            .includes(q),
        )
      : [...docs];
    if (docSort) {
      rows.sort((a, b) => {
        let av: string | number = "";
        let bv: string | number = "";
        switch (docSort.key) {
          case "reference":
            av = a.reference;
            bv = b.reference;
            break;
          case "date":
            av = a.date;
            bv = b.date;
            break;
          case "partner":
            av = a.partner_name;
            bv = b.partner_name;
            break;
          case "location":
            av = a.location_name;
            bv = b.location_name;
            break;
          case "status":
            av = a.status;
            bv = b.status;
            break;
          case "total":
            av = a.total_amount;
            bv = b.total_amount;
            break;
        }
        const cmp =
          typeof av === "number" && typeof bv === "number"
            ? av - bv
            : String(av).localeCompare(String(bv), "fr");
        return docSort.dir === "asc" ? cmp : -cmp;
      });
    }
    return rows;
  }, [docs, docSearch, docSort]);

  const docPageCount = Math.max(1, Math.ceil(filteredDocs.length / docPageSize));
  const safeDocPage = Math.min(docPage, docPageCount);
  const docStart = (safeDocPage - 1) * docPageSize;
  const visibleDocs = filteredDocs.slice(docStart, docStart + docPageSize);

  const detailLines = detail?.lines ?? [];
  const filteredDetailLines = useMemo(() => {
    const q = lineSearch.trim().toLowerCase();
    let rows = q
      ? detailLines.filter((l) =>
          [l.article_name, l.packaging_name ?? "", l.reference ?? "", l.note ?? ""]
            .join(" ")
            .toLowerCase()
            .includes(q),
        )
      : [...detailLines];
    if (lineSort) {
      rows.sort((a, b) => {
        let av: string | number = "";
        let bv: string | number = "";
        switch (lineSort.key) {
          case "article":
            av = a.article_name;
            bv = b.article_name;
            break;
          case "qty":
            av = a.quantity;
            bv = b.quantity;
            break;
          case "pu":
            av = a.unit_price;
            bv = b.unit_price;
            break;
          case "total":
            av = a.line_total;
            bv = b.line_total;
            break;
        }
        const cmp =
          typeof av === "number" && typeof bv === "number"
            ? av - bv
            : String(av).localeCompare(String(bv), "fr");
        return lineSort.dir === "asc" ? cmp : -cmp;
      });
    }
    return rows;
  }, [detailLines, lineSearch, lineSort]);
  const linePageCount = Math.max(1, Math.ceil(filteredDetailLines.length / linePageSize));
  const safeLinePage = Math.min(linePage, linePageCount);
  const lineStart = (safeLinePage - 1) * linePageSize;
  const visibleDetailLines = filteredDetailLines.slice(lineStart, lineStart + linePageSize);

  function ensureRefs(articleId: number) {
    if (refsByArticle[articleId]) return;
    void api.stock
      .references(articleId)
      .then((refs) => {
        setRefsByArticle((c) => ({ ...c, [articleId]: refs }));
      })
      .catch(() => {});
  }

  function openCreate() {
    setEditing(null);
    const defaultPartner = isPurchase
      ? filteredPartners[0]
        ? String(filteredPartners[0].id)
        : ""
      : "";
    setPartnerId(defaultPartner);
    const p = filteredPartners.find((x) => String(x.id) === defaultPartner);
    setContactName(p?.name ?? "");
    setContactPhone(p?.phone ?? "");
    setLocationId(locations[0] ? String(locations[0].id) : "");
    setDate(new Date().toISOString().slice(0, 10));
    setNote("");
    setLines([emptyLine()]);
    setPayNow(false);
    setPayNowAmount("");
    setPayNowDate(cashDay?.business_date ?? new Date().toISOString().slice(0, 10));
    setPayNowNote("");
    setTvaRate("0");
    setGlobalDiscountRate("0");
    setGlobalDiscountAmount("0");
    setShowForm(true);
  }

  function openEdit(doc: TradeDocumentView, docLines: TradeLineView[]) {
    setEditing(doc);
    setPartnerId(doc.partner_id ? String(doc.partner_id) : "");
    setContactName(doc.contact_name ?? "");
    setContactPhone(doc.contact_phone ?? "");
    setLocationId(String(doc.location_id));
    setDate(doc.date);
    setNote(doc.note ?? "");
    setLines(
      docLines.map((l) => ({
        article_id: String(l.article_id),
        packaging_id: l.packaging_id ? String(l.packaging_id) : "",
        quantity: String(l.quantity),
        unit_price: String(l.unit_price),
        reference: l.reference ?? "",
        lot_locked: l.reference_locked === 1,
        note: l.note ?? "",
        discount: String(l.discount_amount ?? 0),
        discountRate: String(l.discount_rate ?? 0),
      })),
    );
    for (const l of docLines) ensureRefs(l.article_id);
    setPayNow(false);
    setPayNowAmount("");
    setPayNowNote("");
    setTvaRate(String(doc.tva_rate ?? 0));
    setGlobalDiscountRate(String(doc.discount_rate ?? 0));
    setGlobalDiscountAmount(String(doc.discount_amount ?? 0));
    setShowForm(true);
  }

  async function refresh(id = selectedId) {
    await load();
    if (id !== null) {
      setSelectedId(id);
      await loadDetail(id).catch(() => {
        setSelectedId(null);
        setDetail(null);
      });
    }
  }

  function closeDetail() {
    setSelectedId(null);
    setDetail(null);
  }

  function salePriceFor(articleId: number, packagingId: number): string {
    const article = articles.find((a) => a.id === articleId);
    if (!article) return "0";
    if (!packagingId) return String(article.unit_price);
    const packaging = packagings.find((p) => p.id === packagingId);
    if (!packaging) return String(article.unit_price);
    const price =
      packaging.unit_price > 0
        ? packaging.unit_price
        : article.unit_price * packaging.base_unit_factor;
    return String(Math.round(price * 100) / 100);
  }

  /** Prix explicite du lot pour ce conditionnement, ou null (catalogue). */
  function lotPriceFor(
    articleId: number,
    reference: string | null,
    packagingId: number,
  ): number | null {
    const row = lotPrices.find(
      (price) =>
        price.article_id === articleId &&
        (price.reference ?? "") === (reference ?? "") &&
        (price.packaging_id ?? 0) === (packagingId || 0),
    );
    return row && row.unit_price > 0 ? row.unit_price : null;
  }

  function priceForSelection(
    articleId: number,
    reference: string | null,
    lotLocked: boolean,
    packagingId: number,
  ): string {
    if (lotLocked) {
      const explicit = lotPriceFor(articleId, reference, packagingId);
      if (explicit !== null) return String(explicit);
    }
    return salePriceFor(articleId, packagingId);
  }

  function updateLine(index: number, patch: Partial<DraftLine>) {
    setLines((current) =>
      current.map((line, i) => {
        if (i !== index) return line;
        const next = { ...line, ...patch };
        if (patch.article_id !== undefined) {
          next.packaging_id = "";
          next.reference = "";
          next.lot_locked = false;
          // En vente, le prix du catalogue suit l'article et le conditionnement.
          // Le coût des lots, lui, ne sert qu'à valoriser le stock.
          if (!isPurchase) next.unit_price = salePriceFor(Number(patch.article_id), 0);
        } else if (
          !isPurchase &&
          (patch.packaging_id !== undefined ||
            patch.reference !== undefined ||
            patch.lot_locked !== undefined)
        ) {
          next.unit_price = priceForSelection(
            Number(next.article_id),
            next.reference.trim() || null,
            next.lot_locked,
            Number(next.packaging_id),
          );
        }
        return next;
      }),
    );
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (isPurchase && !partnerId) throw new Error(`Choisissez un ${partnerLabel.toLowerCase()}.`);
      if (!locationId) throw new Error("Choisissez un emplacement.");
      const payloadLines = lines.map((line) => {
        if (!line.article_id) throw new Error("Chaque ligne doit avoir un article.");
        const quantity = Number(line.quantity.replace(",", "."));
        const unit_price = Number(line.unit_price.replace(",", "."));
        if (!Number.isFinite(quantity) || quantity <= 0) throw new Error("Quantité invalide.");
        if (!Number.isFinite(unit_price) || unit_price < 0)
          throw new Error("Prix unitaire invalide.");
        const reference = line.reference.trim() || null;
        return {
          article_id: Number(line.article_id),
          packaging_id: line.packaging_id ? Number(line.packaging_id) : null,
          quantity,
          unit_price,
          discount_amount: Number(line.discount.replace(",", ".")) || 0,
          discount_rate: Number(line.discountRate.replace(",", ".")) || 0,
          reference,
          lot_locked: line.lot_locked || reference !== null,
          note: line.note.trim() || null,
        };
      });
      let payment:
        | {
            amount: number;
            full?: boolean;
            paid_at?: string;
            note?: string | null;
            method?: "cash" | "mobile_money" | "bank_transfer" | "check" | "other";
          }
        | undefined;
      if (kind === "sale" && !editing && payNow) {
        const raw = payNowAmount.trim();
        const total = computeDraftTotals(
          lines,
          tvaRate,
          globalDiscountRate,
          globalDiscountAmount,
        ).ttc;
        if (raw === "") {
          // Le total exact n'est connu qu'après le découpage FIFO côté serveur.
          payment = {
            amount: 0,
            full: true,
            paid_at: payNowDate || date,
            note: payNowNote.trim() || null,
            method: payNowMethod,
          };
        } else {
          const amount = Number(raw.replace(",", "."));
          if (!Number.isFinite(amount) || amount <= 0) {
            throw new Error("Le montant encaissé doit être supérieur à 0.");
          }
          if (amount > total + 0.0001) {
            throw new Error("Le montant encaissé dépasse le total de la vente.");
          }
          payment = {
            amount,
            paid_at: payNowDate || date,
            note: payNowNote.trim() || null,
            method: payNowMethod,
          };
        }
      }
      const payload = {
        kind,
        partner_id: partnerId ? Number(partnerId) : null,
        contact_name: contactName.trim() || null,
        contact_phone: contactPhone.trim() || null,
        location_id: Number(locationId),
        date,
        note: note.trim() || null,
        lines: payloadLines,
        tva_rate: Number(tvaRate.replace(",", ".")) || 0,
        discount_rate: Number(globalDiscountRate.replace(",", ".")) || 0,
        discount_amount: Number(globalDiscountAmount.replace(",", ".")) || 0,
        ...(payment ? { payment } : {}),
      };
      if (editing) await api.trade.update(editing.id, payload);
      else await api.trade.create(payload);
      setShowForm(false);
      await load();
      if (selectedId !== null) await loadDetail(selectedId);
    } catch (r) {
      setError(errorMessage(r));
    } finally {
      setBusy(false);
    }
  }

  async function validateDoc(id: number) {
    if (!window.confirm(`Valider ce ${singular} ? Le stock sera mis à jour.`)) return;
    setBusy(true);
    setError("");
    try {
      await api.trade.validate(id);
      await refresh(id);
    } catch (r) {
      setError(errorMessage(r));
    } finally {
      setBusy(false);
    }
  }
  async function cancelDoc(id: number) {
    if (!window.confirm(`Annuler ce ${singular} ?`)) return;
    setBusy(true);
    setError("");
    try {
      await api.trade.cancel(id);
      await refresh(id);
    } catch (r) {
      setError(errorMessage(r));
    } finally {
      setBusy(false);
    }
  }
  async function removeDoc(id: number) {
    if (!window.confirm(`Supprimer ce ${singular} ?`)) return;
    setBusy(true);
    setError("");
    try {
      await api.trade.remove(id);
      if (selectedId === id) closeDetail();
      await load();
    } catch (r) {
      setError(errorMessage(r));
    } finally {
      setBusy(false);
    }
  }

  async function createReturn(id: number) {
    if (!window.confirm("Créer un avoir/retour en brouillon à partir de ce document validé ?"))
      return;
    setBusy(true);
    setError("");
    try {
      const doc = await api.trade.createReturn(id);
      await load();
      setSelectedId(doc.id);
    } catch (r) {
      setError(errorMessage(r));
    } finally {
      setBusy(false);
    }
  }

  async function convertDoc(id: number) {
    if (!window.confirm("Convertir ce document en un document commercial brouillon ?")) return;
    setBusy(true);
    setError("");
    try {
      const doc = await api.trade.convert(id);
      await load();
      setSelectedId(doc.id);
      await loadDetail(doc.id);
    } catch (r) {
      setError(errorMessage(r));
    } finally {
      setBusy(false);
    }
  }

  async function openPayments(doc: TradeDocumentView) {
    setPaymentDoc(doc);
    setPayments([]);
    setPaymentAmount("");
    setPaymentDate(cashDay?.business_date ?? new Date().toISOString().slice(0, 10));
    setPaymentNote("");
    setPaymentMethod("cash");
    setBusy(true);
    setError("");
    try {
      const [fresh, rows] = await Promise.all([api.trade.get(doc.id), api.trade.payments(doc.id)]);
      setPaymentDoc(fresh.document);
      setPayments(rows);
    } catch (r) {
      setError(errorMessage(r));
    } finally {
      setBusy(false);
    }
  }

  async function refreshPayments(documentId: number) {
    const [fresh, rows] = await Promise.all([
      api.trade.get(documentId),
      api.trade.payments(documentId),
    ]);
    setPaymentDoc(fresh.document);
    setPayments(rows);
  }

  async function submitPayment(event: FormEvent) {
    event.preventDefault();
    if (!paymentDoc) return;
    setBusy(true);
    setError("");
    try {
      const amount = Number(paymentAmount.replace(",", "."));
      if (!Number.isFinite(amount) || amount <= 0)
        throw new Error("Le montant du paiement doit être supérieur à 0.");
      await api.trade.addPayment({
        document_id: paymentDoc.id,
        amount,
        paid_at: paymentDate || new Date().toISOString().slice(0, 10),
        note: paymentNote.trim() || null,
        method: paymentMethod,
      });
      setPaymentAmount("");
      setPaymentNote("");
      setPaymentMethod("cash");
      await refreshPayments(paymentDoc.id);
      await load();
      if (selectedId === paymentDoc.id) await loadDetail(paymentDoc.id);
    } catch (r) {
      setError(errorMessage(r));
    } finally {
      setBusy(false);
    }
  }

  async function deletePayment(payment: TradePayment) {
    if (!paymentDoc) return;
    if (!window.confirm("Supprimer ce paiement ?")) return;
    setBusy(true);
    setError("");
    try {
      await api.trade.removePayment(paymentDoc.id, payment.id);
      await refreshPayments(paymentDoc.id);
      await load();
      if (selectedId === paymentDoc.id) await loadDetail(paymentDoc.id);
    } catch (r) {
      setError(errorMessage(r));
    } finally {
      setBusy(false);
    }
  }

  async function saveDocumentPdf(doc: TradeDocumentView) {
    setBusy(true);
    setError("");
    try {
      const data = await api.trade.get(doc.id);
      setPdfData(data);
      await new Promise((resolve) => window.setTimeout(resolve, 120));
      const result = await api.pdf.saveTrade(data.document.reference);
      if (!result.saved && !result.canceled) {
        throw new Error("Impossible d'enregistrer le PDF.");
      }
    } catch (r) {
      setError(errorMessage(r));
    } finally {
      setPdfData(null);
      setBusy(false);
    }
  }

  const draftTotals = useMemo(
    () => computeDraftTotals(lines, tvaRate, globalDiscountRate, globalDiscountAmount),
    [lines, tvaRate, globalDiscountRate, globalDiscountAmount],
  );
  const draftTotal = draftTotals.ttc;

  const docStats = useMemo(() => {
    const drafts = docs.filter((doc) => doc.status === "draft").length;
    const validated = docs.filter((doc) => doc.status === "validated").length;
    const outstanding = docs
      .filter((doc) => doc.status !== "cancelled")
      .reduce((sum, doc) => sum + Math.max(0, ttcOf(doc) - doc.paid_amount), 0);
    return { total: docs.length, drafts, validated, outstanding };
  }, [docs]);

  const selected = detail?.document;
  const detailSubtotal = detail
    ? round2(detail.lines.reduce((sum, line) => sum + line.line_total, 0))
    : 0;
  const detailGlobalDiscount = selected
    ? Math.max(0, round2(detailSubtotal - selected.total_amount))
    : 0;
  const detailTtc = selected ? ttcOf(selected) : 0;
  const pdfSubtotal = pdfData
    ? round2(pdfData.lines.reduce((sum, line) => sum + line.line_total, 0))
    : 0;
  const pdfGlobalDiscount = pdfData
    ? Math.max(0, round2(pdfSubtotal - pdfData.document.total_amount))
    : 0;
  const pdfTtc = pdfData ? ttcOf(pdfData.document) : 0;
  const pdfTitle = pdfData
    ? (
        {
          sale: "Bon de vente",
          purchase: "Bon d'achat",
          quote: "Devis",
          purchase_order: "Bon de commande",
        } as Record<TradeKind, string>
      )[pdfData.document.kind]
    : "";

  return (
    <div className="stock-page">
      <div className="page-header">
        <div className="page-heading">
          <h1>{title}</h1>
          <p>
            {isQuote
              ? "Devis clients — engagement avant validation"
              : isOrder
                ? "Bons de commande fournisseurs — réception en attente"
                : isPurchase
                  ? "Réceptions fournisseurs et entrées de stock"
                  : "Livraisons clients et sorties de stock"}
          </p>
        </div>
        <div className="page-spacer" />
        {canManage && (
          <button
            type="button"
            className="primary with-icon"
            onClick={openCreate}
            disabled={(isPurchase && filteredPartners.length === 0) || locations.length === 0}
          >
            <Plus size={16} /> Nouveau
          </button>
        )}
      </div>
      {error && <div className="error-banner">{error}</div>}
      {((isPurchase && filteredPartners.length === 0) || locations.length === 0) && (
        <div className="info-banner">
          Créez d'abord{" "}
          {isPurchase && filteredPartners.length === 0 ? `un ${partnerLabel.toLowerCase()}` : ""}
          {isPurchase && filteredPartners.length === 0 && locations.length === 0 ? " et " : ""}
          {locations.length === 0 ? "un emplacement" : ""}.
        </div>
      )}

      <div className="summary-strip">
        <div className="summary-item tone-info">
          <span className="summary-label">Documents</span>
          <span className="summary-value">{docStats.total}</span>
          <span className="summary-detail">Tous statuts confondus</span>
        </div>
        <div className="summary-item">
          <span className="summary-label">Brouillons</span>
          <span className="summary-value">{docStats.drafts}</span>
          <span className="summary-detail">En attente de validation</span>
        </div>
        <div className="summary-item tone-success">
          <span className="summary-label">Validés</span>
          <span className="summary-value">{docStats.validated}</span>
          <span className="summary-detail">Stock déjà mis à jour</span>
        </div>
        <div className={`summary-item ${docStats.outstanding > 0 ? "tone-warn" : "tone-success"}`}>
          <span className="summary-label">
            {isPurchase ? "Reste à payer" : "Reste à encaisser"}
          </span>
          <span className="summary-value">{fmtMoney(docStats.outstanding)}</span>
          <span className="summary-detail">Documents non annulés</span>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="table-toolbar">
          <input
            className="search-input"
            placeholder="Rechercher..."
            value={docSearch}
            onChange={(e) => setDocSearch(e.target.value)}
          />
          <span className="pagination-info">
            {filteredDocs.length} document{filteredDocs.length > 1 ? "s" : ""}
          </span>
        </div>
        <div className="table-scroll">
          <table className="stock-table trade-table">
            <thead>
              <tr>
                <th
                  className="sortable"
                  onClick={() => setDocSort(toggleSort(docSort, "reference"))}
                >
                  Référence <span className="sort-mark">{sortMark(docSort, "reference")}</span>
                </th>
                <th className="sortable" onClick={() => setDocSort(toggleSort(docSort, "date"))}>
                  Date <span className="sort-mark">{sortMark(docSort, "date")}</span>
                </th>
                <th className="sortable" onClick={() => setDocSort(toggleSort(docSort, "partner"))}>
                  {partnerLabel} <span className="sort-mark">{sortMark(docSort, "partner")}</span>
                </th>
                <th
                  className="sortable"
                  onClick={() => setDocSort(toggleSort(docSort, "location"))}
                >
                  Emplacement <span className="sort-mark">{sortMark(docSort, "location")}</span>
                </th>
                <th className="sortable" onClick={() => setDocSort(toggleSort(docSort, "status"))}>
                  Statut <span className="sort-mark">{sortMark(docSort, "status")}</span>
                </th>
                <th className="num">Lignes</th>
                <th
                  className="num sortable"
                  onClick={() => setDocSort(toggleSort(docSort, "total"))}
                >
                  Total <span className="sort-mark">{sortMark(docSort, "total")}</span>
                </th>
                <th>Paiement</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {visibleDocs.map((doc) => (
                <tr key={doc.id} className={selectedId === doc.id ? "row-selected" : undefined}>
                  <td>
                    <button
                      type="button"
                      className="link-button"
                      onClick={() => setSelectedId(doc.id)}
                    >
                      {doc.reference}
                    </button>
                    {doc.is_return === 1 && (
                      <span className="stock-badge out" style={{ marginLeft: 6 }}>
                        Avoir
                      </span>
                    )}
                  </td>
                  <td>{fmtDate(doc.date)}</td>
                  <td title={doc.partner_name}>
                    <span className="cell-strong">{doc.partner_name}</span>
                  </td>
                  <td>{doc.location_name}</td>
                  <td>
                    <span
                      className={`stock-badge ${doc.status === "validated" ? "ok" : doc.status === "cancelled" ? "out" : "low"}`}
                    >
                      {STATUS[doc.status]}
                    </span>
                  </td>
                  <td className="num">{doc.line_count}</td>
                  <td className="num">
                    <span className="money-strong">{fmtMoney(ttcOf(doc))}</span>
                    {(doc.tva_rate ?? 0) > 0 && (
                      <small className="money-muted">HT {fmtMoney(doc.total_amount)}</small>
                    )}
                  </td>
                  <td>
                    <div className="payment-cell">
                      <span
                        className={`stock-badge ${doc.payment_status === "paid" ? "ok" : doc.payment_status === "partial" ? "low" : "out"}`}
                      >
                        {PAYMENT[doc.payment_status] ?? doc.payment_status}
                      </span>
                      {doc.status !== "cancelled" && ttcOf(doc) - doc.paid_amount > 0.005 && (
                        <small className="money-warn">
                          Reste {fmtMoney(Math.max(0, ttcOf(doc) - doc.paid_amount))}
                        </small>
                      )}
                    </div>
                  </td>
                  <td className="actions">
                    <div className="row-actions">
                      {canManage &&
                        doc.status === "draft" &&
                        (doc.kind === "sale" || doc.kind === "purchase") && (
                          <button
                            type="button"
                            className="icon-action success"
                            title="Valider"
                            aria-label="Valider"
                            disabled={busy}
                            onClick={() => void validateDoc(doc.id)}
                          >
                            <CheckCircle2 size={16} />
                          </button>
                        )}
                      {canManage && doc.status === "draft" && (
                        <button
                          type="button"
                          className="icon-action"
                          title="Modifier"
                          aria-label="Modifier"
                          onClick={async () => {
                            const d = await api.trade.get(doc.id);
                            openEdit(d.document, d.lines);
                          }}
                        >
                          <Pencil size={16} />
                        </button>
                      )}
                      {canManage &&
                        doc.status === "draft" &&
                        (doc.kind === "quote" || doc.kind === "purchase_order") && (
                          <button
                            type="button"
                            className="icon-action"
                            title={
                              doc.kind === "quote" ? "Convertir en vente" : "Convertir en achat"
                            }
                            aria-label="Convertir"
                            disabled={busy}
                            onClick={() => void convertDoc(doc.id)}
                          >
                            <ArrowRightLeft size={16} />
                          </button>
                        )}
                      {(doc.kind === "sale" || doc.kind === "purchase") &&
                        doc.status !== "cancelled" && (
                          <button
                            type="button"
                            className="icon-action"
                            title="Paiements"
                            aria-label="Paiements"
                            disabled={busy}
                            onClick={() => void openPayments(doc)}
                          >
                            <Wallet size={16} />
                          </button>
                        )}
                      {canManage && doc.status === "validated" && doc.is_return !== 1 && (
                        <button
                          type="button"
                          className="icon-action"
                          title="Créer un avoir / retour"
                          aria-label="Créer un avoir / retour"
                          disabled={busy}
                          onClick={() => void createReturn(doc.id)}
                        >
                          <RotateCcw size={16} />
                        </button>
                      )}
                      <button
                        type="button"
                        className="icon-action"
                        title="Enregistrer en PDF"
                        aria-label="Enregistrer en PDF"
                        disabled={busy}
                        onClick={() => void saveDocumentPdf(doc)}
                      >
                        <FileDown size={16} />
                      </button>
                      {canManage && doc.status !== "validated" && (
                        <button
                          type="button"
                          className="icon-action danger"
                          title="Supprimer"
                          aria-label="Supprimer"
                          disabled={busy}
                          onClick={() => void removeDoc(doc.id)}
                        >
                          <Trash2 size={16} />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {visibleDocs.length === 0 && (
                <tr>
                  <td className="empty" colSpan={9}>
                    {loading ? "Chargement..." : `Aucun ${singular}`}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="table-footer">
          <span className="pagination-info">
            {filteredDocs.length === 0
              ? "0"
              : `${docStart + 1}–${Math.min(docStart + docPageSize, filteredDocs.length)}`}{" "}
            sur {filteredDocs.length}
          </span>
          <div className="pagination-controls">
            <label className="page-size">
              <span>Par page</span>
              <select value={docPageSize} onChange={(e) => setDocPageSize(Number(e.target.value))}>
                {PAGE_SIZES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="page-btn"
              disabled={safeDocPage <= 1}
              onClick={() => setDocPage(safeDocPage - 1)}
            >
              <ChevronLeft size={16} />
            </button>
            <span className="pagination-info">
              Page {safeDocPage} / {docPageCount}
            </span>
            <button
              type="button"
              className="page-btn"
              disabled={safeDocPage >= docPageCount}
              onClick={() => setDocPage(safeDocPage + 1)}
            >
              <ChevronRight size={16} />
            </button>
          </div>
        </div>
      </div>

      {selectedId !== null && selected && detail && (
        <Modal
          title={`${selected.reference} — ${selected.partner_name}`}
          onClose={closeDetail}
          wide
        >
          <div className="modal-content">
            <div className="page-header" style={{ padding: "16px 16px 0" }}>
              <div className="page-heading">
                <p style={{ margin: 0 }}>
                  {fmtDate(selected.date)} · {selected.location_name} · {STATUS[selected.status]}
                  {selected.is_return === 1 ? " · Avoir/retour" : ""}
                  {!isPurchase && (selected.contact_name || selected.contact_phone)
                    ? ` · ${[selected.contact_name, selected.contact_phone].filter(Boolean).join(" / ")}`
                    : ""}
                </p>
              </div>
              <div className="page-spacer" />
              <button
                type="button"
                className="secondary with-icon"
                disabled={busy}
                onClick={() => void saveDocumentPdf(selected)}
              >
                <FileDown size={16} /> PDF
              </button>
              {canManage &&
                selected.status === "draft" &&
                (selected.kind === "sale" || selected.kind === "purchase") && (
                  <>
                    <button
                      type="button"
                      className="primary with-icon"
                      disabled={busy}
                      onClick={() => void validateDoc(selected.id)}
                    >
                      <CheckCircle2 size={16} /> Valider
                    </button>
                    <button
                      type="button"
                      className="secondary with-icon"
                      disabled={busy}
                      onClick={() => void cancelDoc(selected.id)}
                    >
                      <XCircle size={16} /> Annuler
                    </button>
                  </>
                )}
              {canManage &&
                selected.status === "draft" &&
                (selected.kind === "quote" || selected.kind === "purchase_order") && (
                  <button
                    type="button"
                    className="secondary with-icon"
                    disabled={busy}
                    onClick={() => void convertDoc(selected.id)}
                  >
                    <ArrowRightLeft size={16} /> Convertir
                  </button>
                )}
              {canManage && selected.status === "validated" && selected.is_return !== 1 && (
                <button
                  type="button"
                  className="secondary with-icon"
                  disabled={busy}
                  onClick={() => void createReturn(selected.id)}
                >
                  <RotateCcw size={16} /> Avoir / retour
                </button>
              )}
            </div>
            <div className="table-toolbar">
              <input
                className="search-input"
                placeholder="Rechercher une ligne..."
                value={lineSearch}
                onChange={(e) => {
                  setLineSearch(e.target.value);
                  setLinePage(1);
                }}
              />
              <span className="pagination-info">
                {filteredDetailLines.length} ligne{filteredDetailLines.length > 1 ? "s" : ""}
              </span>
            </div>
            <div className="table-scroll">
              <table className="stock-table trade-detail-table">
                <thead>
                  <tr>
                    <th
                      className="sortable"
                      onClick={() => setLineSort(toggleSort(lineSort, "article"))}
                    >
                      Article <span className="sort-mark">{sortMark(lineSort, "article")}</span>
                    </th>
                    <th>Conditionnement</th>
                    <th>Référence lot</th>
                    <th
                      className="num sortable"
                      onClick={() => setLineSort(toggleSort(lineSort, "qty"))}
                    >
                      Qté <span className="sort-mark">{sortMark(lineSort, "qty")}</span>
                    </th>
                    <th
                      className="num sortable"
                      onClick={() => setLineSort(toggleSort(lineSort, "pu"))}
                    >
                      PU <span className="sort-mark">{sortMark(lineSort, "pu")}</span>
                    </th>
                    <th className="num">Remise</th>
                    <th
                      className="num sortable"
                      onClick={() => setLineSort(toggleSort(lineSort, "total"))}
                    >
                      Total <span className="sort-mark">{sortMark(lineSort, "total")}</span>
                    </th>
                    <th>Note</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleDetailLines.map((line) => (
                    <tr key={line.id}>
                      <td title={line.article_name}>
                        <span className="cell-strong">{line.article_name}</span>
                      </td>
                      <td>{line.packaging_name ?? line.unit_name ?? "Unité de base"}</td>
                      <td>
                        {line.reference ? <span className="lot-ref">{line.reference}</span> : null}
                      </td>
                      <td className="num">{fmtQty(line.quantity)}</td>
                      <td className="num">{fmtMoney(line.unit_price)}</td>
                      <td className="num">
                        {line.discount_rate > 0 && <span>{fmtQty(line.discount_rate)} %</span>}
                        {line.discount_rate > 0 && line.discount_amount > 0 && " + "}
                        {line.discount_amount > 0 && fmtMoney(line.discount_amount)}
                        {line.discount_rate <= 0 && line.discount_amount <= 0 && "—"}
                      </td>
                      <td className="num">{fmtMoney(line.line_total)}</td>
                      <td>{line.note ?? "—"}</td>
                    </tr>
                  ))}
                  {visibleDetailLines.length === 0 && (
                    <tr>
                      <td className="empty" colSpan={8}>
                        Aucune ligne
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="table-footer">
              <span className="pagination-info">
                {filteredDetailLines.length === 0
                  ? "0"
                  : `${lineStart + 1}–${Math.min(lineStart + linePageSize, filteredDetailLines.length)}`}{" "}
                sur {filteredDetailLines.length}
              </span>
              <div className="pagination-controls">
                <label className="page-size">
                  <span>Par page</span>
                  <select
                    value={linePageSize}
                    onChange={(e) => {
                      setLinePageSize(Number(e.target.value));
                      setLinePage(1);
                    }}
                  >
                    {PAGE_SIZES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  className="page-btn"
                  disabled={safeLinePage <= 1}
                  onClick={() => setLinePage(safeLinePage - 1)}
                >
                  <ChevronLeft size={16} />
                </button>
                <span className="pagination-info">
                  Page {safeLinePage} / {linePageCount}
                </span>
                <button
                  type="button"
                  className="page-btn"
                  disabled={safeLinePage >= linePageCount}
                  onClick={() => setLinePage(safeLinePage + 1)}
                >
                  <ChevronRight size={16} />
                </button>
              </div>
              <span className="trade-detail-totals">
                Sous-total lignes : <strong>{fmtMoney(detailSubtotal)}</strong>
                {detailGlobalDiscount > 0 && (
                  <>
                    {" "}
                    · Remise globale : <strong>− {fmtMoney(detailGlobalDiscount)}</strong>
                  </>
                )}{" "}
                · Net HT : <strong>{fmtMoney(selected.total_amount)}</strong>
                {(selected.tva_rate ?? 0) > 0 && (
                  <>
                    {" "}
                    · TVA {fmtQty(selected.tva_rate)} % :{" "}
                    <strong>{fmtMoney(round2(detailTtc - selected.total_amount))}</strong>
                  </>
                )}{" "}
                · Total TTC : <strong>{fmtMoney(detailTtc)}</strong>
              </span>
            </div>
          </div>
        </Modal>
      )}

      {showForm && (
        <Modal
          title={`${editing ? "Modifier" : "Nouveau"} ${singular}`}
          onClose={() => setShowForm(false)}
          wide
        >
          <form className="form" onSubmit={(event) => void submit(event)}>
            <div className="form-fields">
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12 }}>
                <label>
                  <span>
                    {partnerLabel}
                    {isPurchase ? " *" : " (optionnel)"}
                  </span>
                  <select
                    value={partnerId}
                    onChange={(e) => {
                      const v = e.target.value;
                      setPartnerId(v);
                      const p = filteredPartners.find((x) => String(x.id) === v);
                      if (p) {
                        setContactName(p.name ?? "");
                        setContactPhone(p.phone ?? "");
                      } else {
                        setContactName("");
                        setContactPhone("");
                      }
                    }}
                  >
                    <option value="">
                      {isPurchase ? "—" : "Client comptoir / non enregistré"}
                    </option>
                    {filteredPartners.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>Emplacement *</span>
                  <select
                    value={locationId}
                    onChange={(e) => {
                      setLocationId(e.target.value);
                      if (!isPurchase)
                        setLines((c) => c.map((l) => ({ ...l, reference: "", lot_locked: false })));
                    }}
                  >
                    <option value="">—</option>
                    {locations.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>Date *</span>
                  <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
                </label>
                {!isPurchase && (
                  <>
                    <label>
                      <span>Nom contact</span>
                      <input
                        type="text"
                        value={contactName}
                        onChange={(e) => setContactName(e.target.value)}
                        placeholder="Nom du client comptoir"
                      />
                    </label>
                    <label>
                      <span>Téléphone / contact</span>
                      <input
                        type="text"
                        value={contactPhone}
                        onChange={(e) => setContactPhone(e.target.value)}
                        placeholder="Téléphone ou autre contact"
                      />
                    </label>
                  </>
                )}
              </div>
              <label>
                <span>Note</span>
                <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
              </label>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12 }}>
                <label>
                  <span>TVA (%)</span>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="any"
                    value={tvaRate}
                    onChange={(e) => setTvaRate(e.target.value)}
                  />
                </label>
                <label>
                  <span>Remise globale (%)</span>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="any"
                    value={globalDiscountRate}
                    onChange={(e) => setGlobalDiscountRate(e.target.value)}
                  />
                </label>
                <label>
                  <span>Remise globale (Ar)</span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={globalDiscountAmount}
                    onChange={(e) => setGlobalDiscountAmount(e.target.value)}
                  />
                </label>
              </div>

              <div className="service-preview" style={{ gridColumn: "1 / -1" }}>
                <strong>Lignes</strong>
                {lines.map((line, index) => {
                  const articlePkgs = packagings.filter(
                    (p) => p.article_id === Number(line.article_id),
                  );
                  const articleLots = lots.filter((l) => l.article_id === Number(line.article_id));
                  const refs = refsByArticle[Number(line.article_id)] ?? [];
                  const lotValue = line.lot_locked
                    ? lotKey({
                        article_id: Number(line.article_id),
                        location_id: Number(locationId),
                        reference: line.reference || null,
                        quantity_base: 0,
                      })
                    : "";
                  return (
                    <div key={index} className="trade-line-grid">
                      <label>
                        <span>Article</span>
                        <select
                          value={line.article_id}
                          onChange={(e) => {
                            const id = Number(e.target.value);
                            updateLine(index, { article_id: e.target.value });
                            if (id) ensureRefs(id);
                          }}
                        >
                          <option value="">—</option>
                          {stockableArticles.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        <span>Conditionnement</span>
                        <select
                          value={line.packaging_id}
                          onChange={(e) => updateLine(index, { packaging_id: e.target.value })}
                        >
                          <option value="">Unité de base</option>
                          {articlePkgs.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        <span>{isPurchase ? "Référence lot" : "Lot (sortie)"}</span>
                        {isPurchase ? (
                          <>
                            <input
                              type="text"
                              list={`trade-ref-${index}`}
                              value={line.reference}
                              placeholder="Nouvelle ou existante"
                              onChange={(e) =>
                                updateLine(index, { reference: e.target.value, lot_locked: false })
                              }
                            />
                            <datalist id={`trade-ref-${index}`}>
                              {refs.map((r) => (
                                <option key={r} value={r} />
                              ))}
                            </datalist>
                          </>
                        ) : (
                          <select
                            value={lotValue}
                            onChange={(e) => {
                              const v = e.target.value;
                              if (!v) {
                                updateLine(index, { reference: "", lot_locked: false });
                                return;
                              }
                              const lot = articleLots.find((l) => lotKey(l) === v);
                              updateLine(index, {
                                reference: lot?.reference ?? "",
                                lot_locked: true,
                              });
                            }}
                          >
                            <option value="">FIFO — lot le plus ancien</option>
                            {line.lot_locked &&
                              !articleLots.some((l) => lotKey(l) === lotValue) && (
                                <option value={lotValue}>
                                  {line.reference || "Sans référence"} — indisponible
                                </option>
                              )}
                            {articleLots.map((l) => (
                              <option key={lotKey(l)} value={lotKey(l)}>
                                {l.reference ?? "Sans référence"} — {fmtQty(l.quantity_base)} dispo.
                              </option>
                            ))}
                          </select>
                        )}
                      </label>
                      <label>
                        <span>Qté</span>
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={line.quantity}
                          onChange={(e) => updateLine(index, { quantity: e.target.value })}
                        />
                      </label>
                      <label>
                        <span>{isPurchase ? "PU achat (Ar)" : "PU vente (Ar)"}</span>
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={line.unit_price}
                          onChange={(e) => updateLine(index, { unit_price: e.target.value })}
                        />
                      </label>
                      <label>
                        <span>Remise (%)</span>
                        <input
                          type="number"
                          min="0"
                          max="100"
                          step="any"
                          value={line.discountRate}
                          onChange={(e) => updateLine(index, { discountRate: e.target.value })}
                        />
                      </label>
                      <label>
                        <span>Remise (Ar)</span>
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={line.discount}
                          onChange={(e) => updateLine(index, { discount: e.target.value })}
                        />
                      </label>
                      <button
                        type="button"
                        className="icon-action danger"
                        disabled={lines.length === 1}
                        onClick={() => setLines((c) => c.filter((_, i) => i !== index))}
                        aria-label="Supprimer ligne"
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  );
                })}
                <button
                  type="button"
                  className="secondary with-icon"
                  onClick={() => setLines((c) => [...c, emptyLine()])}
                >
                  <Plus size={16} /> Ajouter une ligne
                </button>
                <div className="trade-totals" style={{ gridColumn: "1 / -1" }}>
                  <div>
                    <span>Sous-total brut</span>
                    <strong>{fmtMoney(draftTotals.gross)}</strong>
                  </div>
                  <div>
                    <span>Remises lignes</span>
                    <strong>− {fmtMoney(draftTotals.lineDiscount)}</strong>
                  </div>
                  <div>
                    <span>Remise globale</span>
                    <strong>− {fmtMoney(draftTotals.globalDiscount)}</strong>
                  </div>
                  <div>
                    <span>Net HT</span>
                    <strong>{fmtMoney(draftTotals.net)}</strong>
                  </div>
                  <div>
                    <span>TVA ({fmtQty(num(tvaRate))} %)</span>
                    <strong>{fmtMoney(draftTotals.tvaAmount)}</strong>
                  </div>
                  <div className="total">
                    <span>Total TTC</span>
                    <strong>{fmtMoney(draftTotals.ttc)}</strong>
                  </div>
                </div>
                <div className="form-hint">
                  Remise ligne : le pourcentage et le montant se cumulent. La remise globale
                  s'applique au sous-total net HT.
                  {!isPurchase &&
                    " · Le prix vient du lot choisi (sinon du catalogue) ; une sortie FIFO traversant plusieurs lots est découpée par lot et par prix."}
                </div>
              </div>

              {!isPurchase && !editing && draftTotal > 0 && (
                <div className="service-preview" style={{ gridColumn: "1 / -1" }}>
                  <label style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    <input
                      type="checkbox"
                      checked={payNow}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setPayNow(checked);
                        if (checked) {
                          setPayNowAmount("");
                          setPayNowDate(cashDay?.business_date ?? date);
                        }
                      }}
                    />
                    <span>Encaisser maintenant</span>
                  </label>
                  {payNow && (
                    <div className="payment-form-grid">
                      <label>
                        <span>Date du paiement</span>
                        <input
                          type="date"
                          value={payNowDate}
                          min={cashDay?.business_date ?? undefined}
                          max={cashDay?.business_date ?? undefined}
                          onChange={(e) => setPayNowDate(e.target.value)}
                        />
                        {cashDay && (
                          <span className="form-hint">
                            Journée ouverte du {fmtDate(cashDay.business_date)}
                          </span>
                        )}
                      </label>
                      <label>
                        <span>Montant encaissé (Ar)</span>
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={payNowAmount}
                          placeholder={
                            draftTotal > 0
                              ? String(Math.round(draftTotal * 100) / 100)
                              : "Total exact"
                          }
                          onChange={(e) => setPayNowAmount(e.target.value)}
                        />
                      </label>
                      <label>
                        <span>Mode</span>
                        <select
                          value={payNowMethod}
                          onChange={(e) => setPayNowMethod(e.target.value as any)}
                        >
                          {PAYMENT_METHODS.map((m) => (
                            <option key={m.value} value={m.value}>
                              {m.label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="payment-note">
                        <span>Note</span>
                        <input
                          type="text"
                          value={payNowNote}
                          placeholder="Espèces, virement, chèque..."
                          onChange={(e) => setPayNowNote(e.target.value)}
                        />
                      </label>
                    </div>
                  )}
                  {payNow && (
                    <div className="form-hint">
                      {payNowAmount.trim() === "" ? (
                        <>
                          Montant : <strong>{fmtMoney(draftTotal)}</strong> · le total exact est
                          recalculé après découpage FIFO.
                        </>
                      ) : (
                        <>
                          Reste à payer :{" "}
                          <strong>
                            {fmtMoney(
                              Math.max(
                                0,
                                draftTotal - (Number(payNowAmount.replace(",", ".")) || 0),
                              ),
                            )}
                          </strong>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}

              {error && <div className="error-banner">{error}</div>}
            </div>
            <footer className="form-actions">
              <button type="button" className="secondary" onClick={() => setShowForm(false)}>
                Annuler
              </button>
              <button type="submit" className="primary" disabled={busy}>
                Enregistrer
              </button>
            </footer>
          </form>
        </Modal>
      )}
      {paymentDoc && (
        <Modal
          title={`Paiements — ${paymentDoc.reference}`}
          onClose={() => setPaymentDoc(null)}
          className="modal-payment"
        >
          <form className="form" onSubmit={(event) => void submitPayment(event)}>
            <div className="form-fields">
              <div className="payment-summary">
                <div>
                  <span>Partenaire</span>
                  <strong>{paymentDoc.partner_name}</strong>
                </div>
                <div>
                  <span>Total TTC</span>
                  <strong>{fmtMoney(ttcOf(paymentDoc))}</strong>
                </div>
                <div>
                  <span>Payé</span>
                  <strong>{fmtMoney(paymentDoc.paid_amount)}</strong>
                </div>
                <div>
                  <span>Reste</span>
                  <strong>
                    {fmtMoney(Math.max(0, ttcOf(paymentDoc) - paymentDoc.paid_amount))}
                  </strong>
                </div>
              </div>
              <div className="payment-progress" aria-hidden="true">
                <span
                  style={{
                    width: `${ttcOf(paymentDoc) > 0 ? Math.min(100, (paymentDoc.paid_amount / ttcOf(paymentDoc)) * 100) : 0}%`,
                  }}
                />
              </div>
              <div className="payment-status-line">
                <span
                  className={`stock-badge ${paymentDoc.payment_status === "paid" ? "ok" : paymentDoc.payment_status === "partial" ? "low" : "out"}`}
                >
                  {PAYMENT[paymentDoc.payment_status] ?? paymentDoc.payment_status}
                </span>
                <span className="form-hint">
                  {payments.length} paiement{payments.length > 1 ? "s" : ""} enregistré
                  {payments.length > 1 ? "s" : ""}
                </span>
              </div>

              <div className="payment-history">
                <table className="stock-table payment-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th className="num">Montant</th>
                      <th>Mode</th>
                      <th>Note</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {payments.map((payment) => (
                      <tr key={payment.id}>
                        <td>{fmtDate(payment.paid_at)}</td>
                        <td className="num">{fmtMoney(payment.amount)}</td>
                        <td>{PAYMENT_METHOD_LABEL[payment.method] ?? payment.method ?? "—"}</td>
                        <td title={payment.note ?? ""}>{payment.note || "—"}</td>
                        <td className="actions">
                          {canManage && (
                            <button
                              type="button"
                              className="icon-action danger"
                              title="Supprimer le paiement"
                              aria-label="Supprimer le paiement"
                              disabled={busy}
                              onClick={() => void deletePayment(payment)}
                            >
                              <Trash2 size={15} />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                    {payments.length === 0 && (
                      <tr>
                        <td className="empty" colSpan={5}>
                          Aucun paiement
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {canManage ? (
                <>
                  <div className="payment-form-grid">
                    <label>
                      <span>Date du paiement</span>
                      <input
                        type="date"
                        value={paymentDate}
                        min={cashDay?.business_date ?? undefined}
                        max={cashDay?.business_date ?? undefined}
                        onChange={(e) => setPaymentDate(e.target.value)}
                      />
                      {cashDay && (
                        <span className="form-hint">
                          Journée ouverte du {fmtDate(cashDay.business_date)}
                        </span>
                      )}
                    </label>
                    <label>
                      <span>Montant (Ar)</span>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={paymentAmount}
                        placeholder={String(
                          Math.max(0, round2(ttcOf(paymentDoc) - paymentDoc.paid_amount)),
                        )}
                        onChange={(e) => setPaymentAmount(e.target.value)}
                      />
                    </label>
                    <label>
                      <span>Mode</span>
                      <select
                        value={paymentMethod}
                        onChange={(e) => setPaymentMethod(e.target.value as any)}
                      >
                        {PAYMENT_METHODS.map((m) => (
                          <option key={m.value} value={m.value}>
                            {m.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="payment-note">
                      <span>Note</span>
                      <input
                        type="text"
                        value={paymentNote}
                        placeholder="Espèces, virement, chèque..."
                        onChange={(e) => setPaymentNote(e.target.value)}
                      />
                    </label>
                  </div>
                  {error && <div className="error-banner">{error}</div>}
                </>
              ) : (
                <div className="info-banner">
                  Consultation seule : votre rôle ne permet pas d'ajouter un paiement.
                </div>
              )}
            </div>
            <footer className="form-actions">
              <button type="button" className="secondary" onClick={() => setPaymentDoc(null)}>
                Fermer
              </button>
              {canManage && (
                <button
                  type="submit"
                  className="primary"
                  disabled={busy || paymentDoc.status === "cancelled"}
                >
                  Ajouter le paiement
                </button>
              )}
            </footer>
          </form>
        </Modal>
      )}

      {pdfData &&
        createPortal(
          <article className="print-sheet">
            <header className="print-head">
              <div>
                <h1>{company?.name?.trim() || "NovaChrono"}</h1>
                {company?.address && <span>{company.address}</span>}
                {(company?.phone || company?.email) && (
                  <span>{[company.phone, company.email].filter(Boolean).join(" · ")}</span>
                )}
                {(company?.nif || company?.stat || company?.rcs) && (
                  <span className="print-company-ids">
                    {company.nif ? `NIF : ${company.nif}` : ""}
                    {company.nif && (company.stat || company.rcs) ? " · " : ""}
                    {company.stat ? `STAT : ${company.stat}` : ""}
                    {company.stat && company.rcs ? " · " : ""}
                    {company.rcs ? `RCS : ${company.rcs}` : ""}
                  </span>
                )}
              </div>
              <div className="print-doc-title">
                <h2>{pdfTitle}</h2>
                <strong>{pdfData.document.reference}</strong>
              </div>
            </header>
            <div className="print-info">
              <div>
                <span>Date</span>
                <strong>{fmtDate(pdfData.document.date)}</strong>
              </div>
              <div>
                <span>{partnerLabel}</span>
                <strong>{pdfData.document.partner_name}</strong>
              </div>
              <div>
                <span>Emplacement</span>
                <strong>{pdfData.document.location_name}</strong>
              </div>
              <div>
                <span>Statut</span>
                <strong>{STATUS[pdfData.document.status]}</strong>
              </div>
              {(pdfData.document.contact_name || pdfData.document.contact_phone) && (
                <div>
                  <span>Contact</span>
                  <strong>
                    {[pdfData.document.contact_name, pdfData.document.contact_phone]
                      .filter(Boolean)
                      .join(" / ")}
                  </strong>
                </div>
              )}
              {pdfData.document.note && (
                <div className="print-note">
                  <span>Note</span>
                  <strong>{pdfData.document.note}</strong>
                </div>
              )}
            </div>
            <table className="print-table">
              <thead>
                <tr>
                  <th>Article</th>
                  <th>Conditionnement</th>
                  <th>Référence lot</th>
                  <th className="num">Qté</th>
                  <th className="num">PU</th>
                  <th className="num">Remise</th>
                  <th className="num">Total</th>
                </tr>
              </thead>
              <tbody>
                {pdfData.lines.map((line) => (
                  <tr key={line.id}>
                    <td>{line.article_name}</td>
                    <td>{line.packaging_name ?? line.unit_name ?? "Unité de base"}</td>
                    <td>{line.reference ?? ""}</td>
                    <td className="num">{fmtQty(line.quantity)}</td>
                    <td className="num">{fmtMoney(line.unit_price)}</td>
                    <td className="num">
                      {line.discount_rate > 0 && <span>{fmtQty(line.discount_rate)} %</span>}
                      {line.discount_rate > 0 && line.discount_amount > 0 && " + "}
                      {line.discount_amount > 0 && fmtMoney(line.discount_amount)}
                      {line.discount_rate <= 0 && line.discount_amount <= 0 && "—"}
                    </td>
                    <td className="num">{fmtMoney(line.line_total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="print-bottom">
              <div className="print-payment">
                <div>
                  <span>Payé</span>
                  <strong>{fmtMoney(pdfData.document.paid_amount)}</strong>
                </div>
                <div>
                  <span>Reste</span>
                  <strong>{fmtMoney(Math.max(0, pdfTtc - pdfData.document.paid_amount))}</strong>
                </div>
              </div>
              <div className="print-totals">
                <div>
                  <span>Sous-total lignes</span>
                  <strong>{fmtMoney(pdfSubtotal)}</strong>
                </div>
                {pdfGlobalDiscount > 0 && (
                  <div>
                    <span>Remise globale</span>
                    <strong>− {fmtMoney(pdfGlobalDiscount)}</strong>
                  </div>
                )}
                <div>
                  <span>Net HT</span>
                  <strong>{fmtMoney(pdfData.document.total_amount)}</strong>
                </div>
                {(pdfData.document.tva_rate ?? 0) > 0 && (
                  <div>
                    <span>TVA ({fmtQty(pdfData.document.tva_rate)} %)</span>
                    <strong>{fmtMoney(round2(pdfTtc - pdfData.document.total_amount))}</strong>
                  </div>
                )}
                <div className="print-total">
                  <span>Total TTC</span>
                  <strong>{fmtMoney(pdfTtc)}</strong>
                </div>
              </div>
            </div>
            <footer className="print-footer">
              Document généré par {company?.name?.trim() || "NovaChrono"}
            </footer>
          </article>,
          document.body,
        )}
    </div>
  );
}
