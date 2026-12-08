import type { Permission } from "./permissions";

export interface Category {
  id: number;
  name: string;
  parent_id: number | null;
  description: string | null;
}

export interface Unit {
  id: number;
  code: string;
  name: string;
}

export interface Packaging {
  id: number;
  code: string;
  name: string;
}

export interface Article {
  id: number;
  stockable: 0 | 1;
  unit_price: number;
  min_stock: number;
  name: string;
  description: string | null;
  category_id: number | null;
  unit_id: number | null;
}

export interface ArticlePackaging {
  id: number;
  article_id: number;
  packaging_id: number | null;
  name: string;
  parent_id: number | null;
  quantity_per_parent: number;
  base_unit_factor: number;
  /** Prix de vente d'une unité de ce conditionnement (0 = prix de base × facteur). */
  unit_price: number;
}

export interface ArticleConsumption {
  id: number;
  article_id: number;
  consumed_article_id: number;
  consumed_packaging_id: number | null;
  quantity: number;
}

export interface StockLocation {
  id: number;
  name: string;
  description: string | null;
}

export type StockMovementKind =
  "in" | "out" | "transfer_in" | "transfer_out" | "adjustment" | "service";

export interface StockMovement {
  id: number;
  occurred_at: string;
  kind: StockMovementKind;
  article_id: number;
  location_id: number;
  related_location_id: number | null;
  quantity_base: number;
  unit_cost_base: number;
  total_cost: number;
  packaging_id: number | null;
  input_quantity: number | null;
  /** Référence du lot (entrée) ou lot ciblé (sortie, transfert, service). */
  reference: string | null;
  /** 1 = la sortie doit consommer exactement cette référence (null = lot sans référence). */
  reference_locked: 0 | 1;
  note: string | null;
  group_id: string | null;
  service_article_id: number | null;
  service_quantity: number | null;
  /** Ligne commerciale source (vente/achat/retour), pour le calcul de marge. */
  trade_line_id: number | null;
}

export interface StockMovementView extends StockMovement {
  article_name: string;
  location_name: string;
  related_location_name: string | null;
  packaging_name: string | null;
  service_article_name: string | null;
}

export interface StockLevel {
  article_id: number;
  article_name: string;
  unit_name: string | null;
  location_id: number;
  location_name: string;
  quantity_base: number;
  value: number;
  min_stock: number;
}

/** Quantité restante d'un lot (référence) à un emplacement. */
export interface StockLot {
  article_id: number;
  location_id: number;
  reference: string | null;
  quantity_base: number;
}

/** Détail d'un lot pour l'affichage : article, prix unitaire moyen et valeur. */
export interface StockLotDetail extends StockLot {
  article_name: string;
  unit_name: string | null;
  location_name: string;
  unit_cost_base: number;
  value: number;
  opened_at: string;
}

/** Prix de vente explicite d'un lot pour un conditionnement (null = base). */
export interface LotSalePrice {
  id: number;
  article_id: number;
  reference: string | null;
  packaging_id: number | null;
  unit_price: number;
  updated_at: string;
}

export interface LotSalePriceView extends LotSalePrice {
  article_name: string;
  packaging_name: string | null;
}

export interface SetLotSalePriceInput {
  article_id: number;
  reference: string | null;
  packaging_id: number | null;
  unit_price: number;
}

export interface LotPriceApi {
  list(): Promise<LotSalePriceView[]>;
  /** Upsert ; unit_price = 0 supprime le prix explicite (retour au catalogue). */
  set(data: SetLotSalePriceInput): Promise<LotSalePrice | null>;
}

/** Ligne de transfert : quantité en unité de base d'un lot donné. */
export interface StockLotLine {
  reference: string | null;
  quantity: number;
}

/** Lot choisi pour un composant d'un service. */
export interface StockLotSelection {
  consumed_article_id: number;
  reference: string | null;
  locked: boolean;
}

export interface StockEntryInput {
  article_id: number;
  location_id: number;
  packaging_id: number | null;
  quantity: number;
  total_cost: number;
  reference?: string | null;
  note?: string | null;
  occurred_at?: string | null;
  /** Renseigné par les documents commerciaux, jamais par l'écran Stock. */
  trade_line_id?: number | null;
}

