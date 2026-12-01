import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

/**
 * Catalogue de démonstration : cybercafé multiservice à Madagascar.
 *
 * Utilisation :
 *   node scripts/seed-catalog.mjs            -> ajoute les articles manquants
 *   node scripts/seed-catalog.mjs --reset    -> vide le catalogue puis le recrée
 *
 * Les articles existants (même nom) ne sont jamais modifiés sans --reset.
 */

const reset = process.argv.includes("--reset");

// --- Connexion ---------------------------------------------------------------

const dataDir = join(process.env.APPDATA ?? process.cwd(), "NovaChrono", "data");
mkdirSync(dataDir, { recursive: true });

const db = new DatabaseSync(join(dataDir, "novachrono.db"), { timeout: 5000 });
db.exec("PRAGMA journal_mode = WAL");
db.exec("PRAGMA foreign_keys = ON");

// Réutilise le schéma TypeScript comme source unique de vérité.
const schemaSource = readFileSync(new URL("../src/main/schema.ts", import.meta.url), "utf8");
const schema = schemaSource.match(/`([\s\S]*?)`/)?.[1];
if (!schema) throw new Error("Impossible de lire SCHEMA depuis src/main/schema.ts");
db.exec(schema);

// Les bases créées avant l'ajout du type n'ont pas encore la colonne.
const articleColumns = db.prepare("PRAGMA table_info(articles)").all();
if (!articleColumns.some((column) => column.name === "kind")) {
  db.exec("ALTER TABLE articles ADD COLUMN kind TEXT NOT NULL DEFAULT 'product'");
}
if (!articleColumns.some((column) => column.name === "stockable")) {
  db.exec("ALTER TABLE articles ADD COLUMN stockable INTEGER NOT NULL DEFAULT 0");
  db.exec("UPDATE articles SET stockable = 1 WHERE kind = 'product'");
}
if (!articleColumns.some((column) => column.name === "unit_price")) {
  db.exec("ALTER TABLE articles ADD COLUMN unit_price REAL NOT NULL DEFAULT 0");
}
if (!articleColumns.some((column) => column.name === "min_stock")) {
  db.exec("ALTER TABLE articles ADD COLUMN min_stock REAL NOT NULL DEFAULT 0");
}

// --- Unités et types de conditionnement -------------------------------------

const units = [
  ["piece", "Pièce"],
  ["unite", "Unité"],
  ["kg", "Kilogramme"],
  ["g", "Gramme"],
  ["litre", "Litre"],
  ["m", "Mètre"],
  ["h", "Heure"],
  ["page", "Page"],
  ["forfait", "Forfait"],
  ["jour", "Jour"],
  ["mois", "Mois"],
];

const packaging = [
  ["unite", "Unité"],
  ["paquet", "Paquet"],
  ["boite", "Boîte"],
  ["carton", "Carton"],
  ["palette", "Palette"],
  ["forfait", "Forfait"],
  ["sachet", "Sachet"],
  ["blister", "Blister"],
  ["rame", "Rame"],
  ["pack", "Pack"],
  ["sac", "Sac"],
  ["flacon", "Flacon"],
  ["plateau", "Plateau"],
];

const insertUnit = db.prepare("INSERT OR IGNORE INTO units (code, name) VALUES (?, ?)");
for (const unit of units) insertUnit.run(...unit);

const insertPackaging = db.prepare(
  "INSERT OR IGNORE INTO packaging (code, name) VALUES (?, ?)",
);
for (const item of packaging) insertPackaging.run(...item);

// --- Catégories --------------------------------------------------------------

const categories = [
  {
    name: "Services numériques",
    parent: null,
    description: "Prestations réalisées au comptoir ou à distance.",
  },
  {
    name: "Internet & Bureautique",
    parent: "Services numériques",
    description: "Navigation, saisie, CV, comptes en ligne.",
  },
  {
    name: "Impression & Reprographie",
    parent: "Services numériques",
    description: "Impression, copie, scan, reliure.",
  },
  {
    name: "Mobile Money & Crédit",
    parent: "Services numériques",
    description: "Recharges et transferts d'argent mobile.",
  },
  {
    name: "Formation & Assistance",
    parent: "Services numériques",
    description: "Cours, dépannage et support technique.",
  },
  {
    name: "Matériel informatique",
    parent: null,
    description: "Vente de matériel et d'accessoires.",
  },
  {
    name: "Ordinateurs & Périphériques",
    parent: "Matériel informatique",
    description: "Périphériques, câbles et composants.",
  },
  {
    name: "Stockage & Accessoires",
    parent: "Matériel informatique",
    description: "Clés USB, cartes mémoire et cartes SIM.",
  },
  {
    name: "Consommables",
    parent: null,
    description: "Fournitures pour imprimantes.",
  },
  {
    name: "Papier & Impression",
    parent: "Consommables",
    description: "Papier, encre et rouleaux.",
  },
  {
    name: "Cartouches & Toners",
    parent: "Consommables",
    description: "Cartouches et toners compatibles.",
  },
  {
    name: "Papeterie",
    parent: null,
    description: "Fournitures de bureau et scolaires.",
  },
  {
    name: "Téléphonie",
    parent: null,
    description: "Téléphones et protections.",
  },
  {
    name: "Snacks & Boissons",
    parent: null,
    description: "Boissons et encas pour les clients.",
  },
];

