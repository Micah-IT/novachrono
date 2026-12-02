import { ipcMain } from "electron";
import { repository } from "./repository";

interface SyncResource<T, C> {
  list(): T[];
  create(data: C): T;
  update(id: number, data: Partial<C>): void;
  remove(id: number): void;
}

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
  bind("categories", repository.categories);
  bind("units", repository.units);
  bind("packaging", repository.packaging);
  bind("articles", repository.articles);
  bind("articleConsumptions", repository.articleConsumptions);
  bind("articlePackaging", repository.articlePackaging);
}
