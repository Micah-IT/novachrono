import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Chemin de la base utilisé par les scripts Node.
 *
 * Electron place `userData` dans `%APPDATA%\<name>` sur Windows, où `<name>`
 * est le champ `name` de package.json. On le lit ici plutôt que de coder le
 * nom en dur : le script et l'application restent ainsi alignés.
 */
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

const appData = process.env.APPDATA ?? process.env.HOME ?? process.cwd();
const appDir = join(appData, pkg.name);

export const dataDir = join(appDir, "data");
export const dbFile = join(dataDir, "novachrono.db");
export const backupDir = join(dataDir, "backups");
