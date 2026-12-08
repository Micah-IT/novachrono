import { _electron } from "@playwright/test";
import { expect, test } from "@playwright/test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ELECTRON_EXECUTABLE = join(
  process.cwd(),
  "node_modules",
  "electron",
  "dist",
  process.platform === "win32" ? "electron.exe" : "electron",
);
const APP_ENTRY = join(process.cwd(), "out", "main", "index.js");

async function launchApp() {
  const userDataDir = mkdtempSync(join(tmpdir(), "novachrono-e2e-"));
  const electronApp = await _electron.launch({
    executablePath: ELECTRON_EXECUTABLE,
    args: [APP_ENTRY, `--user-data-dir=${userDataDir}`],
  });
  const page = await electronApp.firstWindow();
  page.on("crash", () => void electronApp.quit());
  return { electronApp, page };
}

test("premier demarrage : creation du compte administrateur", async () => {
  const { electronApp, page } = await launchApp();
  try {
    await page.waitForLoadState("domcontentloaded");
    await expect(
      page.getByRole("heading", { name: "Créer le compte administrateur" }),
    ).toBeVisible();

    await page.getByPlaceholder("Ex. Adiel Micah").fill("Test E2E");
    await page.getByPlaceholder("Ex. admin").fill("e2eadmin");
    await page.getByPlaceholder("6 caractères minimum").fill("secret123");
    await page.getByPlaceholder("Répétez le mot de passe").fill("secret123");
    await page.getByRole("button", { name: "Créer le compte" }).click();

    await expect(page.getByRole("heading", { name: "Tableau de bord" })).toBeVisible();
  } finally {
    await electronApp.close();
  }
});

test("connexion : deconnexion puis reconnexion", async () => {
  const { electronApp, page } = await launchApp();
  try {
    await page.waitForLoadState("domcontentloaded");
    await page.getByPlaceholder("Ex. Adiel Micah").fill("Test E2E");
    await page.getByPlaceholder("Ex. admin").fill("e2eadmin");
    await page.getByPlaceholder("6 caractères minimum").fill("secret123");
    await page.getByPlaceholder("Répétez le mot de passe").fill("secret123");
    await page.getByRole("button", { name: "Créer le compte" }).click();
    await expect(page.getByRole("heading", { name: "Tableau de bord" })).toBeVisible();

    await page.getByRole("button", { name: "Déconnexion" }).click();
    await expect(page.getByRole("heading", { name: "Connexion" })).toBeVisible();

    await page.getByPlaceholder("Ex. admin").fill("e2eadmin");
    await page.getByPlaceholder("Votre mot de passe").fill("secret123");
    await page.getByRole("button", { name: "Se connecter" }).click();
    await expect(page.getByRole("heading", { name: "Tableau de bord" })).toBeVisible();
  } finally {
    await electronApp.close();
  }
});
