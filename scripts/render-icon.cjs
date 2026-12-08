/*
 * Rasterise le logo NovaChrono (SVG) en PNG pour Electron et electron-builder.
 *
 * Usage : `npx electron scripts/render-icon.cjs`
 *
 * Electron est déjà une dépendance du projet : inutile d'installer une chaîne
 * d'outils graphiques (sharp, ImageMagick...). La fenêtre reste hors écran.
 */
const { app, BrowserWindow, nativeImage } = require("electron");
const { mkdirSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

const root = join(__dirname, "..");
const svgPath = join(root, "src", "renderer", "public", "brand", "novachrono-icon.svg");
const outDir = join(root, "build");
const SIZE = 512;

app.disableHardwareAcceleration();

async function render() {
  const window = new BrowserWindow({
    width: SIZE,
    height: SIZE,
    useContentSize: true,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    webPreferences: { offscreen: true, sandbox: true },
  });

  await window.loadFile(svgPath);
  await new Promise((resolve) => setTimeout(resolve, 500));

  const image = await window.webContents.capturePage();
  const target = join(outDir, "icon.png");
  writeFileSync(target, image.toPNG());
  window.destroy();

  const check = nativeImage.createFromPath(target);
  const bitmap = check.toBitmap();
  const width = check.getSize().width;
  const alphaAt = (x, y) => bitmap[(y * width + x) * 4 + 3];
  return {
    target,
    size: check.getSize(),
    corners: [alphaAt(0, 0), alphaAt(width - 1, 0), alphaAt(0, width - 1), alphaAt(width - 1, width - 1)],
    center: alphaAt(Math.floor(width / 2), Math.floor(width / 2)),
  };
}

app.whenReady().then(async () => {
  try {
    mkdirSync(outDir, { recursive: true });
    console.log(JSON.stringify(await render(), null, 2));
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});

app.on("window-all-closed", () => {});
