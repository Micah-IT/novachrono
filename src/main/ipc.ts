import { app, BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from "electron";
import { mkdirSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { PdfResult } from "../shared/types";
import { createManualBackup, listBackups, restoreBackup } from "./backup";
import { getDashboard } from "./dashboard";
import { getDatabasePaths, getDb } from "./db";
import { normalizeError } from "./errors";
import { repository } from "./repository";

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

const CRUD_RESOURCES: Array<[string, SyncResource<{ id: number }, unknown>]> = [
  ["categories", repository.categories as SyncResource<{ id: number }, unknown>],
  ["units", repository.units as SyncResource<{ id: number }, unknown>],
  ["packaging", repository.packaging as SyncResource<{ id: number }, unknown>],
  ["articles", repository.articles as SyncResource<{ id: number }, unknown>],
  ["articleConsumptions", repository.articleConsumptions as SyncResource<{ id: number }, unknown>],
  ["articlePackaging", repository.articlePackaging as SyncResource<{ id: number }, unknown>],
  ["stockLocations", repository.stockLocations as SyncResource<{ id: number }, unknown>],
  ["partners", repository.partners as SyncResource<{ id: number }, unknown>],
];

type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;

/**
 * Enregistre un handler IPC en normalisant toute erreur avant qu'elle ne
 * traverse la frontière process : le renderer reçoit un message lisible, pas
 * une erreur SQLite brute.
 */
function handle(channel: string, listener: Handler): void {
  ipcMain.handle(channel, async (event, ...args) => {
    try {
      return await listener(event, ...args);
    } catch (error) {
      const normalized = normalizeError(error);
      throw new Error(normalized.message, { cause: error });
    }
  });
}

function bind<T extends { id: number }, C>(name: string, resource: SyncResource<T, C>): void {
  handle(`${name}:list`, () => resource.list());
  handle(`${name}:create`, (_event, data) => resource.create(data as C));
  handle(`${name}:update`, (_event, id, data) => resource.update(id as number, data as Partial<C>));
  handle(`${name}:remove`, (_event, id) => resource.remove(id as number));
}

export function registerIpc(): void {
  for (const [name, resource] of CRUD_RESOURCES) bind(name, resource);

  handle("stock:levels", () => repository.stock.levels());
  handle("stock:movements", (_event, limit) =>
    repository.stock.movements(limit as number | undefined),
  );
  handle("stock:lots", (_event, locationId) => repository.stock.lots(locationId as number));
  handle("stock:lotDetails", () => repository.stock.lotDetails());
  handle("stock:references", (_event, articleId) =>
    repository.stock.references(articleId as number),
  );
  handle("stock:receive", (_event, data) => repository.stock.receive(data as never));
  handle("stock:issue", (_event, data) => repository.stock.issue(data as never));
  handle("stock:transfer", (_event, data) => repository.stock.transfer(data as never));
  handle("stock:runService", (_event, data) => repository.stock.runService(data as never));
  handle("stock:updateMovement", (_event, id, data) =>
    repository.stock.updateMovement(id as number, data as never),
  );
  handle("stock:removeMovement", (_event, id) => repository.stock.removeMovement(id as number));

  handle("lotPrices:list", () => repository.lotPrices.list());
  handle("lotPrices:set", (_event, data) => repository.lotPrices.set(data as never));

  handle("inventory:sessions", () => repository.inventory.sessions());
  handle("inventory:get", (_event, id) => repository.inventory.get(id as number));
  handle("inventory:create", (_event, data) => repository.inventory.create(data as never));
  handle("inventory:start", (_event, id) => repository.inventory.start(id as number));
  handle("inventory:updateLines", (_event, sessionId, lines) =>
    repository.inventory.updateLines(sessionId as number, lines as never),
  );
  handle("inventory:validate", (_event, id) => repository.inventory.validate(id as number));
  handle("inventory:cancel", (_event, id) => repository.inventory.cancel(id as number));
  handle("inventory:remove", (_event, id) => repository.inventory.remove(id as number));

  handle("trade:documents", (_event, kind) =>
    repository.trade.documents(kind as "purchase" | "sale" | undefined),
  );
  handle("trade:get", (_event, id) => repository.trade.get(id as number));
  handle("trade:create", (_event, data) => repository.trade.create(data as never));
  handle("trade:update", (_event, id, data) =>
    repository.trade.update(id as number, data as never),
  );
  handle("trade:validate", (_event, id) => repository.trade.validate(id as number));
  handle("trade:cancel", (_event, id) => repository.trade.cancel(id as number));
  handle("trade:remove", (_event, id) => repository.trade.remove(id as number));
  handle("trade:payments", (_event, documentId) => repository.trade.payments(documentId as number));
  handle("trade:addPayment", (_event, data) => repository.trade.addPayment(data as never));
  handle("trade:removePayment", (_event, documentId, paymentId) =>
    repository.trade.removePayment(documentId as number, paymentId as number),
  );

  handle("audit:list", (_event, limit) => repository.audit.list(limit as number | undefined));

  handle("dashboard:get", () => getDashboard(getDb()));

  handle("backup:list", () => listBackups());
  handle("backup:create", () => createManualBackup());
  handle("backup:restore", (_event, name) => restoreBackup(name as string));
  handle("backup:openFolder", async () => {
    const dir = getDatabasePaths().backupDir;
    mkdirSync(dir, { recursive: true });
    const error = await shell.openPath(dir);
    if (error) throw new Error(error);
  });

  handle("cash:current", () => repository.cash.current());
  handle("cash:list", (_event, limit) => repository.cash.list(limit as number | undefined));
  handle("cash:get", (_event, id) => repository.cash.get(id as number));
  handle("cash:open", (_event, data) => repository.cash.open(data as never));
  handle("cash:close", (_event, id, data) => repository.cash.close(id as number, data as never));
  handle("cash:addMovement", (_event, data) => repository.cash.addMovement(data as never));

  handle("company:get", () => repository.company.get());
  handle("company:update", (_event, data) => repository.company.update(data as never));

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
