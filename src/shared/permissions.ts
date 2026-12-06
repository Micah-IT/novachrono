/**
 * Catalogue des permissions de l'application.
 *
 * Une permission se lit « module.action » : `view` pour consulter, `manage`
 * pour créer / modifier / supprimer. `manage` implique automatiquement `view`.
 */

export type Permission =
  | "dashboard.view"
  | "cash.view"
  | "cash.manage"
  | "sales.view"
  | "sales.manage"
  | "purchases.view"
  | "purchases.manage"
  | "partners.view"
  | "partners.manage"
  | "lotPrices.view"
  | "lotPrices.manage"
  | "stock.view"
  | "stock.manage"
  | "inventory.view"
  | "inventory.manage"
  | "catalog.view"
  | "catalog.manage"
  | "references.view"
  | "references.manage"
  | "company.view"
  | "company.manage"
  | "audit.view"
  | "backups.view"
  | "backups.manage"
  | "users.view"
  | "users.manage"
  | "roles.view"
  | "roles.manage";

export interface PermissionOption {
  key: Permission;
  label: string;
}

export interface PermissionGroup {
  key: string;
  label: string;
  options: PermissionOption[];
}

export const PERMISSION_GROUPS: PermissionGroup[] = [
  {
    key: "dashboard",
    label: "Tableau de bord",
    options: [{ key: "dashboard.view", label: "Consulter" }],
  },
  {
    key: "cash",
    label: "Caisse",
    options: [
      { key: "cash.view", label: "Consulter" },
      { key: "cash.manage", label: "Gérer" },
    ],
  },
  {
    key: "sales",
    label: "Ventes",
    options: [
      { key: "sales.view", label: "Consulter" },
      { key: "sales.manage", label: "Gérer" },
    ],
  },
  {
    key: "purchases",
    label: "Achats",
    options: [
      { key: "purchases.view", label: "Consulter" },
      { key: "purchases.manage", label: "Gérer" },
    ],
  },
  {
    key: "partners",
    label: "Tiers",
    options: [
      { key: "partners.view", label: "Consulter" },
      { key: "partners.manage", label: "Gérer" },
    ],
  },
  {
    key: "lotPrices",
    label: "Prix des lots",
    options: [
      { key: "lotPrices.view", label: "Consulter" },
      { key: "lotPrices.manage", label: "Gérer" },
    ],
  },
  {
    key: "stock",
    label: "Stock",
    options: [
      { key: "stock.view", label: "Consulter" },
      { key: "stock.manage", label: "Gérer" },
    ],
  },
  {
    key: "inventory",
    label: "Inventaire",
    options: [
      { key: "inventory.view", label: "Consulter" },
      { key: "inventory.manage", label: "Gérer" },
    ],
  },
  {
    key: "catalog",
    label: "Catalogue",
    options: [
      { key: "catalog.view", label: "Consulter" },
      { key: "catalog.manage", label: "Gérer" },
    ],
  },
  {
    key: "references",
    label: "Références",
    options: [
      { key: "references.view", label: "Consulter" },
      { key: "references.manage", label: "Gérer" },
    ],
  },
  {
    key: "company",
    label: "Entreprise",
    options: [
      { key: "company.view", label: "Consulter" },
      { key: "company.manage", label: "Gérer" },
    ],
  },
  {
    key: "audit",
    label: "Journal d'audit",
    options: [{ key: "audit.view", label: "Consulter" }],
  },
  {
    key: "backups",
    label: "Sauvegardes",
    options: [
      { key: "backups.view", label: "Consulter" },
      { key: "backups.manage", label: "Gérer" },
    ],
  },
  {
    key: "users",
    label: "Utilisateurs",
    options: [
      { key: "users.view", label: "Consulter" },
      { key: "users.manage", label: "Gérer" },
    ],
  },
  {
    key: "roles",
    label: "Rôles",
    options: [
      { key: "roles.view", label: "Consulter" },
      { key: "roles.manage", label: "Gérer" },
    ],
  },
];

