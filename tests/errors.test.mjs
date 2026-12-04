import assert from "node:assert/strict";
import { test } from "node:test";
import { DomainError, domainError, normalizeError, userMessage } from "../src/main/errors.ts";

test("une erreur domaine conserve son code et son message", () => {
  const normalized = normalizeError(domainError("VALIDATION", "Quantité invalide."));
  assert.deepEqual(normalized, { code: "VALIDATION", message: "Quantité invalide." });
  assert.equal(
    userMessage(new DomainError("NOT_FOUND", "Article introuvable.")),
    "Article introuvable.",
  );
});

test("les erreurs SQLite sont traduites en messages lisibles", () => {
  assert.deepEqual(normalizeError(new Error("UNIQUE constraint failed: articles.name")), {
    code: "CONSTRAINT",
    message: "Cette valeur est déjà utilisée (articles.name).",
  });
  assert.equal(
    normalizeError(new Error("FOREIGN KEY constraint failed")).message,
    "Impossible : cet enregistrement est encore utilisé ou une référence est invalide.",
  );
  assert.equal(
    normalizeError(new Error("CHECK constraint failed: articles")).message,
    "Valeur refusée par une règle métier (articles).",
  );
  assert.equal(
    normalizeError(new Error("NOT NULL constraint failed: articles.name")).message,
    "Un champ obligatoire est manquant (articles.name).",
  );
  assert.equal(
    normalizeError(new Error("database is locked")).message,
    "La base de données est occupée. Réessayez dans un instant.",
  );
});

test("une erreur inconnue reste affichable sans blocage", () => {
  assert.deepEqual(normalizeError(new Error("Erreur métier")), {
    code: "INTERNAL",
    message: "Erreur métier",
  });
  assert.deepEqual(normalizeError(new Error("   ")), {
    code: "INTERNAL",
    message: "Une erreur inattendue est survenue.",
  });
  assert.deepEqual(normalizeError(undefined), {
    code: "INTERNAL",
    message: "Une erreur inattendue est survenue.",
  });
});
