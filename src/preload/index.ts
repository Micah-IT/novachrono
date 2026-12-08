import { contextBridge, ipcRenderer } from "electron";
import type {
  Api,
  AppInfo,
  Article,
  ArticleConsumption,
  ArticlePackaging,
  AuditLogEntry,
  AuthStatus,
  AuthUser,
  BackupEntry,
  CashDayDetail,
  CashDayView,
  CashMovement,
  Category,
  ChangePasswordInput,
  CloseCashDayInput,
  CompanySettings,
  CompanySettingsInput,
  CreateCashMovementInput,
  CreateExpenseInput,
  CreateInventorySessionInput,
  CreateTradeDocumentInput,
  CreateTradePaymentInput,
  CreateUserInput,
  DashboardData,
  ExpenseCategory,
  ExpenseView,
  InventoryLineInput,
  InventoryLineView,
  InventorySession,
  InventorySessionView,
  LoginInput,
  LotSalePrice,
  QuickSaleInput,
  QuickSaleResult,
  LotSalePriceView,
  MarginReport,
  NewArticle,
  NewArticleConsumption,
  NewArticlePackaging,
  NewCategory,
  NewExpenseCategory,
  NewPackaging,
  NewPartner,
  NewStockLocation,
  NewUnit,
  OpenCashDayInput,
  Packaging,
  Partner,
  PdfResult,
  RestoreBackupResult,
  Role,
  RoleInput,
  ServiceRunInput,
  SetLotSalePriceInput,
  SetupAdminInput,
  StockEntryInput,
  StockIssueInput,
  StockLevel,
  StockLocation,
  StockLot,
  StockLotDetail,
  StockMovement,
  StockMovementUpdate,
  StockMovementView,
  StockTransferInput,
  TradeDocument,
  TradeDocumentView,
  TradeKind,
  TradePayment,
  Unit,
  UpdateTradeDocumentInput,
  UpdateUserInput,
  User,
} from "@shared/types";

function crud<T, C>(name: string) {
  return {
    list: () => ipcRenderer.invoke(`${name}:list`) as Promise<T[]>,
    create: (data: C) => ipcRenderer.invoke(`${name}:create`, data) as Promise<T>,
    update: (id: number, data: Partial<C>) =>
      ipcRenderer.invoke(`${name}:update`, id, data) as Promise<void>,
    remove: (id: number) => ipcRenderer.invoke(`${name}:remove`, id) as Promise<void>,
  };
}

