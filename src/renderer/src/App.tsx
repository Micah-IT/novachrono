import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, LogOut, ShieldCheck } from "lucide-react";
import type { Permission } from "@shared/permissions";
import { api } from "./api";
import { useAuth } from "./auth";
import {
  articleConsumptionFields,
  articleFields,
  articlePackagingFields,
  categoryFields,
  expenseCategoryFields,
  expenseFields,
  packagingFields,
  stockLocationFields,
  unitFields,
} from "./catalog/fields";
import { CrudPage } from "./components/CrudPage";
import AuditPage from "./components/AuditPage";
import BackupPage from "./components/BackupPage";
import CashPage from "./components/CashPage";
import CompanySettingsPage from "./components/CompanySettingsPage";
import DashboardPage from "./components/DashboardPage";
import InventoryPage from "./components/InventoryPage";
import LoginPage from "./components/LoginPage";
import LotPricesPage from "./components/LotPricesPage";
import PartnersPage from "./components/PartnersPage";
import RolesPage from "./components/RolesPage";
import StockPage from "./components/StockPage";
import StockSituationPage from "./components/StockSituationPage";
import TradePage from "./components/TradePage";
import UsersPage from "./components/UsersPage";

type PageKey =
  | "dashboard"
  | "cash"
  | "expenses"
  | "expenseCategories"
  | "articles"
  | "categories"
  | "units"
  | "packaging"
  | "articlePackaging"
  | "articleConsumptions"
  | "stock"
  | "stockSituation"
  | "stockLocations"
  | "inventory"
  | "purchases"
  | "sales"
  | "lotPrices"
  | "partners"
  | "audit"
  | "backups"
  | "company"
  | "users"
  | "roles";

interface NavItem {
  key: PageKey;
  label: string;
  permission: Permission;
}

interface NavGroup {
  label: string;
  items: NavItem[];
}

const navGroups: NavGroup[] = [
  {
    label: "Accueil",
    items: [
      { key: "dashboard", label: "Tableau de bord", permission: "dashboard.view" },
      { key: "cash", label: "Caisse / Journée", permission: "cash.view" },
    ],
  },
  {
    label: "Commerce",
    items: [
      { key: "sales", label: "Ventes", permission: "sales.view" },
      { key: "purchases", label: "Achats", permission: "purchases.view" },
      { key: "expenses", label: "Dépenses", permission: "expenses.view" },
      { key: "expenseCategories", label: "Catégories de dépenses", permission: "expenses.view" },
      { key: "partners", label: "Tiers", permission: "partners.view" },
      { key: "lotPrices", label: "Prix des lots", permission: "lotPrices.view" },
    ],
  },
  {
    label: "Stock",
    items: [
      { key: "stockSituation", label: "Situation de stock", permission: "stock.view" },
      { key: "stock", label: "Mouvements", permission: "stock.view" },
      { key: "inventory", label: "Inventaire", permission: "inventory.view" },
    ],
  },
  {
    label: "Catalogue",
    items: [
      { key: "articles", label: "Articles", permission: "catalog.view" },
      { key: "articlePackaging", label: "Conditionnements", permission: "catalog.view" },
      { key: "articleConsumptions", label: "Consommations", permission: "catalog.view" },
    ],
  },
  {
    label: "Références",
    items: [
      { key: "categories", label: "Catégories", permission: "references.view" },
      { key: "units", label: "Unités", permission: "references.view" },
      { key: "packaging", label: "Types de conditionnement", permission: "references.view" },
      { key: "stockLocations", label: "Emplacements", permission: "references.view" },
    ],
  },
  {
    label: "Système",
    items: [
      { key: "company", label: "Entreprise", permission: "company.view" },
      { key: "backups", label: "Sauvegardes", permission: "backups.view" },
      { key: "audit", label: "Journal d'audit", permission: "audit.view" },
      { key: "users", label: "Utilisateurs", permission: "users.view" },
      { key: "roles", label: "Rôles & permissions", permission: "roles.view" },
    ],
  },
];

const ALL_ITEMS = navGroups.flatMap((group) => group.items);

