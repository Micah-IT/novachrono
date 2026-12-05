import type { DatabaseSync } from "node:sqlite";
import type { CompanySettings, CompanySettingsInput } from "../shared/types";
import { domainError } from "./errors.ts";

const SELECT = `SELECT id, name, address, phone, email, nif, stat, rcs, logo, updated_at
  FROM company_settings WHERE id = 1`;

function normalizeText(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function getCompanySettings(db: DatabaseSync): CompanySettings {
  const row = db.prepare(SELECT).get() as unknown as CompanySettings | undefined;
  if (row) return row;
  db.prepare("INSERT OR IGNORE INTO company_settings (id, name) VALUES (1, 'NovaChrono')").run();
  return db.prepare(SELECT).get() as unknown as CompanySettings;
}

export function updateCompanySettings(
  db: DatabaseSync,
  input: CompanySettingsInput,
): CompanySettings {
  const name = normalizeText(input.name);
  if (!name) {
    throw domainError("VALIDATION", "Le nom de l'entreprise est obligatoire.");
  }
  const email = normalizeText(input.email);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw domainError("VALIDATION", "L'adresse e-mail de l'entreprise est invalide.");
  }

  db.prepare(
    `UPDATE company_settings
     SET name = ?, address = ?, phone = ?, email = ?, nif = ?, stat = ?, rcs = ?, logo = ?,
         updated_at = datetime('now')
     WHERE id = 1`,
  ).run(
    name,
    normalizeText(input.address),
    normalizeText(input.phone),
    email,
    normalizeText(input.nif),
    normalizeText(input.stat),
    normalizeText(input.rcs),
    normalizeText(input.logo),
  );
  return getCompanySettings(db);
}
