# NovaChrono

Application desktop **Electron + Vite + React + TypeScript + SQLite**.

## Node

Node.js **>= 22.12** recommandé. Actuellement testé avec Node **26.x LTS**.

## Installer

```powershell
npm install
```

Aucun module SQLite natif : le projet utilise `node:sqlite`, intégré à Electron 45.

## Lancer

```powershell
npm run dev
```

## Interface

Le catalogue se recherche, se trie en cliquant sur un en-tête de colonne
(ascendant → descendant → aucun tri) et se parcourt par pages de 10, 25 ou 50
lignes. Chaque entrée porte un type **Produit** ou **Service**, un prix
unitaire de vente en Ariary et un seuil minimum de stock. L'interface s'adapte à
la taille de la fenêtre ; les tableaux larges défilent horizontalement avec
l'ID et les actions maintenus visibles. La fenêtre ne descend pas sous
600 × 600 px. Le parent d'un niveau est limité à l'article courant et exclut le
niveau lui-même ainsi que ses descendants : les cycles sont impossibles.

## Catalogue de démonstration

Un catalogue de cybercafé multiservice (Madagascar) peut être chargé dans la base :

```powershell
npm run seed
```

Le script est idempotent : il ajoute les articles manquants sans toucher aux
articles existants. Les tarifs indicatifs des descriptions alimentent le prix
unitaire ; le seuil de stock est fixé à 5 pour les produits. Pour repartir du
catalogue de démonstration :

```powershell
npm run seed:reset
```

`seed:reset` supprime tous les articles, leurs conditionnements et les catégories
du catalogue avant de les recréer. Les autres catégories sont conservées.

## Vider la base

```powershell
npm run db:clear
```

Une sauvegarde `novachrono-<date>.db` est créée dans
`%APPDATA%\NovaChrono\data\backups` avant la suppression. Toutes les tables sont
vidées, y compris les unités et les conditionnements. La base reste vide au
démarrage suivant.

## Build Windows

```powershell
npm run dist
```

La base SQLite est créée automatiquement dans le dossier utilisateur Electron :

```text
%APPDATA%\NovaChrono\data\novachrono.db
```