function findGroup(key: PageKey): string {
  return navGroups.find((group) => group.items.some((item) => item.key === key))?.label ??
    navGroups[0].label;
}

export default function App() {
  const { user, ready, needsSetup, can, logout } = useAuth();
  const [current, setCurrent] = useState<PageKey>("dashboard");
  const navRef = useRef<HTMLElement | null>(null);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(() => {
    const active = findGroup("dashboard");
    return Object.fromEntries(navGroups.map((group) => [group.label, group.label === active]));
  });

  const visibleGroups = useMemo(
    () =>
      navGroups
        .map((group) => ({
          label: group.label,
          items: group.items.filter((item) => can(item.permission)),
        }))
        .filter((group) => group.items.length > 0),
    [can],
  );

  const visibleItems = useMemo(
    () => visibleGroups.flatMap((group) => group.items),
    [visibleGroups],
  );

  const currentAllowed = visibleItems.some((item) => item.key === current);

  useEffect(() => {
    if (!ready || !user) return;
    if (!currentAllowed && visibleItems.length > 0) {
      setCurrent(visibleItems[0].key);
    }
  }, [ready, user, currentAllowed, visibleItems]);

  useEffect(() => {
    function onPointerDown(event: PointerEvent) {
      if (window.innerWidth > 1000) return;
      if (!navRef.current?.contains(event.target as Node)) {
        setOpenGroups({});
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, []);

  function toggleGroup(label: string) {
    setOpenGroups((groups) => ({ ...groups, [label]: !groups[label] }));
  }

  function navigate(key: PageKey) {
    const group = findGroup(key);
    setOpenGroups(window.innerWidth <= 1000 ? {} : { [group]: true });
    setCurrent(key);
  }

  function renderPage() {
    if (current === "dashboard") {
      return <DashboardPage key={current} />;
    }
    if (current === "cash") {
      return <CashPage key={current} />;
    }
    if (current === "expenses") {
      return (
        <CrudPage
          key={current}
          title="Dépenses"
          subtitle="Sorties d'exploitation par catégorie et mode de paiement"
          resource={api.expenses}
          fields={expenseFields}
          canManage={can("expenses.manage")}
        />
      );
    }
    if (current === "expenseCategories") {
      return (
        <CrudPage
          key={current}
          title="Catégories de dépenses"
          subtitle="Loyer, salaires, transport, fournitures..."
          resource={api.expenseCategories}
          fields={expenseCategoryFields}
          canManage={can("expenses.manage")}
        />
      );
    }
    if (current === "categories") {
      return (
        <CrudPage
          key={current}
          title="Catégories"
          subtitle="Hiérarchie simple de catégories"
          resource={api.categories}
          fields={categoryFields}
          canManage={can("references.manage")}
        />
      );
    }
    if (current === "units") {
      return (
        <CrudPage
          key={current}
          title="Unités"
          subtitle="Unités de base des articles"
          resource={api.units}
          fields={unitFields}
          canManage={can("references.manage")}
        />
      );
    }
    if (current === "packaging") {
      return (
        <CrudPage
          key={current}
          title="Conditionnement"
          subtitle="Unité, paquet, boîte, carton..."
          resource={api.packaging}
          fields={packagingFields}
          canManage={can("references.manage")}
        />
      );
    }
    if (current === "articlePackaging") {
      return (
        <CrudPage
          key={current}
          title="Conditionnement imbriqué"
          subtitle="1 boîte = 5 paquets, 1 paquet = 10 pièces..."
          resource={api.articlePackaging}
          fields={articlePackagingFields}
          canManage={can("catalog.manage")}
        />
      );
    }
    if (current === "articleConsumptions") {
      return (
        <CrudPage
          key={current}
          title="Consommations"
          subtitle="Articles consommés par un service : impression, reliure..."
          resource={api.articleConsumptions}
          fields={articleConsumptionFields}
          canManage={can("catalog.manage")}
        />
      );
    }
    if (current === "stock") {
      return <StockPage key={current} />;
    }
    if (current === "stockSituation") {
      return <StockSituationPage key={current} />;
    }
    if (current === "inventory") {
      return <InventoryPage key={current} />;
    }
    if (current === "stockLocations") {
      return (
        <CrudPage
          key={current}
          title="Emplacements"
          subtitle="Magasin, atelier, dépôt... un stock FIFO par emplacement"
          resource={api.stockLocations}
          fields={stockLocationFields}
          canManage={can("references.manage")}
        />
      );
    }
    if (current === "partners") {
      return <PartnersPage key={current} />;
    }
    if (current === "purchases") {
      return <TradePage key={current} kind="purchase" />;
    }
    if (current === "sales") {
      return <TradePage key={current} kind="sale" />;
    }
    if (current === "lotPrices") {
      return <LotPricesPage key={current} />;
    }
    if (current === "company") {
      return <CompanySettingsPage key={current} />;
    }
    if (current === "audit") {
      return <AuditPage key={current} />;
    }
    if (current === "backups") {
      return <BackupPage key={current} />;
    }
    if (current === "users") {
      return <UsersPage key={current} />;
    }
    if (current === "roles") {
      return <RolesPage key={current} />;
    }
    return (
      <CrudPage
        key={current}
        title="Catalogue"
        subtitle="Articles, prix de vente, seuil de stock et catégorie"
        resource={api.articles}
        fields={articleFields}
        canManage={can("catalog.manage")}
      />
    );
  }

  if (!ready) {
    return <div className="app-loading">Chargement…</div>;
  }

  if (!user || needsSetup) {
    return <LoginPage />;
  }

  if (visibleItems.length === 0) {
    return (
      <div className="login-shell">
        <div className="card access-denied">
          <ShieldCheck size={30} />
          <h1>Aucun accès</h1>
          <p>
            Le rôle <strong>{user.role_name}</strong> ne donne accès à aucune page. Demandez à un
            administrateur d'ajuster vos permissions.
          </p>
          <button type="button" className="secondary with-icon" onClick={() => void logout()}>
            <LogOut size={15} /> Déconnexion
          </button>
        </div>
      </div>
    );
  }

  const currentItem =
    visibleItems.find((item) => item.key === current) ?? visibleItems[0] ?? ALL_ITEMS[0];
  const currentGroup =
    visibleGroups.find((group) => group.items.some((item) => item.key === currentItem.key)) ??
    visibleGroups[0];

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <strong>NovaChrono</strong>
          <span>Catalogue & stock</span>
        </div>
        <nav ref={navRef}>
          {visibleGroups.map((group) => {
            const open = openGroups[group.label] ?? false;
            const active = group.items.some((item) => item.key === currentItem.key);
            return (
              <div key={group.label} className={active ? "nav-group active" : "nav-group"}>
                <button
                  type="button"
                  className="nav-group-toggle"
                  aria-expanded={open}
                  onClick={() => toggleGroup(group.label)}
                >
                  <span>{group.label}</span>
                  <ChevronDown size={14} className={open ? "chevron open" : "chevron"} />
                </button>
                {open && (
                  <div className="nav-group-items">
                    {group.items.map((item) => (
                      <button
                        key={item.key}
                        type="button"
                        className={item.key === currentItem.key ? "nav-item active" : "nav-item"}
                        onClick={() => navigate(item.key)}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </nav>
        <div className="sidebar-footer">Electron + SQLite</div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div className="topbar-title">
            <strong>NovaChrono</strong>
            <span>
              {currentGroup?.label ?? ""} · {currentItem.label}
            </span>
          </div>
          <div className="page-spacer" />
          <div className="user-chip" title={user.full_name}>
            <span className="user-avatar">{user.full_name.slice(0, 1).toUpperCase()}</span>
            <span className="user-meta">
              <strong>{user.full_name}</strong>
              <span>
                <ShieldCheck size={12} /> {user.role_name}
              </span>
            </span>
          </div>
          <button
            type="button"
            className="secondary with-icon"
            title="Se déconnecter"
            onClick={() => void logout()}
          >
            <LogOut size={15} /> Déconnexion
          </button>
        </header>
        <div className="content">{renderPage()}</div>
      </main>
    </div>
  );
}
