import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { app } from "electron";
import {
  clearPersistentSessions,
  createPersistentSession,
  currentUser,
  REMEMBER_SESSION_TTL_MS,
  resumePersistentSession,
} from "./auth";
import { getDb } from "./db";

/**
 * Session mémorisée (« se souvenir de moi »).
 *
 * La base ne contient que l'empreinte SHA-256 du jeton. Le jeton brut vit
 * dans un fichier du dossier `userData`, hors des sauvegardes de la base.
 * La session reste restaurable pendant 4 heures après la connexion.
 */

function tokenFile(): string {
  return join(app.getPath("userData"), "session-token.json");
}

function readToken(): string | null {
  try {
    const parsed = JSON.parse(readFileSync(tokenFile(), "utf8")) as { token?: unknown };
    return typeof parsed.token === "string" && parsed.token ? parsed.token : null;
  } catch {
    return null;
  }
}

function clearTokenFile(): void {
  try {
    rmSync(tokenFile(), { force: true });
  } catch {
    // Un fichier déjà absent ou verrouillé ne doit pas empêcher la déconnexion.
  }
}

/** Mémorise la session du compte connecté pendant 4 heures. */
export function rememberCurrentSession(): void {
  const user = currentUser();
  if (!user) return;
  try {
    const session = createPersistentSession(getDb(), user.id, REMEMBER_SESSION_TTL_MS);
    mkdirSync(dirname(tokenFile()), { recursive: true });
    writeFileSync(
      tokenFile(),
      JSON.stringify({ token: session.token, expires_at: session.expires_at }),
      { mode: 0o600 },
    );
  } catch (error) {
    console.error("Impossible d'enregistrer la session :", error);
  }
}

/** Restaure la session mémorisée au démarrage, si elle est encore valide. */
export function restorePersistedSession(): void {
  const token = readToken();
  if (!token) return;
  try {
    if (!resumePersistentSession(getDb(), token)) clearTokenFile();
  } catch (error) {
    console.error("Impossible de restaurer la session :", error);
    clearTokenFile();
  }
}

/** Supprime la session mémorisée (déconnexion, changement de mot de passe...). */
export function forgetPersistedSession(): void {
  const user = currentUser();
  if (user) {
    try {
      clearPersistentSessions(getDb(), user.id);
    } catch (error) {
      console.error("Impossible de supprimer la session mémorisée :", error);
    }
  }
  clearTokenFile();
}
