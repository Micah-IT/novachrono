import { app, BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from "electron";
import { mkdirSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { LoginInput, PdfResult } from "../shared/types";
import type { Permission } from "../shared/permissions";
import {
  changeOwnPassword,
  createRole,
  createUser,
  currentUser,
  getAuthStatus,
  hasPermission,
  listRoles,
  listUsers,
  login as loginAuth,
  logout as logoutAuth,
  removeRole,
  removeUser,
  requireAuth,
  requirePermission,
  setupAdmin,
  updateRole,
  updateUser,
} from "./auth";
import { createManualBackup, listBackups, restoreBackup } from "./backup";
import { getDashboard } from "./dashboard";
import { getDatabasePaths, getDb } from "./db";
import { domainError, normalizeError } from "./errors";
import { getMarginReport } from "./reports";
import { repository } from "./repository";
import { forgetPersistedSession, rememberCurrentSession } from "./session";

function pdfFileName(reference: string): string {
  // Les caractères de contrôle sont volontairement filtrés pour un nom de fichier sûr.
  // eslint-disable-next-line no-control-regex
  const safe = reference.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-").trim();
  return `${safe || "document"}.pdf`;
}

interface SyncResource<T, C> {
  list(): T[];
  create(data: C): T;
  update(id: number, data: Partial<C>): void;
  remove(id: number): void;
}

const CRUD_RESOURCES: Array<[string, SyncResource<{ id: number }, unknown>, Permission]> = [
  [
    "categories",
    repository.categories as SyncResource<{ id: number }, unknown>,
    "references.manage",
  ],
  ["units", repository.units as SyncResource<{ id: number }, unknown>, "references.manage"],
  ["packaging", repository.packaging as SyncResource<{ id: number }, unknown>, "references.manage"],
  ["articles", repository.articles as SyncResource<{ id: number }, unknown>, "catalog.manage"],
  [
    "articleConsumptions",
    repository.articleConsumptions as SyncResource<{ id: number }, unknown>,
    "catalog.manage",
  ],
  [
    "articlePackaging",
    repository.articlePackaging as SyncResource<{ id: number }, unknown>,
    "catalog.manage",
  ],
  [
    "stockLocations",
    repository.stockLocations as SyncResource<{ id: number }, unknown>,
    "references.manage",
  ],
  ["partners", repository.partners as SyncResource<{ id: number }, unknown>, "partners.manage"],
  [
    "expenseCategories",
    repository.expenseCategories as SyncResource<{ id: number }, unknown>,
    "expenses.manage",
  ],
  ["expenses", repository.expenses as SyncResource<{ id: number }, unknown>, "expenses.manage"],
];

type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;

interface HandleOptions {
  /** Endpoint accessible sans session (connexion, création du premier compte). */
  public?: boolean;
  /** Permission exigée ; implique une session. */
  permission?: Permission;
}

/**
 * Enregistre un handler IPC en normalisant toute erreur avant qu'elle ne
 * traverse la frontière process : le renderer reçoit un message lisible, pas
 * une erreur SQLite brute. Sauf mention `public`, une session est exigée.
 */
function handle(channel: string, listener: Handler, options: HandleOptions = {}): void {
  ipcMain.handle(channel, async (event, ...args) => {
    try {
      if (!options.public) {
        requireAuth();
        if (options.permission) requirePermission(options.permission);
      }
      return await listener(event, ...args);
    } catch (error) {
      const normalized = normalizeError(error);
      throw new Error(normalized.message, { cause: error });
    }
  });
}

function bind<T extends { id: number }, C>(
  name: string,
  resource: SyncResource<T, C>,
  managePermission: Permission,
): void {
  handle(`${name}:list`, () => resource.list());
  handle(`${name}:create`, (_event, data) => resource.create(data as C), {
    permission: managePermission,
  });
  handle(
    `${name}:update`,
    (_event, id, data) => resource.update(id as number, data as Partial<C>),
    {
      permission: managePermission,
    },
  );
  handle(`${name}:remove`, (_event, id) => resource.remove(id as number), {
    permission: managePermission,
  });
}

type TradeKind = "purchase" | "sale" | "quote" | "purchase_order";

/** Lit le type réel du document pour exiger la bonne permission. */
function tradeKindOf(id: unknown): TradeKind {
  const row = getDb().prepare("SELECT kind FROM trade_documents WHERE id = ?").get(Number(id)) as
    { kind: TradeKind } | undefined;
  if (!row) throw domainError("NOT_FOUND", "Document commercial introuvable.");
  return row.kind;
}

function requireTrade(kind: TradeKind, mode: "view" | "manage"): void {
  const module = kind === "sale" || kind === "quote" ? "sales" : "purchases";
  requirePermission(`${module}.${mode}` as Permission);
}

function tradePermissionOf(data: unknown): TradeKind {
  const kind = (data as { kind?: string } | null)?.kind;
  if (kind !== "purchase" && kind !== "sale" && kind !== "quote" && kind !== "purchase_order") {
    throw domainError("VALIDATION", "Type de document invalide.");
  }
  return kind;
}

export function registerIpc(): void {
  // --- Application ------------------------------------------------------
  handle("app:info", () => ({ name: "NovaChrono", version: app.getVersion() }));
  handle("app:openExternal", (_event, url) => {
    const target = String(url ?? "");
    if (!/^(mailto:|https?:\/\/)/i.test(target)) {
      throw domainError("VALIDATION", "Lien externe invalide.");
    }
    return shell.openExternal(target);
  });

  // --- Authentification -------------------------------------------------
  handle("auth:status", () => getAuthStatus(getDb()), { public: true });
  handle("auth:setup", (_event, data) => setupAdmin(getDb(), data as never), { public: true });
  handle(
    "auth:login",
    (_event, data) => {
      const input = data as LoginInput;
      const user = loginAuth(getDb(), input);
      if (input.remember === true) rememberCurrentSession();
      else forgetPersistedSession();
      return user;
    },
    { public: true },
  );
  handle(
    "auth:logout",
    () => {
      forgetPersistedSession();
      logoutAuth();
    },
    { public: true },
  );
  handle("auth:me", () => currentUser(), { public: true });
  handle("auth:changePassword", (_event, data) => {
    changeOwnPassword(getDb(), data as never);
    forgetPersistedSession();
  });

  // --- Utilisateurs et rôles -------------------------------------------
  handle("users:list", () => listUsers(getDb()), { permission: "users.view" });
  handle("users:create", (_event, data) => createUser(getDb(), data as never), {
    permission: "users.manage",
  });
  handle("users:update", (_event, id, data) => updateUser(getDb(), id as number, data as never), {
    permission: "users.manage",
  });
  handle("users:remove", (_event, id) => removeUser(getDb(), id as number), {
    permission: "users.manage",
  });
  handle("roles:list", () => {
    // La gestion des comptes a besoin de la liste des rôles pour l'attribution.
    if (!hasPermission("roles.view") && !hasPermission("users.view")) {
      requirePermission("roles.view");
    }
    return listRoles(getDb());
  });
  handle("roles:create", (_event, data) => createRole(getDb(), data as never), {
    permission: "roles.manage",
  });
  handle("roles:update", (_event, id, data) => updateRole(getDb(), id as number, data as never), {
    permission: "roles.manage",
  });
  handle("roles:remove", (_event, id) => removeRole(getDb(), id as number), {
    permission: "roles.manage",
  });

  // --- Référentiels et catalogue ---------------------------------------
  for (const [name, resource, managePermission] of CRUD_RESOURCES) {
    bind(name, resource, managePermission);
  }

  handle("partners:statement", (_event, id) => repository.partners.statement(id as number), {
    permission: "partners.view",
  });

  // --- Stock ------------------------------------------------------------
  handle("stock:levels", () => repository.stock.levels());
  handle("stock:movements", (_event, limit) =>
    repository.stock.movements(limit as number | undefined),
  );
  handle("stock:lots", (_event, locationId) => repository.stock.lots(locationId as number));
  handle("stock:lotDetails", () => repository.stock.lotDetails());
  handle("stock:references", (_event, articleId) =>
    repository.stock.references(articleId as number),
  );
  handle("stock:receive", (_event, data) => repository.stock.receive(data as never), {
    permission: "stock.manage",
  });
  handle("stock:issue", (_event, data) => repository.stock.issue(data as never), {
    permission: "stock.manage",
  });
  handle("stock:transfer", (_event, data) => repository.stock.transfer(data as never), {
    permission: "stock.manage",
  });
  handle("stock:runService", (_event, data) => repository.stock.runService(data as never), {
    permission: "stock.manage",
  });
  handle(
    "stock:updateMovement",
    (_event, id, data) => repository.stock.updateMovement(id as number, data as never),
    {
      permission: "stock.manage",
    },
  );
  handle("stock:removeMovement", (_event, id) => repository.stock.removeMovement(id as number), {
    permission: "stock.manage",
  });

  // --- Prix des lots ----------------------------------------------------
  handle("lotPrices:list", () => repository.lotPrices.list());
  handle("lotPrices:set", (_event, data) => repository.lotPrices.set(data as never), {
    permission: "lotPrices.manage",
  });

  // --- Inventaire -------------------------------------------------------
  handle("inventory:sessions", () => repository.inventory.sessions(), {
    permission: "inventory.view",
  });
  handle("inventory:get", (_event, id) => repository.inventory.get(id as number), {
    permission: "inventory.view",
  });
  handle("inventory:create", (_event, data) => repository.inventory.create(data as never), {
    permission: "inventory.manage",
  });
  handle("inventory:start", (_event, id) => repository.inventory.start(id as number), {
    permission: "inventory.manage",
  });
  handle(
    "inventory:updateLines",
    (_event, sessionId, lines) =>
      repository.inventory.updateLines(sessionId as number, lines as never),
    {
      permission: "inventory.manage",
    },
  );
  handle("inventory:validate", (_event, id) => repository.inventory.validate(id as number), {
    permission: "inventory.manage",
  });
  handle("inventory:cancel", (_event, id) => repository.inventory.cancel(id as number), {
    permission: "inventory.manage",
  });
  handle("inventory:remove", (_event, id) => repository.inventory.remove(id as number), {
    permission: "inventory.manage",
  });

  // --- Ventes / achats / devis / bons de commande --------------------------
  handle("trade:documents", (_event, kind) => {
    if (kind === "purchase" || kind === "purchase_order" || kind === "sale" || kind === "quote") {
      requireTrade(kind as TradeKind, "view");
      return repository.trade.documents(kind as TradeKind);
    }
    // Sans filtre de type, la liste couvre ventes, achats, devis et bons de commande.
    requirePermission("sales.view");
    requirePermission("purchases.view");
    return repository.trade.documents(undefined);
  });
  handle("trade:get", (_event, id) => {
    requireTrade(tradeKindOf(id), "view");
    return repository.trade.get(id as number);
  });
  handle("trade:create", (_event, data) => {
    requireTrade(tradePermissionOf(data), "manage");
    return repository.trade.create(data as never);
  });
  handle("trade:quickSale", (_event, data) => {
    requirePermission("sales.manage");
    return repository.trade.quickSale(data as never);
  });
  handle("trade:update", (_event, id, data) => {
    requireTrade(tradeKindOf(id), "manage");
    return repository.trade.update(id as number, data as never);
  });
  handle("trade:validate", (_event, id) => {
    requireTrade(tradeKindOf(id), "manage");
    return repository.trade.validate(id as number);
  });
  handle("trade:cancel", (_event, id) => {
    requireTrade(tradeKindOf(id), "manage");
    return repository.trade.cancel(id as number);
  });
  handle("trade:remove", (_event, id) => {
    requireTrade(tradeKindOf(id), "manage");
    return repository.trade.remove(id as number);
  });
  handle("trade:createReturn", (_event, sourceId) => {
    requireTrade(tradeKindOf(sourceId), "manage");
    return repository.trade.createReturn(sourceId as number);
  });
  handle("trade:convert", (_event, sourceId) => {
    requireTrade(tradeKindOf(sourceId), "manage");
    return repository.trade.convert(sourceId as number);
  });
  handle("trade:payments", (_event, documentId) => {
    requireTrade(tradeKindOf(documentId), "view");
    return repository.trade.payments(documentId as number);
  });
  handle("trade:addPayment", (_event, data) => {
    requireTrade(tradeKindOf((data as { document_id: number }).document_id), "manage");
    return repository.trade.addPayment(data as never);
  });
  handle("trade:removePayment", (_event, documentId, paymentId) => {
    requireTrade(tradeKindOf(documentId), "manage");
    return repository.trade.removePayment(documentId as number, paymentId as number);
  });

  // --- Journal d'audit --------------------------------------------------
  handle("audit:list", (_event, limit) => repository.audit.list(limit as number | undefined), {
    permission: "audit.view",
  });

  // --- Tableau de bord --------------------------------------------------
  handle("dashboard:get", () => getDashboard(getDb()), { permission: "dashboard.view" });

  // --- Rapports ---------------------------------------------------------
  handle("reports:margin", (_event, query) => getMarginReport(getDb(), query as never), {
    permission: "reports.view",
  });

  // --- Sauvegardes ------------------------------------------------------
  handle("backup:list", () => listBackups(), { permission: "backups.view" });
  handle("backup:create", () => createManualBackup(), { permission: "backups.manage" });
  handle("backup:restore", (_event, name) => restoreBackup(name as string), {
    permission: "backups.manage",
  });
  handle(
    "backup:openFolder",
    async () => {
      const dir = getDatabasePaths().backupDir;
      mkdirSync(dir, { recursive: true });
      const error = await shell.openPath(dir);
      if (error) throw new Error(error);
    },
    { permission: "backups.manage" },
  );

  // --- Caisse -----------------------------------------------------------
  handle("cash:current", () => repository.cash.current(), { permission: "cash.view" });
  handle("cash:list", (_event, limit) => repository.cash.list(limit as number | undefined), {
    permission: "cash.view",
  });
  handle("cash:get", (_event, id) => repository.cash.get(id as number), {
    permission: "cash.view",
  });
  handle("cash:open", (_event, data) => repository.cash.open(data as never), {
    permission: "cash.manage",
  });
  handle("cash:close", (_event, id, data) => repository.cash.close(id as number, data as never), {
    permission: "cash.manage",
  });
  handle("cash:addMovement", (_event, data) => repository.cash.addMovement(data as never), {
    permission: "cash.manage",
  });

  // --- Configuration entreprise ----------------------------------------
  handle("company:get", () => repository.company.get(), { permission: "company.view" });
  handle("company:update", (_event, data) => repository.company.update(data as never), {
    permission: "company.manage",
  });

  // --- PDF --------------------------------------------------------------
  handle("pdf:saveTrade", async (event, reference): Promise<PdfResult> => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options = {
      title: "Enregistrer en PDF",
      defaultPath: join(app.getPath("documents"), pdfFileName(reference as string)),
      filters: [{ name: "Document PDF", extensions: ["pdf"] }],
    };
    const result = win
      ? await dialog.showSaveDialog(win, options)
      : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) return { saved: false, canceled: true };

    const pdf = await event.sender.printToPDF({
      printBackground: true,
      preferCSSPageSize: true,
    });
    await writeFile(result.filePath, pdf);
    return { saved: true, filePath: result.filePath };
  });
}