const insertCategory = db.prepare(
  "INSERT OR IGNORE INTO article_categories (name, parent_id, description) VALUES (?, ?, ?)",
);
const categoryIdByName = new Map(
  db.prepare("SELECT id, name FROM article_categories").all().map((row) => [row.name, row.id]),
);

// --- Catalogue ---------------------------------------------------------------

const catalog = [
  // Internet & Bureautique
  {
    name: "Navigation internet",
    description: "Poste fixe avec assistance, 1 000 Ar/heure (tarif indicatif).",
    category: "Internet & Bureautique",
    unit: "h",
    packaging: [
      { name: "Forfait 5 heures", type: "forfait", qty: 5 },
      { name: "Forfait 10 heures", type: "forfait", qty: 10 },
    ],
  },
  {
    name: "Abonnement Wi-Fi mensuel",
    description: "Accès illimité pendant un mois, 60 000 Ar (tarif indicatif).",
    category: "Internet & Bureautique",
    unit: "mois",
    packaging: [],
  },
  {
    name: "Saisie de document",
    description: "Saisie Word dactylographiée, 1 000 Ar/page (tarif indicatif).",
    category: "Internet & Bureautique",
    unit: "page",
    packaging: [{ name: "Forfait 10 pages", type: "forfait", qty: 10 }],
  },
  {
    name: "Mise en page CV",
    description: "Modèle, mise en forme et impression couleur, 5 000 Ar (tarif indicatif).",
    category: "Internet & Bureautique",
    unit: "forfait",
    packaging: [],
  },
  {
    name: "Création de compte e-mail",
    description: "Ouverture et sécurisation d'une boîte e-mail, 3 000 Ar (tarif indicatif).",
    category: "Internet & Bureautique",
    unit: "forfait",
    packaging: [],
  },

  // Impression & Reprographie
  {
    name: "Impression noir & blanc A4",
    description: "300 Ar/page (tarif indicatif).",
    category: "Impression & Reprographie",
    unit: "page",
    packaging: [
      { name: "Paquet de 50 pages", type: "paquet", qty: 50 },
      { name: "Rame de 500 pages", type: "rame", qty: 500 },
    ],
  },
  {
    name: "Impression couleur A4",
    description: "1 000 Ar/page (tarif indicatif).",
    category: "Impression & Reprographie",
    unit: "page",
    packaging: [{ name: "Paquet de 50 pages", type: "paquet", qty: 50 }],
  },
  {
    name: "Impression noir & blanc A3",
    description: "600 Ar/page (tarif indicatif).",
    category: "Impression & Reprographie",
    unit: "page",
    packaging: [{ name: "Paquet de 50 pages", type: "paquet", qty: 50 }],
  },
  {
    name: "Impression couleur A3",
    description: "2 000 Ar/page (tarif indicatif).",
    category: "Impression & Reprographie",
    unit: "page",
    packaging: [{ name: "Paquet de 50 pages", type: "paquet", qty: 50 }],
  },
  {
    name: "Photocopie noir & blanc A4",
    description: "200 Ar/page (tarif indicatif).",
    category: "Impression & Reprographie",
    unit: "page",
    packaging: [
      { name: "Paquet de 50 pages", type: "paquet", qty: 50 },
      { name: "Rame de 500 pages", type: "rame", qty: 500 },
    ],
  },
  {
    name: "Photocopie couleur A4",
    description: "700 Ar/page (tarif indicatif).",
    category: "Impression & Reprographie",
    unit: "page",
    packaging: [{ name: "Paquet de 50 pages", type: "paquet", qty: 50 }],
  },
  {
    name: "Scan de document",
    description: "500 Ar/page, livraison en PDF ou JPEG.",
    category: "Impression & Reprographie",
    unit: "page",
    packaging: [{ name: "Forfait 20 pages", type: "forfait", qty: 20 }],
  },
  {
    name: "Plastification A4",
    description: "1 500 Ar/feuille (tarif indicatif).",
    category: "Impression & Reprographie",
    unit: "piece",
    packaging: [{ name: "Forfait 10 pièces", type: "forfait", qty: 10 }],
  },
  {
    name: "Reliure spirale",
    description: "3 000 Ar/document (tarif indicatif).",
    category: "Impression & Reprographie",
    unit: "piece",
    packaging: [{ name: "Forfait 10 reliures", type: "forfait", qty: 10 }],
  },
  {
    name: "Impression photo 10 × 15",
    description: "1 500 Ar/photo (tarif indicatif).",
    category: "Impression & Reprographie",
    unit: "piece",
    packaging: [{ name: "Paquet de 10 photos", type: "paquet", qty: 10 }],
  },

  // Mobile Money & Crédit
  {
    name: "Recharge crédit Telma",
    description: "Cartes de 2 000 à 20 000 Ar.",
    category: "Mobile Money & Crédit",
    unit: "piece",
    packaging: [
      { name: "Paquet de 10 cartes", type: "paquet", qty: 10 },
      { name: "Carton de 100 cartes", type: "carton", qty: 10, parent: "Paquet de 10 cartes" },
    ],
  },
  {
    name: "Recharge crédit Orange",
    description: "Cartes de 2 000 à 20 000 Ar.",
    category: "Mobile Money & Crédit",
    unit: "piece",
    packaging: [
      { name: "Paquet de 10 cartes", type: "paquet", qty: 10 },
      { name: "Carton de 100 cartes", type: "carton", qty: 10, parent: "Paquet de 10 cartes" },
    ],
  },
  {
    name: "Recharge crédit Airtel",
    description: "Cartes de 2 000 à 20 000 Ar.",
    category: "Mobile Money & Crédit",
    unit: "piece",
    packaging: [
      { name: "Paquet de 10 cartes", type: "paquet", qty: 10 },
      { name: "Carton de 100 cartes", type: "carton", qty: 10, parent: "Paquet de 10 cartes" },
    ],
  },
  {
    name: "Transfert MVola",
    description: "Envoi et retrait d'argent, frais selon le montant.",
    category: "Mobile Money & Crédit",
    unit: "forfait",
    packaging: [],
  },
  {
    name: "Transfert Orange Money",
    description: "Envoi et retrait d'argent, frais selon le montant.",
    category: "Mobile Money & Crédit",
    unit: "forfait",
    packaging: [],
  },
  {
    name: "Transfert Airtel Money",
    description: "Envoi et retrait d'argent, frais selon le montant.",
    category: "Mobile Money & Crédit",
    unit: "forfait",
    packaging: [],
  },
  {
    name: "Paiement facture JIRAMA",
    description: "Règlement de facture d'électricité et d'eau.",
    category: "Mobile Money & Crédit",
    unit: "forfait",
    packaging: [],
  },
  {
    name: "Paiement facture Telma",
    description: "Règlement de facture téléphone et internet.",
    category: "Mobile Money & Crédit",
    unit: "forfait",
    packaging: [],
  },

  // Formation & Assistance
  {
    name: "Formation initiation informatique",
    description: "Bureautique de base, 20 000 Ar/heure (tarif indicatif).",
    category: "Formation & Assistance",
    unit: "h",
    packaging: [
      { name: "Forfait 10 heures", type: "forfait", qty: 10 },
      { name: "Forfait 20 heures", type: "forfait", qty: 20 },
    ],
  },
  {
    name: "Formation pack Office",
    description: "Word, Excel et PowerPoint, 25 000 Ar/heure (tarif indicatif).",
    category: "Formation & Assistance",
    unit: "h",
    packaging: [{ name: "Forfait 10 heures", type: "forfait", qty: 10 }],
  },
  {
    name: "Assistance dépannage PC",
    description: "Diagnostic et réparation, 30 000 Ar/heure (tarif indicatif).",
    category: "Formation & Assistance",
    unit: "h",
    packaging: [{ name: "Forfait 2 heures", type: "forfait", qty: 2 }],
  },
  {
    name: "Installation de logiciel",
    description: "Antivirus, Office, pilotes, 10 000 Ar (tarif indicatif).",
    category: "Formation & Assistance",
    unit: "forfait",
    packaging: [],
  },
  {
    name: "Récupération de données",
    description: "À partir de 50 000 Ar selon le support.",
    category: "Formation & Assistance",
    unit: "forfait",
    packaging: [],
  },
  {
    name: "Location salle de réunion",
    description: "50 000 Ar/jour, projecteur inclus (tarif indicatif).",
    category: "Formation & Assistance",
    unit: "jour",
    packaging: [],
  },

  // Ordinateurs & Périphériques
  {
    name: "Clé USB 32 Go",
    description: "35 000 Ar (tarif indicatif).",
    category: "Ordinateurs & Périphériques",
    unit: "piece",
    packaging: [
      { name: "Blister de 5", type: "blister", qty: 5 },
      { name: "Carton de 50", type: "carton", qty: 10, parent: "Blister de 5" },
    ],
  },
  {
    name: "Clé USB 64 Go",
    description: "55 000 Ar (tarif indicatif).",
    category: "Ordinateurs & Périphériques",
    unit: "piece",
    packaging: [
      { name: "Blister de 5", type: "blister", qty: 5 },
      { name: "Carton de 50", type: "carton", qty: 10, parent: "Blister de 5" },
    ],
  },
  {
    name: "Carte mémoire microSD 32 Go",
    description: "40 000 Ar (tarif indicatif).",
    category: "Ordinateurs & Périphériques",
    unit: "piece",
    packaging: [
      { name: "Blister de 5", type: "blister", qty: 5 },
      { name: "Carton de 50", type: "carton", qty: 10, parent: "Blister de 5" },
    ],
  },
  {
    name: "Souris USB",
    description: "15 000 Ar (tarif indicatif).",
    category: "Ordinateurs & Périphériques",
    unit: "piece",
    packaging: [
      { name: "Boîte de 10", type: "boite", qty: 10 },
      { name: "Carton de 100", type: "carton", qty: 10, parent: "Boîte de 10" },
    ],
  },
  {
    name: "Clavier USB",
    description: "35 000 Ar (tarif indicatif).",
    category: "Ordinateurs & Périphériques",
    unit: "piece",
    packaging: [{ name: "Carton de 20", type: "carton", qty: 20 }],
  },
  {
    name: "Casque audio filaire",
    description: "20 000 Ar (tarif indicatif).",
    category: "Ordinateurs & Périphériques",
    unit: "piece",
    packaging: [{ name: "Carton de 20", type: "carton", qty: 20 }],
  },
  {
    name: "Câble USB-C",
    description: "10 000 Ar (tarif indicatif).",
    category: "Ordinateurs & Périphériques",
    unit: "piece",
    packaging: [
      { name: "Sachet de 10", type: "sachet", qty: 10 },
      { name: "Carton de 200", type: "carton", qty: 20, parent: "Sachet de 10" },
    ],
  },
  {
    name: "Chargeur USB 2 ports",
    description: "25 000 Ar (tarif indicatif).",
    category: "Ordinateurs & Périphériques",
    unit: "piece",
    packaging: [
      { name: "Boîte de 10", type: "boite", qty: 10 },
      { name: "Carton de 100", type: "carton", qty: 10, parent: "Boîte de 10" },
    ],
  },
  {
    name: "Webcam HD",
    description: "60 000 Ar (tarif indicatif).",
    category: "Ordinateurs & Périphériques",
    unit: "piece",
    packaging: [
      { name: "Boîte de 10", type: "boite", qty: 10 },
      { name: "Carton de 50", type: "carton", qty: 5, parent: "Boîte de 10" },
    ],
  },
  {
    name: "Hub USB 4 ports",
    description: "30 000 Ar (tarif indicatif).",
    category: "Ordinateurs & Périphériques",
    unit: "piece",
    packaging: [{ name: "Boîte de 10", type: "boite", qty: 10 }],
  },
  {
    name: "Tapis de souris",
    description: "5 000 Ar (tarif indicatif).",
    category: "Ordinateurs & Périphériques",
    unit: "piece",
    packaging: [
      { name: "Sachet de 10", type: "sachet", qty: 10 },
      { name: "Carton de 100", type: "carton", qty: 10, parent: "Sachet de 10" },
    ],
  },

  // Stockage & Accessoires
  {
    name: "Carte SIM Telma",
    description: "5 000 Ar, activation incluse.",
    category: "Stockage & Accessoires",
    unit: "piece",
    packaging: [
      { name: "Paquet de 10", type: "paquet", qty: 10 },
      { name: "Carton de 100", type: "carton", qty: 10, parent: "Paquet de 10" },
    ],
  },
  {
    name: "Carte SIM Orange",
    description: "5 000 Ar, activation incluse.",
    category: "Stockage & Accessoires",
    unit: "piece",
    packaging: [
      { name: "Paquet de 10", type: "paquet", qty: 10 },
      { name: "Carton de 100", type: "carton", qty: 10, parent: "Paquet de 10" },
    ],
  },
  {
    name: "Carte SIM Airtel",
    description: "5 000 Ar, activation incluse.",
    category: "Stockage & Accessoires",
    unit: "piece",
    packaging: [
      { name: "Paquet de 10", type: "paquet", qty: 10 },
      { name: "Carton de 100", type: "carton", qty: 10, parent: "Paquet de 10" },
    ],
  },
  {
    name: "Adaptateur USB-C vers USB-A",
    description: "12 000 Ar (tarif indicatif).",
    category: "Stockage & Accessoires",
    unit: "piece",
    packaging: [{ name: "Sachet de 10", type: "sachet", qty: 10 }],
  },
  {
    name: "Support téléphone",
    description: "8 000 Ar (tarif indicatif).",
    category: "Stockage & Accessoires",
    unit: "piece",
    packaging: [
      { name: "Sachet de 10", type: "sachet", qty: 10 },
      { name: "Carton de 100", type: "carton", qty: 10, parent: "Sachet de 10" },
    ],
  },
  {
    name: "Batterie externe 10 000 mAh",
    description: "70 000 Ar (tarif indicatif).",
    category: "Stockage & Accessoires",
    unit: "piece",
    packaging: [
      { name: "Boîte de 10", type: "boite", qty: 10 },
      { name: "Carton de 50", type: "carton", qty: 5, parent: "Boîte de 10" },
    ],
  },
  {
    name: "Écouteurs filaires",
    description: "8 000 Ar (tarif indicatif).",
    category: "Stockage & Accessoires",
    unit: "piece",
    packaging: [
      { name: "Sachet de 10", type: "sachet", qty: 10 },
      { name: "Carton de 200", type: "carton", qty: 20, parent: "Sachet de 10" },
    ],
  },

  // Papier & Impression
  {
    name: "Papier A4 80 g",
    description: "Feuille blanche, 25 000 Ar la rame (tarif indicatif).",
    category: "Papier & Impression",
    unit: "piece",
    packaging: [
      { name: "Rame de 500 feuilles", type: "rame", qty: 500 },
      { name: "Carton de 5 rames", type: "carton", qty: 5, parent: "Rame de 500 feuilles" },
    ],
  },
  {
    name: "Papier A3 80 g",
    description: "45 000 Ar la rame (tarif indicatif).",
    category: "Papier & Impression",
    unit: "piece",
    packaging: [
      { name: "Rame de 500 feuilles", type: "rame", qty: 500 },
      { name: "Carton de 5 rames", type: "carton", qty: 5, parent: "Rame de 500 feuilles" },
    ],
  },
  {
    name: "Papier photo A4",
    description: "Feuille glacée, 500 Ar (tarif indicatif).",
    category: "Papier & Impression",
    unit: "piece",
    packaging: [
      { name: "Paquet de 20", type: "paquet", qty: 20 },
      { name: "Boîte de 100", type: "boite", qty: 5, parent: "Paquet de 20" },
    ],
  },
  {
    name: "Rouleau papier thermique 80 mm",
    description: "Pour imprimante de tickets.",
    category: "Papier & Impression",
    unit: "piece",
    packaging: [
      { name: "Boîte de 10", type: "boite", qty: 10 },
      { name: "Carton de 50", type: "carton", qty: 5, parent: "Boîte de 10" },
    ],
  },
  {
    name: "Encre noire Epson 003",
    description: "Flacon de 65 ml.",
    category: "Papier & Impression",
    unit: "piece",
    packaging: [{ name: "Boîte de 12", type: "boite", qty: 12 }],
  },
  {
    name: "Encre couleur Epson 003",
    description: "Flacon de 65 ml, cyan, magenta ou jaune.",
    category: "Papier & Impression",
    unit: "piece",
    packaging: [{ name: "Boîte de 12", type: "boite", qty: 12 }],
  },
  {
    name: "Papier carbone A4",
    description: "Feuille carbone noire.",
    category: "Papier & Impression",
    unit: "piece",
    packaging: [{ name: "Paquet de 100", type: "paquet", qty: 100 }],
  },

  // Cartouches & Toners
  {
    name: "Cartouche HP 680 noire",
    description: "Compatible DeskJet Ink Advantage.",
    category: "Cartouches & Toners",
    unit: "piece",
    packaging: [
      { name: "Boîte de 10", type: "boite", qty: 10 },
      { name: "Carton de 100", type: "carton", qty: 10, parent: "Boîte de 10" },
    ],
  },
  {
    name: "Cartouche HP 680 couleur",
    description: "Compatible DeskJet Ink Advantage.",
    category: "Cartouches & Toners",
    unit: "piece",
    packaging: [
      { name: "Boîte de 10", type: "boite", qty: 10 },
      { name: "Carton de 100", type: "carton", qty: 10, parent: "Boîte de 10" },
    ],
  },
  {
    name: "Toner Samsung MLT-D101S",
    description: "Compatible SCX-3400.",
    category: "Cartouches & Toners",
    unit: "piece",
    packaging: [
      { name: "Boîte de 5", type: "boite", qty: 5 },
      { name: "Carton de 20", type: "carton", qty: 4, parent: "Boîte de 5" },
    ],
  },
  {
    name: "Toner Canon 725",
    description: "Compatible LBP6000.",
    category: "Cartouches & Toners",
    unit: "piece",
    packaging: [
      { name: "Boîte de 5", type: "boite", qty: 5 },
      { name: "Carton de 20", type: "carton", qty: 4, parent: "Boîte de 5" },
    ],
  },

  // Papeterie
  {
    name: "Cahier 96 pages",
    description: "Grand format, couverture souple.",
    category: "Papeterie",
    unit: "piece",
    packaging: [
      { name: "Paquet de 10", type: "paquet", qty: 10 },
      { name: "Carton de 100", type: "carton", qty: 10, parent: "Paquet de 10" },
    ],
  },
  {
    name: "Cahier 200 pages",
    description: "Relié, papier 70 g.",
    category: "Papeterie",
    unit: "piece",
    packaging: [
      { name: "Paquet de 10", type: "paquet", qty: 10 },
      { name: "Carton de 100", type: "carton", qty: 10, parent: "Paquet de 10" },
    ],
  },
  {
    name: "Stylo Bic bleu",
    description: "Pointe moyenne.",
    category: "Papeterie",
    unit: "piece",
    packaging: [
      { name: "Paquet de 12", type: "paquet", qty: 12 },
      { name: "Boîte de 144", type: "boite", qty: 12, parent: "Paquet de 12" },
    ],
  },
  {
    name: "Crayon à papier",
    description: "HB avec gomme.",
    category: "Papeterie",
    unit: "piece",
    packaging: [
      { name: "Paquet de 12", type: "paquet", qty: 12 },
      { name: "Boîte de 144", type: "boite", qty: 12, parent: "Paquet de 12" },
    ],
  },
  {
    name: "Marqueur permanent",
    description: "Noir, pointe fine.",
    category: "Papeterie",
    unit: "piece",
    packaging: [
      { name: "Paquet de 10", type: "paquet", qty: 10 },
      { name: "Boîte de 100", type: "boite", qty: 10, parent: "Paquet de 10" },
    ],
  },
  {
    name: "Surligneur fluo",
    description: "Jaune, vert ou rose.",
    category: "Papeterie",
    unit: "piece",
    packaging: [
      { name: "Paquet de 12", type: "paquet", qty: 12 },
      { name: "Boîte de 144", type: "boite", qty: 12, parent: "Paquet de 12" },
    ],
  },
  {
    name: "Chemise cartonnée",
    description: "À élastique, format A4.",
    category: "Papeterie",
    unit: "piece",
    packaging: [
      { name: "Paquet de 10", type: "paquet", qty: 10 },
      { name: "Carton de 100", type: "carton", qty: 10, parent: "Paquet de 10" },
    ],
  },
  {
    name: "Agrafeuse",
    description: "Métal, agrafes 24/6.",
    category: "Papeterie",
    unit: "piece",
    packaging: [
      { name: "Boîte de 10", type: "boite", qty: 10 },
      { name: "Carton de 100", type: "carton", qty: 10, parent: "Boîte de 10" },
    ],
  },
  {
    name: "Agrafes 24/6",
    description: "Boîte de 1 000 agrafes.",
    category: "Papeterie",
    unit: "piece",
    packaging: [
      { name: "Paquet de 10 boîtes", type: "paquet", qty: 10 },
      { name: "Carton de 100 boîtes", type: "carton", qty: 10, parent: "Paquet de 10 boîtes" },
    ],
  },
  {
    name: "Perforateur",
    description: "2 trous, capacité 20 feuilles.",
    category: "Papeterie",
    unit: "piece",
    packaging: [{ name: "Boîte de 10", type: "boite", qty: 10 }],
  },
  {
    name: "Ruban adhésif",
    description: "18 mm × 30 m.",
    category: "Papeterie",
    unit: "piece",
    packaging: [
      { name: "Paquet de 12", type: "paquet", qty: 12 },
      { name: "Carton de 144", type: "carton", qty: 12, parent: "Paquet de 12" },
    ],
  },
  {
    name: "Colle universelle",
    description: "Flacon de 125 ml.",
    category: "Papeterie",
    unit: "piece",
    packaging: [{ name: "Boîte de 12", type: "boite", qty: 12 }],
  },

  // Téléphonie
  {
    name: "Téléphone basique Telma",
    description: "Touches larges, autonomie 7 jours.",
    category: "Téléphonie",
    unit: "piece",
    packaging: [{ name: "Carton de 20", type: "carton", qty: 20 }],
  },
  {
    name: "Smartphone Android 32 Go",
    description: "Écran 6,5 pouces, 4G, double SIM.",
    category: "Téléphonie",
    unit: "piece",
    packaging: [{ name: "Carton de 10", type: "carton", qty: 10 }],
  },
  {
    name: "Étui de protection smartphone",
    description: "Silicone souple, tailles universelles.",
    category: "Téléphonie",
    unit: "piece",
    packaging: [
      { name: "Sachet de 10", type: "sachet", qty: 10 },
      { name: "Carton de 100", type: "carton", qty: 10, parent: "Sachet de 10" },
    ],
  },
  {
    name: "Film protecteur écran",
    description: "Verre trempé, format universel.",
    category: "Téléphonie",
    unit: "piece",
    packaging: [
      { name: "Sachet de 10", type: "sachet", qty: 10 },
      { name: "Carton de 200", type: "carton", qty: 20, parent: "Sachet de 10" },
    ],
  },

  // Snacks & Boissons
  {
    name: "Eau minérale 1,5 L",
    description: "Eau Vive ou équivalent, 2 500 Ar (tarif indicatif).",
    category: "Snacks & Boissons",
    unit: "piece",
    packaging: [
      { name: "Pack de 6", type: "pack", qty: 6 },
      { name: "Carton de 24", type: "carton", qty: 4, parent: "Pack de 6" },
    ],
  },
  {
    name: "Eau minérale 50 cl",
    description: "Cristal ou équivalent.",
    category: "Snacks & Boissons",
    unit: "piece",
    packaging: [
      { name: "Pack de 12", type: "pack", qty: 12 },
      { name: "Carton de 24", type: "carton", qty: 2, parent: "Pack de 12" },
    ],
  },
  {
    name: "Soda 33 cl",
    description: "Coca-Cola, Fanta ou Sprite.",
    category: "Snacks & Boissons",
    unit: "piece",
    packaging: [
      { name: "Pack de 6", type: "pack", qty: 6 },
      { name: "Carton de 24", type: "carton", qty: 4, parent: "Pack de 6" },
    ],
  },
  {
    name: "Jus local 1 L",
    description: "Jus de fruits frais du jour.",
    category: "Snacks & Boissons",
    unit: "piece",
    packaging: [
      { name: "Pack de 6", type: "pack", qty: 6 },
      { name: "Carton de 12", type: "carton", qty: 2, parent: "Pack de 6" },
    ],
  },
  {
    name: "Café moulu 250 g",
    description: "Arabica local.",
    category: "Snacks & Boissons",
    unit: "piece",
    packaging: [{ name: "Carton de 20", type: "carton", qty: 20 }],
  },
  {
    name: "Sucre 1 kg",
    description: "Sucre blanc en sachet.",
    category: "Snacks & Boissons",
    unit: "piece",
    packaging: [{ name: "Sac de 10", type: "sac", qty: 10 }],
  },
  {
    name: "Chips 100 g",
    description: "Saveur nature ou épicée.",
    category: "Snacks & Boissons",
    unit: "piece",
    packaging: [{ name: "Carton de 24", type: "carton", qty: 24 }],
  },
  {
    name: "Biscuits",
    description: "Paquet individuel.",
    category: "Snacks & Boissons",
    unit: "piece",
    packaging: [{ name: "Carton de 30", type: "carton", qty: 30 }],
  },
  {
    name: "Bonbons",
    description: "Sachet assorti.",
    category: "Snacks & Boissons",
    unit: "piece",
    packaging: [{ name: "Boîte de 50", type: "boite", qty: 50 }],
  },
  {
    name: "Sambos",
    description: "Chaud, à la viande ou aux légumes.",
    category: "Snacks & Boissons",
    unit: "piece",
    packaging: [
      { name: "Paquet de 10", type: "paquet", qty: 10 },
      { name: "Plateau de 50", type: "plateau", qty: 5, parent: "Paquet de 10" },
    ],
  },
];

