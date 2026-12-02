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
  NewUnit,
  Packaging,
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
};

contextBridge.exposeInMainWorld("api", api);
