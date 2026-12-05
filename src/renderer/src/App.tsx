import { useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { api } from "./api";
import {
  articleConsumptionFields,
  articleFields,
  articlePackagingFields,
  categoryFields,
  packagingFields,
  partnerFields,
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
import LotPricesPage from "./components/LotPricesPage";
import StockPage from "./components/StockPage";
import StockSituationPage from "./components/StockSituationPage";
import TradePage from "./components/TradePage";

type PageKey =
  | "dashboard"
  | "cash"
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
  | "company";

interface NavGroup {
  label: string;
  items: { key: PageKey; label: string }[];
}

const navGroups: NavGroup[] = [
  {
    label: "Accueil",
    items: [
      { key: "dashboard", label: "Tableau de bord" },
      { key: "cash", label: "Caisse / Journée" },
    ],
  },
  {
    label: "Commerce",
    items: [
      { key: "sales", label: "Ventes" },
      { key: "purchases", label: "Achats" },
      { key: "partners", label: "Tiers" },
      { key: "lotPrices", label: "Prix des lots" },
    ],
  },
  {
    label: "Stock",
    items: [
      { key: "stockSituation", label: "Situation de stock" },
      { key: "stock", label: "Mouvements" },
      { key: "inventory", label: "Inventaire" },
    ],
  },
  {
    label: "Catalogue",
    items: [
      { key: "articles", label: "Articles" },
      { key: "articlePackaging", label: "Conditionnements" },
      { key: "articleConsumptions", label: "Consommations" },
    ],
  },
  {
    label: "Références",
    items: [
      { key: "categories", label: "Catégories" },
      { key: "units", label: "Unités" },
      { key: "packaging", label: "Types de conditionnement" },
      { key: "stockLocations", label: "Emplacements" },
    ],
  },
  {
    label: "Système",
    items: [
      { key: "company", label: "Entreprise" },
      { key: "backups", label: "Sauvegardes" },
      { key: "audit", label: "Journal d'audit" },
    ],
  },
];

function findGroup(key: PageKey): string {
  return (
    navGroups.find((group) => group.items.some((item) => item.key === key))?.label ??
    navGroups[0].label
  );
}

export default function App() {
  const [current, setCurrent] = useState<PageKey>("dashboard");
  const navRef = useRef<HTMLElement | null>(null);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(() => {
    const active = findGroup("dashboard");
    return Object.fromEntries(navGroups.map((group) => [group.label, group.label === active]));
  });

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
    if (current === "categories") {
      return (
        <CrudPage
          key={current}
          title="Catégories"
          subtitle="Hiérarchie simple de catégories"
          resource={api.categories}
          fields={categoryFields}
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
        />
      );
    }
    if (current === "partners") {
      return (
        <CrudPage
          key={current}
          title="Tiers"
          subtitle="Fournisseurs et clients"
          resource={api.partners}
          fields={partnerFields}
        />
      );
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
    return (
      <CrudPage
        key={current}
        title="Catalogue"
        subtitle="Articles, prix de vente, seuil de stock et catégorie"
        resource={api.articles}
        fields={articleFields}
      />
    );
  }

  const currentItem =
    navGroups.flatMap((group) => group.items).find((item) => item.key === current) ??
    navGroups[0].items[0];
  const currentGroup =
    navGroups.find((group) => group.items.some((item) => item.key === current)) ?? navGroups[0];

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <strong>NovaChrono</strong>
          <span>Catalogue & stock</span>
        </div>
        <nav ref={navRef}>
          {navGroups.map((group) => {
            const open = openGroups[group.label] ?? false;
            const active = group.items.some((item) => item.key === current);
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
                        className={item.key === current ? "nav-item active" : "nav-item"}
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
              {currentGroup.label} · {currentItem.label}
            </span>
          </div>
          <div className="page-spacer" />
          <span className="badge">Base locale</span>
        </header>
        <div className="content">{renderPage()}</div>
      </main>
    </div>
  );
}
