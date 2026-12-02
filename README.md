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
lignes. Chaque article porte un prix unitaire de vente en Ariary, un seuil
minimum et une case **Suivi stock**. Aucune donnée n'est ajoutée automatiquement :
la base démarre vide. L'interface s'adapte à la taille de la fenêtre ; les
tableaux larges défilent horizontalement avec l'ID et les actions maintenus
visibles. La fenêtre ne descend pas sous 600 × 600 px. Le parent d'un niveau est
limité à l'article courant et exclut le niveau lui-même ainsi que ses
descendants : les cycles sont impossibles.

## Consommations par service

La page **Consommations** associe à un article ou service les articles qu'il
consomme, avec une quantité par service. Exemple : `Impression → 1 Papier`,
`Reliure → 2 Couvertures + 1 Spirale`.

Ces lignes décrivent la nomenclature du service. Elles ne créent pas encore de
mouvement de stock : il n'existe pas de stock réel ni de vente dans l'application.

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