export interface StockIssueInput {
  article_id: number;
  location_id: number;
  packaging_id: number | null;
  quantity: number;
  /** Lot à sortir ; null avec lot_locked = true cible le lot sans référence. */
  reference?: string | null;
  lot_locked?: boolean;
  note?: string | null;
  occurred_at?: string | null;
  /** Renseigné par les documents commerciaux, jamais par l'écran Stock. */
  trade_line_id?: number | null;
}

export interface StockTransferInput {
  article_id: number;
  from_location_id: number;
  to_location_id: number;
  packaging_id: number | null;
  quantity: number;
  reference?: string | null;
  /** Transfert de plusieurs lots en une seule opération (quantités de base). */
  lots?: StockLotLine[];
  note?: string | null;
  occurred_at?: string | null;
}

export interface ServiceRunInput {
  service_article_id: number;
  location_id: number;
  quantity: number;
  /** Lot forcé par composant ; absent = FIFO par défaut. */
  lots?: StockLotSelection[];
  note?: string | null;
  occurred_at?: string | null;
}

export interface StockMovementUpdate {
  quantity?: number;
  packaging_id?: number | null;
  total_cost?: number;
  reference?: string | null;
  lot_locked?: boolean;
  note?: string | null;
  occurred_at?: string | null;
}

export interface StockApi {
  levels(): Promise<StockLevel[]>;
  movements(limit?: number): Promise<StockMovementView[]>;
  lots(locationId: number): Promise<StockLot[]>;
  lotDetails(): Promise<StockLotDetail[]>;
  references(articleId: number): Promise<string[]>;
  receive(data: StockEntryInput): Promise<StockMovement>;
  issue(data: StockIssueInput): Promise<StockMovement>;
  transfer(data: StockTransferInput): Promise<StockMovement[]>;
  runService(data: ServiceRunInput): Promise<StockMovement[]>;
  updateMovement(id: number, data: StockMovementUpdate): Promise<StockMovement>;
  removeMovement(id: number): Promise<void>;
}

export type InventoryStatus = "draft" | "in_progress" | "validated" | "cancelled";
export type InventoryScope = "full" | "partial";

export interface InventorySession {
  id: number;
  reference: string;
  status: InventoryStatus;
  location_id: number;
  scope: InventoryScope;
  note: string | null;
  created_at: string;
  started_at: string | null;
  validated_at: string | null;
  cancelled_at: string | null;
}

export interface InventoryLine {
  id: number;
  session_id: number;
  article_id: number;
  location_id: number;
  lot_reference: string | null;
  expected_base: number;
  counted_base: number | null;
  delta_base: number | null;
  unit_cost_base: number;
  adjustment_movement_id: number | null;
  note: string | null;
}

export interface InventoryLineView extends InventoryLine {
  article_name: string;
  unit_name: string | null;
  location_name: string;
}

export interface InventorySessionView extends InventorySession {
  location_name: string;
  line_count: number;
  counted_count: number;
  discrepancy_count: number;
}

export interface CreateInventorySessionInput {
  location_id: number;
  scope: InventoryScope;
  note?: string | null;
}

export interface InventoryLineInput {
  id: number;
  counted_base: number | null;
  note?: string | null;
}

export interface InventoryApi {
  sessions(): Promise<InventorySessionView[]>;
  get(id: number): Promise<{ session: InventorySessionView; lines: InventoryLineView[] }>;
  create(data: CreateInventorySessionInput): Promise<InventorySession>;
  start(id: number): Promise<InventorySession>;
  updateLines(sessionId: number, lines: InventoryLineInput[]): Promise<InventoryLineView[]>;
  validate(id: number): Promise<InventorySession>;
  cancel(id: number): Promise<InventorySession>;
  remove(id: number): Promise<void>;
}

export type PartnerKind = "supplier" | "customer" | "both";
export type TradeKind = "purchase" | "sale" | "quote" | "purchase_order";
export type TradeStatus = "draft" | "validated" | "cancelled";
export type PaymentStatus = "unpaid" | "partial" | "paid";
export type PaymentMethod = "cash" | "mobile_money" | "bank_transfer" | "check" | "other";

export interface Partner {
  id: number;
  kind: PartnerKind;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  note: string | null;
}

