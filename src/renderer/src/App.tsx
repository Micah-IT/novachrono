import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, KeyRound, LogOut, Menu, ShieldCheck, X } from "lucide-react";
import type { Permission } from "@shared/permissions";
import { api } from "./api";
import { useAuth } from "./auth";
import { brandIcon } from "./brand";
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
import AboutPage from "./components/AboutPage";
import AuditPage from "./components/AuditPage";
import BackupPage from "./components/BackupPage";
import CashPage from "./components/CashPage";
import { ChangePasswordModal } from "./components/ChangePasswordModal";
import CompanySettingsPage from "./components/CompanySettingsPage";
import DashboardPage from "./components/DashboardPage";
import InventoryPage from "./components/InventoryPage";
import LoginPage from "./components/LoginPage";
import LotPricesPage from "./components/LotPricesPage";
import MarginReportPage from "./components/MarginReportPage";
import PartnersPage from "./components/PartnersPage";
import QuickSalePage from "./components/QuickSalePage";
import RolesPage from "./components/RolesPage";
import StockPage from "./components/StockPage";
import StockSituationPage from "./components/StockSituationPage";
import TradePage from "./components/TradePage";
import UsersPage from "./components/UsersPage";

type PageKey =
  | "dashboard"
  | "margins"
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
  | "quickSale"
  | "quotes"
  | "purchaseOrders"
  | "lotPrices"
  | "partners"
  | "audit"
  | "backups"
  | "company"
  | "users"
  | "roles"
  | "about";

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
      { key: "margins", label: "Marges", permission: "reports.view" },
      { key: "cash", label: "Caisse / Journée", permission: "cash.view" },
    ],
  },
  {
    label: "Ventes",
    items: [
      { key: "quickSale", label: "Vente rapide", permission: "sales.manage" },
      { key: "sales", label: "Ventes", permission: "sales.view" },
      { key: "quotes", label: "Devis", permission: "sales.view" },
    ],
  },
  {
    label: "Achats",
    items: [
      { key: "purchases", label: "Achats", permission: "purchases.view" },
      { key: "purchaseOrders", label: "Bons de commande", permission: "purchases.view" },
    ],
  },
  {
    label: "Dépenses",
    items: [
      { key: "expenses", label: "Dépenses", permission: "expenses.view" },
      { key: "expenseCategories", label: "Catégories de dépenses", permission: "expenses.view" },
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
      { key: "lotPrices", label: "Prix des lots", permission: "lotPrices.view" },
      { key: "articlePackaging", label: "Conditionnements", permission: "catalog.view" },
      { key: "articleConsumptions", label: "Consommations", permission: "catalog.view" },
    ],
  },
  {
    label: "Références",
    items: [
      { key: "partners", label: "Tiers", permission: "partners.view" },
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
      { key: "users", label: "Utilisateurs", permission: "users.view" },
      { key: "roles", label: "Rôles & permissions", permission: "roles.view" },
      { key: "backups", label: "Sauvegardes", permission: "backups.view" },
      { key: "audit", label: "Journal d'audit", permission: "audit.view" },
      { key: "about", label: "À propos", permission: "dashboard.view" },
    ],
  },
];

const ALL_ITEMS = navGroups.flatMap((group) => group.items);

export default function App() {
  const { user, ready, needsSetup, can, logout } = useAuth();
  const [current, setCurrent] = useState<PageKey>("dashboard");
  const navRef = useRef<HTMLElement | null>(null);
  const headerRef = useRef<HTMLElement | null>(null);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const [menuOpen, setMenuOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);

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
      const target = event.target as Node;
      if (!navRef.current?.contains(target)) {
        setOpenGroups({});
      }
      if (!headerRef.current?.contains(target)) {
        setMenuOpen(false);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpenGroups({});
        setMenuOpen(false);
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  function toggleGroup(label: string) {
    setOpenGroups((groups) => (groups[label] ? {} : { [label]: true }));
  }

  function toggleMenu() {
    setMenuOpen((open) => !open);
    setOpenGroups({});
  }

  function navigate(key: PageKey) {
    setOpenGroups({});
    setMenuOpen(false);
    setCurrent(key);
  }

  function renderPage() {
    if (current === "dashboard") {
      return <DashboardPage key={current} />;
    }
    if (current === "cash") {
      return <CashPage key={current} />;
    }
    if (current === "margins") {
      return <MarginReportPage key={current} />;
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
    if (current === "purchaseOrders") {
      return <TradePage key={current} kind="purchase_order" />;
    }
    if (current === "quotes") {
      return <TradePage key={current} kind="quote" />;
    }
    if (current === "quickSale") {
      return <QuickSalePage key={current} />;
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
    if (current === "about") {
      return <AboutPage key={current} />;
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

  return (
    <div className="app-shell">
      <header className="app-header" ref={headerRef}>
        <div className="app-header-main">
          <button
            type="button"
            className="brand"
            title="À propos de NovaChrono"
            onClick={() => navigate("about")}
          >
            <img className="brand-mark" src={brandIcon} alt="" />
            <span className="brand-text">
              <strong>NovaChrono</strong>
              <span>Catalogue & stock</span>
            </span>
          </button>

          <nav
            ref={navRef}
            className={menuOpen ? "main-nav open" : "main-nav"}
            aria-label="Navigation principale"
          >
            {visibleGroups.map((group) => {
              const open = openGroups[group.label] ?? false;
              const active = group.items.some((item) => item.key === currentItem.key);
              return (
                <div
                  key={group.label}
                  className={["nav-group", active ? "active" : "", open ? "open" : ""]
                    .filter(Boolean)
                    .join(" ")}
                >
                  <button
                    type="button"
                    className="nav-group-toggle"
                    aria-expanded={open}
                    aria-haspopup="true"
                    onClick={() => toggleGroup(group.label)}
                  >
                    <span>{group.label}</span>
                    <ChevronDown size={14} className={open ? "chevron open" : "chevron"} />
                  </button>
                  {open && (
                    <div className="nav-group-items" role="menu">
                      {group.items.map((item) => (
                        <button
                          key={item.key}
                          type="button"
                          role="menuitem"
                          className={item.key === currentItem.key ? "nav-item active" : "nav-item"}
                          aria-current={item.key === currentItem.key ? "page" : undefined}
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

          <div className="header-actions">
            <button
              type="button"
              className="user-chip"
              title="Mon compte — changer mon mot de passe"
              aria-label="Changer mon mot de passe"
              onClick={() => setPasswordOpen(true)}
            >
              <span className="user-avatar">{user.full_name.slice(0, 1).toUpperCase()}</span>
              <span className="user-meta">
                <strong>{user.full_name}</strong>
                <span>
                  <ShieldCheck size={12} /> {user.role_name}
                </span>
              </span>
              <KeyRound size={14} className="user-chip-key" />
            </button>
            <button
              type="button"
              className="secondary with-icon"
              title="Se déconnecter"
              onClick={() => void logout()}
            >
              <LogOut size={15} />
              <span className="logout-label">Déconnexion</span>
            </button>
            <button
              type="button"
              className="menu-toggle"
              aria-label={menuOpen ? "Fermer le menu" : "Ouvrir le menu"}
              aria-expanded={menuOpen}
              onClick={toggleMenu}
            >
              {menuOpen ? <X size={20} /> : <Menu size={20} />}
            </button>
          </div>
        </div>
      </header>

      <main className="main">
        <div className="content">{renderPage()}</div>
      </main>

      {passwordOpen && <ChangePasswordModal onClose={() => setPasswordOpen(false)} />}
    </div>
  );
}
