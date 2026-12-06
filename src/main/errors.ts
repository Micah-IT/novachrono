/**
 * Erreurs domaine et normalisation des erreurs remontées au renderer.
 *
 * Les modules métier peuvent lever une `DomainError` pour porter un code
 * stable. Les erreurs SQLite brutes sont traduites en messages utilisateur
 * compréhensibles au passage de l'IPC, afin que l'interface n'affiche jamais
 * « UNIQUE constraint failed: ... ».
 */

export type DomainErrorCode =
  | "VALIDATION"
  | "NOT_FOUND"
  | "CONFLICT"
  | "CONSTRAINT"
  | "AUTH"
  | "FORBIDDEN"
  | "INTERNAL";

export class DomainError extends Error {
  readonly code: DomainErrorCode;
  readonly details?: unknown;

  constructor(code: DomainErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = "DomainError";
    this.code = code;
    this.details = details;
  }
}

export function isDomainError(error: unknown): error is DomainError {
  return error instanceof DomainError;
}

export function domainError(
  code: DomainErrorCode,
  message: string,
  details?: unknown,
): DomainError {
  return new DomainError(code, message, details);
}

export interface NormalizedError {
  code: DomainErrorCode;
  message: string;
}

const DEFAULT_MESSAGE = "Une erreur inattendue est survenue.";

function mapSqliteMessage(message: string): string | null {
  const unique = message.match(/UNIQUE constraint failed:\s*(.+)/i);
  if (unique) {
    return `Cette valeur est déjà utilisée (${unique[1].trim()}).`;
  }

  const foreignKey = message.match(/FOREIGN KEY constraint failed/i);
  if (foreignKey) {
    return "Impossible : cet enregistrement est encore utilisé ou une référence est invalide.";
  }

  const check = message.match(/CHECK constraint failed:\s*(.+)/i);
  if (check) {
    return `Valeur refusée par une règle métier (${check[1].trim()}).`;
  }

  const notNull = message.match(/NOT NULL constraint failed:\s*(.+)/i);
  if (notNull) {
    return `Un champ obligatoire est manquant (${notNull[1].trim()}).`;
  }

  if (/database is locked/i.test(message)) {
    return "La base de données est occupée. Réessayez dans un instant.";
  }

  if (/no such table/i.test(message)) {
    return "La base de données n'est pas initialisée correctement.";
  }

  return null;
}

/** Transforme n'importe quelle erreur en code + message affichable. */
export function normalizeError(error: unknown): NormalizedError {
  if (error instanceof DomainError) {
    return { code: error.code, message: error.message || DEFAULT_MESSAGE };
  }

  if (error instanceof Error) {
    const mapped = mapSqliteMessage(error.message);
    if (mapped) return { code: "CONSTRAINT", message: mapped };
    return {
      code: "INTERNAL",
      message: error.message.trim() || DEFAULT_MESSAGE,
    };
  }

  if (typeof error === "string" && error.trim()) {
    return { code: "INTERNAL", message: error.trim() };
  }

  return { code: "INTERNAL", message: DEFAULT_MESSAGE };
}

/** Message utilisateur court, sans détail technique inutile. */
export function userMessage(error: unknown): string {
  return normalizeError(error).message;
}
