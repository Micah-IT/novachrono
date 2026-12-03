import { contextBridge, ipcRenderer } from "electron";
import type {
  Api,
  Article,
  ArticleConsumption,
  ArticlePackaging,
  Category,
  CreateInventorySessionInput,
  InventoryLineInput,
  InventoryLineView,
  InventorySession,
  InventorySessionView,
  NewArticle,
  NewArticleConsumption,
  NewArticlePackaging,
  NewCategory,
  NewPackaging,
  NewStockLocation,
  NewUnit,
  Packaging,
  ServiceRunInput,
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
  Unit,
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
  categories: crud<Category, NewCategory>("categories"),
  units: crud<Unit, NewUnit>("units"),
  packaging: crud<Packaging, NewPackaging>("packaging"),
  articles: crud<Article, NewArticle>("articles"),
  articlePackaging: crud<ArticlePackaging, NewArticlePackaging>("articlePackaging"),
  articleConsumptions: crud<ArticleConsumption, NewArticleConsumption>("articleConsumptions"),
  stockLocations: crud<StockLocation, NewStockLocation>("stockLocations"),
  stock: {
    levels: () => ipcRenderer.invoke("stock:levels") as Promise<StockLevel[]>,
    movements: (limit?: number) =>
      ipcRenderer.invoke("stock:movements", limit) as Promise<StockMovementView[]>,
    lots: (locationId: number) =>
      ipcRenderer.invoke("stock:lots", locationId) as Promise<StockLot[]>,
    lotDetails: () =>
      ipcRenderer.invoke("stock:lotDetails") as Promise<StockLotDetail[]>,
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
    removeMovement: (id: number) =>
      ipcRenderer.invoke("stock:removeMovement", id) as Promise<void>,
  },
  inventory: {
    sessions: () => ipcRenderer.invoke("inventory:sessions") as Promise<InventorySessionView[]>,
    get: (id: number) =>
      ipcRenderer.invoke("inventory:get", id) as Promise<{ session: InventorySessionView; lines: InventoryLineView[] }>,
    create: (data: CreateInventorySessionInput) =>
      ipcRenderer.invoke("inventory:create", data) as Promise<InventorySession>,
    start: (id: number) => ipcRenderer.invoke("inventory:start", id) as Promise<InventorySession>,
    updateLines: (sessionId: number, lines: InventoryLineInput[]) =>
      ipcRenderer.invoke("inventory:updateLines", sessionId, lines) as Promise<InventoryLineView[]>,
    validate: (id: number) => ipcRenderer.invoke("inventory:validate", id) as Promise<InventorySession>,
    cancel: (id: number) => ipcRenderer.invoke("inventory:cancel", id) as Promise<InventorySession>,
    remove: (id: number) => ipcRenderer.invoke("inventory:remove", id) as Promise<void>,
  },
};

contextBridge.exposeInMainWorld("api", api);