export interface PartnerStatementLine {
  id: number;
  reference: string;
  kind: TradeKind;
  is_return: 0 | 1;
  status: TradeStatus;
  date: string;
  total_amount: number;
  tva_rate: number;
  paid_amount: number;
  balance: number;
  payment_status: PaymentStatus;
}

export interface PartnerStatement {
  partner: Partner;
  documents: PartnerStatementLine[];
  totals: {
    sales_total: number;
    purchases_total: number;
    paid: number;
    balance: number;
  };
}

export interface TradeDocument {
  id: number;
  reference: string;
  kind: TradeKind;
  partner_id: number | null;
  contact_name: string | null;
  contact_phone: string | null;
  location_id: number;
  status: TradeStatus;
  date: string;
  note: string | null;
  /** Montant net (total des lignes après remise globale) en devise de l'entreprise. */
  total_amount: number;
  /** Taux de TVA du document (0 = non applicable). */
  tva_rate: number;
  /** Remise globale du document en pourcentage. */
  discount_rate: number;
  /** Remise globale du document en devise (montant HT). */
  discount_amount: number;
  paid_amount: number;
  payment_status: PaymentStatus;
  created_at: string;
  validated_at: string | null;
  cancelled_at: string | null;
  is_return: 0 | 1;
  source_document_id: number | null;
}

