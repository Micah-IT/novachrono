import { ipcMain } from "electron";
import { repository } from "./repository";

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
}