// --- Insertion ---------------------------------------------------------------

const unitIdByCode = new Map(
  db.prepare("SELECT id, code FROM units").all().map((row) => [row.code, row.id]),
);
const packagingIdByCode = new Map(
  db.prepare("SELECT id, code FROM packaging").all().map((row) => [row.code, row.id]),
);
const articleIdByName = new Map(
  db.prepare("SELECT id, name FROM articles").all().map((row) => [row.name, row.id]),
);

const serviceCategories = new Set([
  "Internet & Bureautique",
  "Impression & Reprographie",
  "Formation & Assistance",
]);
const serviceNames = new Set([
  "Transfert MVola",
  "Transfert Orange Money",
  "Transfert Airtel Money",
  "Paiement facture JIRAMA",
  "Paiement facture Telma",
]);

const insertArticle = db.prepare(
  `INSERT INTO articles (kind, stockable, unit_price, min_stock, name, description, category_id, unit_id)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
);
const insertLevel = db.prepare(
  `INSERT INTO article_packaging
     (article_id, packaging_id, name, parent_id, quantity_per_parent, base_unit_factor)
   VALUES (?, ?, ?, ?, ?, ?)`,
);

let articlesInserted = 0;
let articlesSkipped = 0;
let levelsInserted = 0;
const seenNames = new Set();

db.exec("BEGIN");
try {
  if (reset) {
    db.exec("DELETE FROM article_packaging");
    db.exec("DELETE FROM articles");
    const deleteCategory = db.prepare("DELETE FROM article_categories WHERE name = ?");
    for (const category of categories) deleteCategory.run(category.name);
    categoryIdByName.clear();
  }

  for (const category of categories) {
    if (categoryIdByName.has(category.name)) continue;
    const parentId = category.parent ? categoryIdByName.get(category.parent) : null;
    if (category.parent && !parentId) {
      throw new Error(`Catégorie parente introuvable : ${category.parent}`);
    }
    const info = insertCategory.run(category.name, parentId, category.description);
    categoryIdByName.set(category.name, Number(info.lastInsertRowid));
  }

  for (const article of catalog) {
    if (seenNames.has(article.name)) {
      throw new Error(`Article dupliqué dans le catalogue : ${article.name}`);
    }
    seenNames.add(article.name);

    const categoryId = categoryIdByName.get(article.category);
    if (!categoryId) throw new Error(`Catégorie inconnue : ${article.category}`);

    const unitId = unitIdByCode.get(article.unit);
    if (!unitId) throw new Error(`Unité inconnue : ${article.unit}`);

    if (!reset && articleIdByName.has(article.name)) {
      articlesSkipped += 1;
      continue;
    }

    const kind =
      serviceCategories.has(article.category) || serviceNames.has(article.name)
        ? "service"
        : "product";
    const stockable = kind === "product" ? 1 : 0;
    // Le tarif indicatif est repris de la description pour le catalogue de démo.
    const priceMatch = article.description?.match(/(\d[\d\s]*)\s*Ar/i);
    const unitPrice = priceMatch ? Number(priceMatch[1].replace(/\s/g, "")) : 0;
    const minStock = kind === "product" ? 5 : 0;
    const info = insertArticle.run(
      kind,
      stockable,
      unitPrice,
      minStock,
      article.name,
      article.description,
      categoryId,
      unitId,
    );
    const articleId = Number(info.lastInsertRowid);
    articleIdByName.set(article.name, articleId);
    articlesInserted += 1;

    // Les niveaux sont ordonnés parent avant enfant.
    const levelIds = new Map();
    const levelFactors = new Map();

    for (const level of article.packaging) {
      const packagingId = packagingIdByCode.get(level.type);
      if (!packagingId) throw new Error(`Type de conditionnement inconnu : ${level.type}`);

      let parentId = null;
      let parentFactor = 1;
      if (level.parent) {
        parentId = levelIds.get(level.parent);
        parentFactor = levelFactors.get(level.parent);
        if (!parentId || !parentFactor) {
          throw new Error(
            `Parent « ${level.parent} » introuvable pour ${article.name} / ${level.name}`,
          );
        }
      }

      const factor = level.qty * parentFactor;
      const levelInfo = insertLevel.run(
        articleId,
        packagingId,
        level.name,
        parentId,
        level.qty,
        factor,
      );
      levelIds.set(level.name, Number(levelInfo.lastInsertRowid));
      levelFactors.set(level.name, factor);
      levelsInserted += 1;
    }
  }

  db.exec("COMMIT");
} catch (error) {
  db.exec("ROLLBACK");
  throw error;
}

db.close();

console.log("Catalogue cybercafé — Madagascar");
console.log(`  articles ajoutés      : ${articlesInserted}`);
console.log(`  articles déjà présents: ${articlesSkipped}`);
console.log(`  niveaux de conditionnement : ${levelsInserted}`);
console.log(`  base : ${join(dataDir, "novachrono.db")}`);