export interface TradeLine {
  id: number;
  document_id: number;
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

export interface TradeDocumentView extends TradeDocument {
  partner_name: string;
  location_name: string;
  line_count: number;
}

export interface TradeLineView extends TradeLine {
  article_name: string;
  packaging_name: string | null;
  /** Unité de base de l'article (affichée quand aucun conditionnement n'est utilisé). */
  unit_name: string | null;
}

export type NewPartner = Omit<Partner, "id">;

export interface TradeLineInput {
  article_id: number;
  packaging_id: number | null;
  quantity: number;
  unit_price: number;
  /** Remise commerciale en devise (montant HT) appliquée à la ligne. */
  discount_amount?: number;
  /** Remise commerciale en pourcentage appliquée à la ligne. */
  discount_rate?: number;
  reference?: string | null;
  lot_locked?: boolean;
  note?: string | null;
}

export interface CreateTradeDocumentInput {
  kind: TradeKind;
  partner_id: number | null;
  contact_name?: string | null;
  contact_phone?: string | null;
  location_id: number;
  date: string;
  note?: string | null;
  /** Taux de TVA du document (0 = non applicable). */
  tva_rate?: number;
  /** Remise globale du document en pourcentage. */
  discount_rate?: number;
  /** Remise globale du document en devise (montant HT). */
  discount_amount?: number;
  is_return?: boolean;
  source_document_id?: number | null;
  lines: TradeLineInput[];
  /** Encaissement immédiat enregistré en même temps que la vente. */
  payment?: {
    amount: number;
    /** true = encaisser le total recalculé du document (après découpage FIFO). */
    full?: boolean;
    paid_at?: string;
    note?: string | null;
    method?: PaymentMethod;
  } | null;
}

export interface UpdateTradeDocumentInput {
  partner_id?: number | null;
  contact_name?: string | null;
  contact_phone?: string | null;
  location_id?: number;
  date?: string;
  note?: string | null;
  tva_rate?: number;
  discount_rate?: number;
  discount_amount?: number;
  lines?: TradeLineInput[];
}

export interface TradePayment {
  id: number;
  document_id: number;
  amount: number;
  paid_at: string;
  note: string | null;
  method: PaymentMethod;
  created_at: string;
}

export interface CreateTradePaymentInput {
  document_id: number;
  amount: number;
  paid_at: string;
  note?: string | null;
  method?: PaymentMethod;
}

/** Encaissement immédiat d'une vente rapide : le total exact est calculé côté serveur. */
export interface QuickSalePaymentInput {
  /**
   * Montant remis par le client. Il doit couvrir le total exact ; absent, le
   * total exact est encaissé. La différence est rendue au client.
   */
  received?: number;
  paid_at?: string;
  note?: string | null;
  method?: PaymentMethod;
}

/**
 * Vente comptoir : crée, valide et encaisse la vente dans une seule transaction.
 * `payment: null` valide la vente à crédit, sans encaissement.
 */
export interface QuickSaleInput
  extends Omit<CreateTradeDocumentInput, "kind" | "is_return" | "source_document_id" | "payment"> {
  payment?: QuickSalePaymentInput | null;
}

export interface QuickSaleResult {
  document: TradeDocumentView;
  lines: TradeLineView[];
  /** Monnaie rendue au client (0 si le montant exact a été encaissé). */
  change: number;
}

export interface TradeApi {
  documents(kind?: TradeKind): Promise<TradeDocumentView[]>;
  get(id: number): Promise<{ document: TradeDocumentView; lines: TradeLineView[] }>;
  create(data: CreateTradeDocumentInput): Promise<TradeDocument>;
  /** Crée, valide et encaisse une vente comptoir en une seule transaction. */
  quickSale(data: QuickSaleInput): Promise<QuickSaleResult>;
  update(id: number, data: UpdateTradeDocumentInput): Promise<TradeDocument>;
  validate(id: number): Promise<TradeDocument>;
  cancel(id: number): Promise<TradeDocument>;
  remove(id: number): Promise<void>;
  createReturn(sourceId: number): Promise<TradeDocument>;
  /** Convertit un devis (ou un bon de commande) en document commercial brouillon. */
  convert(sourceId: number): Promise<TradeDocument>;
  payments(documentId: number): Promise<TradePayment[]>;
  addPayment(data: CreateTradePaymentInput): Promise<TradePayment>;
  removePayment(documentId: number, paymentId: number): Promise<void>;
}

export interface ExpenseCategory {
  id: number;
  name: string;
  description: string | null;
}

export type NewExpenseCategory = Omit<ExpenseCategory, "id">;

export interface Expense {
  id: number;
  date: string;
  category_id: number;
  amount: number;
  method: PaymentMethod;
  payee: string | null;
  reference: string | null;
  note: string | null;
  created_at: string;
}

export interface ExpenseView extends Expense {
  category_name: string;
}

export interface CreateExpenseInput {
  date: string;
  category_id: number;
  amount: number;
  method?: PaymentMethod;
  payee?: string | null;
  reference?: string | null;
  note?: string | null;
}

export type UpdateExpenseInput = Partial<CreateExpenseInput>;

export type ExpensesApi = Resource<ExpenseView, CreateExpenseInput>;

export interface PdfResult {
  saved: boolean;
  canceled?: boolean;
  filePath?: string;
}

export interface PdfApi {
  saveTrade(reference: string): Promise<PdfResult>;
}

/** Entrée du journal d'audit applicatif. */
export interface AuditLogEntry {
  id: number;
  occurred_at: string;
  actor: string;
  action: string;
  entity: string;
  entity_id: string | null;
  summary: string;
  details: string | null;
  before_data: string | null;
  after_data: string | null;
}

export interface AuditLogInput {
  actor?: string;
  action: string;
  entity: string;
  entity_id?: number | string | null;
  summary: string;
  details?: unknown;
  before?: unknown;
  after?: unknown;
}

export interface AuditApi {
  list(limit?: number): Promise<AuditLogEntry[]>;
}

export interface DashboardDocumentTotals {
  total: number;
  count: number;
}

export interface DashboardLowStock {
  article_id: number;
  article_name: string;
  unit_name: string | null;
  quantity_base: number;
  min_stock: number;
  missing: number;
}

export interface DashboardTopArticle {
  article_id: number;
  article_name: string;
  unit_name: string | null;
  quantity: number;
  revenue: number;
}

export interface DashboardData {
  today: string;
  month_start: string;
  sales_today: DashboardDocumentTotals;
  sales_month: DashboardDocumentTotals;
  purchases_today: DashboardDocumentTotals;
  purchases_month: DashboardDocumentTotals;
  expenses_today: DashboardDocumentTotals;
  expenses_month: DashboardDocumentTotals;
  receivables: DashboardDocumentTotals;
  payables: DashboardDocumentTotals;
  stock: {
    value: number;
    article_count: number;
    low_stock_count: number;
    out_of_stock_count: number;
  };
  low_stock: DashboardLowStock[];
  top_articles: DashboardTopArticle[];
  recent_activity: AuditLogEntry[];
}

export interface DashboardApi {
  get(): Promise<DashboardData>;
}

export type MarginGroupBy = "article" | "partner" | "day" | "month";

export interface MarginReportQuery {
  from: string;
  to: string;
  group_by: MarginGroupBy;
  /** Filtre optionnel sur un client (fiche partenaire). */
  partner_id?: number | null;
  /** Filtre optionnel sur un emplacement de stock. */
  location_id?: number | null;
}

export interface MarginReportRow {
  key: string;
  label: string;
  quantity_base: number;
  revenue: number;
  cost: number;
  margin: number;
  /** Marge / CA HT ; null si le CA est nul. */
  margin_rate: number | null;
  document_count: number;
}

export interface MarginReportTotals {
  quantity_base: number;
  revenue: number;
  cost: number;
  margin: number;
  margin_rate: number | null;
  document_count: number;
  line_count: number;
  /** CA dont le coût FIFO n'est pas connu (ventes antérieures au suivi). */
  uncosted_revenue: number;
  uncosted_line_count: number;
}

export interface MarginReport {
  from: string;
  to: string;
  group_by: MarginGroupBy;
  rows: MarginReportRow[];
  totals: MarginReportTotals;
  /** Avoirs de la période, affichés à part (non déduits du coût FIFO). */
  returns: { revenue: number; document_count: number };
}

export interface ReportsApi {
  margin(query: MarginReportQuery): Promise<MarginReport>;
}

export interface BackupEntry {
  name: string;
  size: number;
  created_at: string;
}

export interface RestoreBackupResult {
  restored: string;
  safety_backup: string;
}

export interface BackupApi {
  list(): Promise<BackupEntry[]>;
  create(): Promise<BackupEntry>;
  restore(name: string): Promise<RestoreBackupResult>;
  openFolder(): Promise<void>;
}

export type CashDayStatus = "open" | "closed";
export type CashMovementKind = "in" | "out";

export interface CashDay {
  id: number;
  business_date: string;
  status: CashDayStatus;
  opening_amount: number;
  opened_at: string;
  opened_by: string;
  closing_counted: number | null;
  closing_theoretical: number | null;
  difference: number | null;
  closed_at: string | null;
  closed_by: string | null;
  note: string | null;
  closing_note: string | null;
}

export interface CashMovement {
  id: number;
  day_id: number;
  occurred_at: string;
  kind: CashMovementKind;
  amount: number;
  reason: string;
  note: string | null;
  created_at: string;
}

export interface CashDaySummary {
  sales_in: number;
  purchases_out: number;
  /** Dépenses réglées en espèces sur cette journée. */
  expenses_out: number;
  manual_in: number;
  manual_out: number;
  expected: number;
}

export interface CashDayView extends CashDay {
  movement_count: number;
  summary: CashDaySummary;
}

export interface CashDayDetail {
  day: CashDayView;
  movements: CashMovement[];
}

export interface OpenCashDayInput {
  business_date?: string;
  opening_amount: number;
  note?: string | null;
}

export interface CloseCashDayInput {
  closing_counted: number;
  closing_note?: string | null;
}

export interface CreateCashMovementInput {
  day_id: number;
  kind: CashMovementKind;
  amount: number;
  reason: string;
  note?: string | null;
  occurred_at?: string | null;
}

export interface CashApi {
  current(): Promise<CashDayView | null>;
  list(limit?: number): Promise<CashDayView[]>;
  get(id: number): Promise<CashDayDetail>;
  open(data: OpenCashDayInput): Promise<CashDayView>;
  close(id: number, data: CloseCashDayInput): Promise<CashDayView>;
  addMovement(data: CreateCashMovementInput): Promise<CashMovement>;
}

export interface CompanySettings {
  id: number;
  name: string;
  address: string | null;
  phone: string | null;
  email: string | null;
  nif: string | null;
  stat: string | null;
  rcs: string | null;
  logo: string | null;
  updated_at: string;
}

export type CompanySettingsInput = Omit<CompanySettings, "id" | "updated_at">;

export interface CompanyApi {
  get(): Promise<CompanySettings>;
  update(data: CompanySettingsInput): Promise<CompanySettings>;
}

export type NewStockLocation = Omit<StockLocation, "id">;

export type NewCategory = Omit<Category, "id">;
export type NewUnit = Omit<Unit, "id">;
export type NewPackaging = Omit<Packaging, "id">;
export type NewArticle = Omit<Article, "id">;
export type NewArticlePackaging = Omit<ArticlePackaging, "id" | "base_unit_factor">;
export type NewArticleConsumption = Omit<ArticleConsumption, "id">;

export interface Resource<T, C> {
  list(): Promise<T[]>;
  create(data: C): Promise<T>;
  update(id: number, data: Partial<C>): Promise<void>;
  remove(id: number): Promise<void>;
}

/** Rôle applicatif : nom, description et permissions accordées. */
export interface Role {
  id: number;
  name: string;
  description: string | null;
  permissions: Permission[];
  is_system: 0 | 1;
  user_count: number;
  created_at: string;
  updated_at: string;
}

export interface RoleInput {
  name: string;
  description?: string | null;
  permissions: Permission[];
}

export interface User {
  id: number;
  username: string;
  full_name: string;
  role_id: number;
  role_name: string;
  active: 0 | 1;
  created_at: string;
  updated_at: string;
  last_login_at: string | null;
}

export interface AuthUser extends User {
  permissions: Permission[];
}

export interface SetupAdminInput {
  username: string;
  full_name: string;
  password: string;
}

export interface LoginInput {
  username: string;
  password: string;
  /** Mémorise la session pendant 4 heures, même après fermeture de l'application. */
  remember?: boolean;
}

export interface ChangePasswordInput {
  current_password: string;
  new_password: string;
}

export interface AuthStatus {
  needs_setup: boolean;
  user: AuthUser | null;
}

export interface AppInfo {
  name: string;
  version: string;
}

export interface AppApi {
  info(): Promise<AppInfo>;
  openExternal(url: string): Promise<void>;
}

export interface CreateUserInput {
  username: string;
  full_name: string;
  role_id: number;
  password: string;
  active?: 0 | 1;
}

export interface UpdateUserInput {
  username?: string;
  full_name?: string;
  role_id?: number;
  active?: 0 | 1;
  /** Nouveau mot de passe ; absent ou null = inchangé. */
  password?: string | null;
}

export interface AuthApi {
  status(): Promise<AuthStatus>;
  setup(data: SetupAdminInput): Promise<AuthUser>;
  login(data: LoginInput): Promise<AuthUser>;
  logout(): Promise<void>;
  me(): Promise<AuthUser | null>;
  changePassword(data: ChangePasswordInput): Promise<void>;
}

export interface UsersApi {
  list(): Promise<User[]>;
  create(data: CreateUserInput): Promise<User>;
  update(id: number, data: UpdateUserInput): Promise<User>;
  remove(id: number): Promise<void>;
}

export interface RolesApi {
  list(): Promise<Role[]>;
  create(data: RoleInput): Promise<Role>;
  update(id: number, data: RoleInput): Promise<Role>;
  remove(id: number): Promise<void>;
}

export interface PartnersApi extends Resource<Partner, NewPartner> {
  statement(id: number): Promise<PartnerStatement>;
}

export interface Api {
  app: AppApi;
  categories: Resource<Category, NewCategory>;
  units: Resource<Unit, NewUnit>;
  packaging: Resource<Packaging, NewPackaging>;
  articles: Resource<Article, NewArticle>;
  articlePackaging: Resource<ArticlePackaging, NewArticlePackaging>;
  articleConsumptions: Resource<ArticleConsumption, NewArticleConsumption>;
  stockLocations: Resource<StockLocation, NewStockLocation>;
  partners: PartnersApi;
  expenseCategories: Resource<ExpenseCategory, NewExpenseCategory>;
  expenses: ExpensesApi;
  stock: StockApi;
  lotPrices: LotPriceApi;
  inventory: InventoryApi;
  trade: TradeApi;
  pdf: PdfApi;
  audit: AuditApi;
  dashboard: DashboardApi;
  reports: ReportsApi;
  backup: BackupApi;
  cash: CashApi;
  company: CompanyApi;
  auth: AuthApi;
  users: UsersApi;
  roles: RolesApi;
}
