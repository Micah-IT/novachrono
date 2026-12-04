/**
 * Message d'erreur affichable par l'interface.
 *
 * Electron enveloppe les erreurs lancées côté main dans un préfixe
 * « Error invoking remote method '…' ». On le retire pour ne montrer que le
 * message métier normalisé par `src/main/errors.ts`.
 */
export function errorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  const match = raw.match(/^Error invoking remote method '[^']*':\s*(?:Error:\s*)?([\s\S]*)$/);
  const message = (match ? match[1] : raw).trim();
  return message || "Une erreur inattendue est survenue.";
}
