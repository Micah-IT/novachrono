import { app, BrowserWindow, dialog, ipcMain } from "electron";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { PdfResult } from "../shared/types";
import { repository } from "./repository";

function pdfFileName(reference: string): string {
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

function bind<T extends { id: number }, C>(
  name: string,
  resource: SyncResource<T, C>,
): void {
  ipcMain.handle(`${name}:list`, () => resource.list());
  ipcMain.handle(`${name}:create`, (_event, data: C) => resource.create(data));
  ipcMain.handle(`${name}:update`, (_event, id: number, data: Partial<C>) =>
    resource.update(id, data),
  );
  ipcMain.handle(`${name}:remove`, (_event, id: number) => resource.remove(id));
}

export function registerIpc(): void {
  for (const [name, resource] of CRUD_RESOURCES) bind(name, resource);

  ipcMain.handle("stock:levels", () => repository.stock.levels());
  ipcMain.handle("stock:movements", (_event, limit?: number) =>
    repository.stock.movements(limit),
  );
  ipcMain.handle("stock:lots", (_event, locationId: number) =>
    repository.stock.lots(locationId),
  );
  ipcMain.handle("stock:lotDetails", () => repository.stock.lotDetails());
  ipcMain.handle("stock:references", (_event, articleId: number) =>
    repository.stock.references(articleId),
  );
  ipcMain.handle("stock:receive", (_event, data) => repository.stock.receive(data));
  ipcMain.handle("stock:issue", (_event, data) => repository.stock.issue(data));
  ipcMain.handle("stock:transfer", (_event, data) => repository.stock.transfer(data));
  ipcMain.handle("stock:runService", (_event, data) =>
    repository.stock.runService(data),
  );
  ipcMain.handle("stock:updateMovement", (_event, id: number, data) =>
    repository.stock.updateMovement(id, data),
  );
  ipcMain.handle("stock:removeMovement", (_event, id: number) =>
    repository.stock.removeMovement(id),
  );

  ipcMain.handle("lotPrices:list", () => repository.lotPrices.list());
  ipcMain.handle("lotPrices:set", (_event, data) => repository.lotPrices.set(data));

  ipcMain.handle("inventory:sessions", () => repository.inventory.sessions());
  ipcMain.handle("inventory:get", (_event, id: number) => repository.inventory.get(id));
  ipcMain.handle("inventory:create", (_event, data) => repository.inventory.create(data));
  ipcMain.handle("inventory:start", (_event, id: number) => repository.inventory.start(id));
  ipcMain.handle("inventory:updateLines", (_event, sessionId: number, lines) =>
    repository.inventory.updateLines(sessionId, lines),
  );
  ipcMain.handle("inventory:validate", (_event, id: number) =>
    repository.inventory.validate(id),
  );
  ipcMain.handle("inventory:cancel", (_event, id: number) => repository.inventory.cancel(id));
  ipcMain.handle("inventory:remove", (_event, id: number) => repository.inventory.remove(id));

  ipcMain.handle("trade:documents", (_event, kind?: "purchase" | "sale") =>
    repository.trade.documents(kind),
  );
  ipcMain.handle("trade:get", (_event, id: number) => repository.trade.get(id));
  ipcMain.handle("trade:create", (_event, data) => repository.trade.create(data));
  ipcMain.handle("trade:update", (_event, id: number, data) =>
    repository.trade.update(id, data),
  );
  ipcMain.handle("trade:validate", (_event, id: number) => repository.trade.validate(id));
  ipcMain.handle("trade:cancel", (_event, id: number) => repository.trade.cancel(id));
  ipcMain.handle("trade:remove", (_event, id: number) => repository.trade.remove(id));
  ipcMain.handle("trade:payments", (_event, documentId: number) =>
    repository.trade.payments(documentId),
  );
  ipcMain.handle("trade:addPayment", (_event, data) => repository.trade.addPayment(data));
  ipcMain.handle("trade:removePayment", (_event, documentId: number, paymentId: number) =>
    repository.trade.removePayment(documentId, paymentId),
  );

  ipcMain.handle("pdf:saveTrade", async (event, reference: string): Promise<PdfResult> => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options = {
      title: "Enregistrer en PDF",
      defaultPath: join(app.getPath("documents"), pdfFileName(reference)),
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