const api: Api = {
  app: {
    info: () => ipcRenderer.invoke("app:info") as Promise<AppInfo>,
    openExternal: (url: string) => ipcRenderer.invoke("app:openExternal", url) as Promise<void>,
  },
  categories: crud<Category, NewCategory>("categories"),
  units: crud<Unit, NewUnit>("units"),
  packaging: crud<Packaging, NewPackaging>("packaging"),
  articles: crud<Article, NewArticle>("articles"),
  articlePackaging: crud<ArticlePackaging, NewArticlePackaging>("articlePackaging"),
  articleConsumptions: crud<ArticleConsumption, NewArticleConsumption>("articleConsumptions"),
  stockLocations: crud<StockLocation, NewStockLocation>("stockLocations"),
  partners: {
    ...crud<Partner, NewPartner>("partners"),
    statement: (id: number) =>
      ipcRenderer.invoke("partners:statement", id) as Promise<
        import("@shared/types").PartnerStatement
      >,
  },
  expenseCategories: crud<ExpenseCategory, NewExpenseCategory>("expenseCategories"),
  expenses: crud<ExpenseView, CreateExpenseInput>("expenses"),
  stock: {
    levels: () => ipcRenderer.invoke("stock:levels") as Promise<StockLevel[]>,
    movements: (limit?: number) =>
      ipcRenderer.invoke("stock:movements", limit) as Promise<StockMovementView[]>,
    lots: (locationId: number) =>
      ipcRenderer.invoke("stock:lots", locationId) as Promise<StockLot[]>,
    lotDetails: () => ipcRenderer.invoke("stock:lotDetails") as Promise<StockLotDetail[]>,
    references: (articleId: number) =>
      ipcRenderer.invoke("stock:references", articleId) as Promise<string[]>,
    receive: (data: StockEntryInput) =>
      ipcRenderer.invoke("stock:receive", data) as Promise<StockMovement>,
    issue: (data: StockIssueInput) =>
      ipcRenderer.invoke("stock:issue", data) as Promise<StockMovement>,
    transfer: (data: StockTransferInput) =>
      ipcRenderer.invoke("stock:transfer", data) as Promise<StockMovement[]>,
    runService: (data: ServiceRunInput) =>
      ipcRenderer.invoke("stock:runService", data) as Promise<StockMovement[]>,
    updateMovement: (id: number, data: StockMovementUpdate) =>
      ipcRenderer.invoke("stock:updateMovement", id, data) as Promise<StockMovement>,
    removeMovement: (id: number) => ipcRenderer.invoke("stock:removeMovement", id) as Promise<void>,
  },
  lotPrices: {
    list: () => ipcRenderer.invoke("lotPrices:list") as Promise<LotSalePriceView[]>,
    set: (data: SetLotSalePriceInput) =>
      ipcRenderer.invoke("lotPrices:set", data) as Promise<LotSalePrice | null>,
  },
  inventory: {
    sessions: () => ipcRenderer.invoke("inventory:sessions") as Promise<InventorySessionView[]>,
    get: (id: number) =>
      ipcRenderer.invoke("inventory:get", id) as Promise<{
        session: InventorySessionView;
        lines: InventoryLineView[];
      }>,
    create: (data: CreateInventorySessionInput) =>
      ipcRenderer.invoke("inventory:create", data) as Promise<InventorySession>,
    start: (id: number) => ipcRenderer.invoke("inventory:start", id) as Promise<InventorySession>,
    updateLines: (sessionId: number, lines: InventoryLineInput[]) =>
      ipcRenderer.invoke("inventory:updateLines", sessionId, lines) as Promise<InventoryLineView[]>,
    validate: (id: number) =>
      ipcRenderer.invoke("inventory:validate", id) as Promise<InventorySession>,
    cancel: (id: number) => ipcRenderer.invoke("inventory:cancel", id) as Promise<InventorySession>,
    remove: (id: number) => ipcRenderer.invoke("inventory:remove", id) as Promise<void>,
  },
  trade: {
    documents: (kind?: TradeKind) =>
      ipcRenderer.invoke("trade:documents", kind) as Promise<TradeDocumentView[]>,
    get: (id: number) =>
      ipcRenderer.invoke("trade:get", id) as Promise<{
        document: TradeDocumentView;
        lines: import("@shared/types").TradeLineView[];
      }>,
    create: (data: CreateTradeDocumentInput) =>
      ipcRenderer.invoke("trade:create", data) as Promise<TradeDocument>,
    quickSale: (data: QuickSaleInput) =>
      ipcRenderer.invoke("trade:quickSale", data) as Promise<QuickSaleResult>,
    update: (id: number, data: UpdateTradeDocumentInput) =>
      ipcRenderer.invoke("trade:update", id, data) as Promise<TradeDocument>,
    validate: (id: number) => ipcRenderer.invoke("trade:validate", id) as Promise<TradeDocument>,
    cancel: (id: number) => ipcRenderer.invoke("trade:cancel", id) as Promise<TradeDocument>,
    remove: (id: number) => ipcRenderer.invoke("trade:remove", id) as Promise<void>,
    createReturn: (sourceId: number) =>
      ipcRenderer.invoke("trade:createReturn", sourceId) as Promise<TradeDocument>,
    convert: (sourceId: number) =>
      ipcRenderer.invoke("trade:convert", sourceId) as Promise<TradeDocument>,
    payments: (documentId: number) =>
      ipcRenderer.invoke("trade:payments", documentId) as Promise<TradePayment[]>,
    addPayment: (data: CreateTradePaymentInput) =>
      ipcRenderer.invoke("trade:addPayment", data) as Promise<TradePayment>,
    removePayment: (documentId: number, paymentId: number) =>
      ipcRenderer.invoke("trade:removePayment", documentId, paymentId) as Promise<void>,
  },
  pdf: {
    saveTrade: (reference: string) =>
      ipcRenderer.invoke("pdf:saveTrade", reference) as Promise<PdfResult>,
  },
  audit: {
    list: (limit?: number) => ipcRenderer.invoke("audit:list", limit) as Promise<AuditLogEntry[]>,
  },
  dashboard: {
    get: () => ipcRenderer.invoke("dashboard:get") as Promise<DashboardData>,
  },
  reports: {
    margin: (query) => ipcRenderer.invoke("reports:margin", query) as Promise<MarginReport>,
  },
  backup: {
    list: () => ipcRenderer.invoke("backup:list") as Promise<BackupEntry[]>,
    create: () => ipcRenderer.invoke("backup:create") as Promise<BackupEntry>,
    restore: (name: string) =>
      ipcRenderer.invoke("backup:restore", name) as Promise<RestoreBackupResult>,
    openFolder: () => ipcRenderer.invoke("backup:openFolder") as Promise<void>,
  },
  cash: {
    current: () => ipcRenderer.invoke("cash:current") as Promise<CashDayView | null>,
    list: (limit?: number) => ipcRenderer.invoke("cash:list", limit) as Promise<CashDayView[]>,
    get: (id: number) => ipcRenderer.invoke("cash:get", id) as Promise<CashDayDetail>,
    open: (data: OpenCashDayInput) => ipcRenderer.invoke("cash:open", data) as Promise<CashDayView>,
    close: (id: number, data: CloseCashDayInput) =>
      ipcRenderer.invoke("cash:close", id, data) as Promise<CashDayView>,
    addMovement: (data: CreateCashMovementInput) =>
      ipcRenderer.invoke("cash:addMovement", data) as Promise<CashMovement>,
  },
  company: {
    get: () => ipcRenderer.invoke("company:get") as Promise<CompanySettings>,
    update: (data: CompanySettingsInput) =>
      ipcRenderer.invoke("company:update", data) as Promise<CompanySettings>,
  },
  auth: {
    status: () => ipcRenderer.invoke("auth:status") as Promise<AuthStatus>,
    setup: (data: SetupAdminInput) => ipcRenderer.invoke("auth:setup", data) as Promise<AuthUser>,
    login: (data: LoginInput) => ipcRenderer.invoke("auth:login", data) as Promise<AuthUser>,
    logout: () => ipcRenderer.invoke("auth:logout") as Promise<void>,
    me: () => ipcRenderer.invoke("auth:me") as Promise<AuthUser | null>,
    changePassword: (data: ChangePasswordInput) =>
      ipcRenderer.invoke("auth:changePassword", data) as Promise<void>,
  },
  users: {
    list: () => ipcRenderer.invoke("users:list") as Promise<User[]>,
    create: (data: CreateUserInput) => ipcRenderer.invoke("users:create", data) as Promise<User>,
    update: (id: number, data: UpdateUserInput) =>
      ipcRenderer.invoke("users:update", id, data) as Promise<User>,
    remove: (id: number) => ipcRenderer.invoke("users:remove", id) as Promise<void>,
  },
  roles: {
    list: () => ipcRenderer.invoke("roles:list") as Promise<Role[]>,
    create: (data: RoleInput) => ipcRenderer.invoke("roles:create", data) as Promise<Role>,
    update: (id: number, data: RoleInput) =>
      ipcRenderer.invoke("roles:update", id, data) as Promise<Role>,
    remove: (id: number) => ipcRenderer.invoke("roles:remove", id) as Promise<void>,
  },
};

contextBridge.exposeInMainWorld("api", api);