export const ALL_PERMISSIONS: Permission[] = PERMISSION_GROUPS.flatMap((group) =>
  group.options.map((option) => option.key),
);

const PERMISSION_SET = new Set<string>(ALL_PERMISSIONS);
const PERMISSION_LABELS = new Map<Permission, string>(
  PERMISSION_GROUPS.flatMap((group) =>
    group.options.map((option) => [
      option.key,
      `${group.label} — ${option.label.toLowerCase()}`,
    ] as [Permission, string]),
  ),
);

export function isPermission(value: unknown): value is Permission {
  return typeof value === "string" && PERMISSION_SET.has(value);
}

/** Ne garde que les permissions connues, sans doublon. */
export function normalizePermissions(value: unknown): Permission[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter(isPermission))];
}

/** Lit la colonne JSON `roles.permissions` en tolérant les valeurs corrompues. */
export function parsePermissions(raw: string | null | undefined): Permission[] {
  if (!raw) return [];
  try {
    return normalizePermissions(JSON.parse(raw));
  } catch {
    return [];
  }
}

/**
 * `manage` implique `view` : un rôle qui peut modifier un module peut aussi le
 * consulter, même si `view` n'a pas été coché explicitement.
 */
export function grantsPermission(
  permissions: readonly Permission[],
  required: Permission,
): boolean {
  if (permissions.includes(required)) return true;
  if (required.endsWith(".view")) {
    const manage = `${required.slice(0, -".view".length)}.manage`;
    return isPermission(manage) && permissions.includes(manage);
  }
  return false;
}

export function permissionLabel(permission: Permission): string {
  return PERMISSION_LABELS.get(permission) ?? permission;
}

/** Permissions du `.view` vers son `.manage` et inversement. */
export function pairedPermission(permission: Permission): Permission | null {
  if (permission.endsWith(".manage")) {
    const view = `${permission.slice(0, -".manage".length)}.view`;
    return isPermission(view) ? view : null;
  }
  if (permission.endsWith(".view")) {
    const manage = `${permission.slice(0, -".view".length)}.manage`;
    return isPermission(manage) ? manage : null;
  }
  return null;
}

export interface DefaultRoleDefinition {
  name: string;
  description: string;
  permissions: Permission[];
}

const salesDesk: Permission[] = [
  "dashboard.view",
  "cash.view",
  "cash.manage",
  "sales.view",
  "sales.manage",
  "partners.view",
  "partners.manage",
  "catalog.view",
  "references.view",
  "lotPrices.view",
  "stock.view",
  "company.view",
];

const warehouse: Permission[] = [
  "dashboard.view",
  "stock.view",
  "stock.manage",
  "inventory.view",
  "inventory.manage",
  "purchases.view",
  "purchases.manage",
  "partners.view",
  "partners.manage",
  "catalog.view",
  "references.view",
  "lotPrices.view",
  "company.view",
];

export const DEFAULT_ROLES: DefaultRoleDefinition[] = [
  {
    name: "Administrateur",
    description: "Accès complet à toutes les fonctions, y compris les comptes et les rôles.",
    permissions: ALL_PERMISSIONS,
  },
  {
    name: "Gestionnaire",
    description: "Gère le catalogue, le stock, les ventes, les achats et la configuration.",
    permissions: ALL_PERMISSIONS.filter(
      (permission) =>
        !permission.startsWith("users.") &&
        !permission.startsWith("roles.") &&
        !permission.startsWith("backups."),
    ),
  },
  {
    name: "Caissier",
    description: "Encaissements, ventes, tiers et consultation du stock.",
    permissions: salesDesk,
  },
  {
    name: "Magasinier",
    description: "Réceptions, sorties, inventaires, achats et consultation du stock.",
    permissions: warehouse,
  },
];

export const ADMIN_ROLE_NAME = "Administrateur";
