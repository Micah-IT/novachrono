import { contextBridge, ipcRenderer } from "electron";
import type {
  Api,
  Article,
  ArticleConsumption,
  ArticlePackaging,
  Category,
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

const api: Api = {
  categories: {
    list: () => ipcRenderer.invoke("categories:list") as Promise<Category[]>,
    create: (data: NewCategory) =>
      ipcRenderer.invoke("categories:create", data) as Promise<Category>,
    update: (id, data) => ipcRenderer.invoke("categories:update", id, data),
    remove: (id) => ipcRenderer.invoke("categories:remove", id),
  },
  units: {
    list: () => ipcRenderer.invoke("units:list") as Promise<Unit[]>,
    create: (data: NewUnit) => ipcRenderer.invoke("units:create", data) as Promise<Unit>,
    update: (id, data) => ipcRenderer.invoke("units:update", id, data),
    remove: (id) => ipcRenderer.invoke("units:remove", id),
  },
  packaging: {
    list: () => ipcRenderer.invoke("packaging:list") as Promise<Packaging[]>,
    create: (data: NewPackaging) =>
      ipcRenderer.invoke("packaging:create", data) as Promise<Packaging>,
    update: (id, data) => ipcRenderer.invoke("packaging:update", id, data),
    remove: (id) => ipcRenderer.invoke("packaging:remove", id),
  },
  articles: {
    list: () => ipcRenderer.invoke("articles:list") as Promise<Article[]>,
    create: (data: NewArticle) =>
      ipcRenderer.invoke("articles:create", data) as Promise<Article>,
    update: (id, data) => ipcRenderer.invoke("articles:update", id, data),
    remove: (id) => ipcRenderer.invoke("articles:remove", id),
  },
  articlePackaging: {
    list: () =>
      ipcRenderer.invoke("articlePackaging:list") as Promise<ArticlePackaging[]>,
    create: (data: NewArticlePackaging) =>
      ipcRenderer.invoke("articlePackaging:create", data) as Promise<ArticlePackaging>,
    update: (id, data) => ipcRenderer.invoke("articlePackaging:update", id, data),
    remove: (id) => ipcRenderer.invoke("articlePackaging:remove", id),
  },
  articleConsumptions: {
    list: () =>
      ipcRenderer.invoke("articleConsumptions:list") as Promise<ArticleConsumption[]>,
    create: (data: NewArticleConsumption) =>
      ipcRenderer.invoke("articleConsumptions:create", data) as Promise<ArticleConsumption>,
    update: (id, data) => ipcRenderer.invoke("articleConsumptions:update", id, data),
    remove: (id) => ipcRenderer.invoke("articleConsumptions:remove", id),
  },
  stockLocations: {
    list: () =>
      ipcRenderer.invoke("stockLocations:list") as Promise<StockLocation[]>,
    create: (data: NewStockLocation) =>
      ipcRenderer.invoke("stockLocations:create", data) as Promise<StockLocation>,
    update: (id, data) => ipcRenderer.invoke("stockLocations:update", id, data),
    remove: (id) => ipcRenderer.invoke("stockLocations:remove", id),
  },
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
};

contextBridge.exposeInMainWorld("api", api);
