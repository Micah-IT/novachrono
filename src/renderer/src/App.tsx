import { useState } from "react";
import { api } from "./api";
import {
  articleConsumptionFields,
  articleFields,
  articlePackagingFields,
  categoryFields,
  packagingFields,
  stockLocationFields,
  unitFields,
} from "./catalog/fields";
import { CrudPage } from "./components/CrudPage";
import InventoryPage from "./components/InventoryPage";
import StockPage from "./components/StockPage";

type PageKey =
  | "articles"
  | "categories"
  | "units"
  | "packaging"
  | "articlePackaging"
  | "articleConsumptions"
  | "stock"
  | "stockLocations"
  | "inventory";

const navigation: { key: PageKey; label: string }[] = [
  { key: "articles", label: "Catalogue" },
  { key: "categories", label: "Catégories" },
  { key: "units", label: "Unités" },
  { key: "packaging", label: "Conditionnement" },
  { key: "articlePackaging", label: "Conditionnement imbriqué" },
  { key: "articleConsumptions", label: "Consommations" },
  { key: "stock", label: "Stock" },
  { key: "inventory", label: "Inventaire" },
  { key: "stockLocations", label: "Emplacements" },
];

export default function App() {
  const [current, setCurrent] = useState<PageKey>("articles");

  function renderPage() {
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
    return (
      <CrudPage
        key={current}
        title="Catalogue"
        subtitle="Articles, prix unitaire, seuil de stock et catégorie"
        resource={api.articles}
        fields={articleFields}
      />
    );
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <strong>NovaChrono</strong>
          <span>Catalogue & stock</span>
        </div>
        <div className="nav-label">CATALOGUE</div>
        <nav>
          {navigation.map((item) => (
            <button
              key={item.key}
              type="button"
              className={item.key === current ? "nav-item active" : "nav-item"}
              onClick={() => setCurrent(item.key)}
            >
              {item.label}
            </button>
          ))}
        </nav>
        <div className="sidebar-footer">Electron + SQLite</div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div className="topbar-title">
            <strong>NovaChrono</strong>
            <span>Articles • Catégories • Unités • Stock</span>
          </div>
          <div className="page-spacer" />
          <span className="badge">Base locale</span>
        </header>
        <div className="content">{renderPage()}</div>
      </main>
    </div>
  );
}
