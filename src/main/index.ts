import { join } from "node:path";
import { app, BrowserWindow } from "electron";
import { registerIpc } from "./ipc";
import { runAutoBackup } from "./backup";
import { restorePersistedSession } from "./session";

const isDev = !app.isPackaged;

/** L'icône est livrée à la racine du projet en dev, dans resources/ une fois empaquetée. */
const windowIcon = app.isPackaged
  ? join(process.resourcesPath, "icon.png")
  : join(__dirname, "../../build/icon.png");

function createWindow(): void {
  const window = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 600,
    minHeight: 600,
    show: false,
    icon: windowIcon,
    webPreferences: {
      preload: join(__dirname, "../preload/index.mjs"),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  window.once("ready-to-show", () => window.show());

  if (isDev && process.env["ELECTRON_RENDERER_URL"]) {
    window.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    window.loadFile(join(__dirname, "../renderer/index.html"));
  }
}

const gotLock = app.requestSingleInstanceLock();

if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const [window] = BrowserWindow.getAllWindows();
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });

  app.whenReady().then(() => {
    registerIpc();
    try {
      runAutoBackup();
    } catch (error) {
      console.error("Sauvegarde automatique impossible :", error);
    }
    // Restaure la session mémorisée avant le chargement de l'interface.
    try {
      restorePersistedSession();
    } catch (error) {
      console.error("Restauration de la session impossible :", error);
    }
    createWindow();

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
