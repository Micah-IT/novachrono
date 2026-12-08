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

Le logo NovaChrono (monogramme « N » et cadran) sert d'icône d'application et de
favicon ; les sources SVG sont dans `src/renderer/public/brand/`. Un clic sur le
logo, ou **Système > À propos**, ouvre l'écran d'information : version, rôle de
l'application et signature de l'auteur. Le PNG utilisé par Electron et
electron-builder se régénère avec `npm run brand:icon`.

## Comptes, rôles et permissions

Au premier démarrage, l'application ouvre l'écran de **création du compte
administrateur** (nom d'utilisateur, nom complet et mot de passe de 6 caractères
minimum). Ce compte reçoit le rôle **Administrateur**, qui possède toutes les
permissions et ne peut pas être supprimé.

Ensuite, la connexion se fait par nom d'utilisateur et mot de passe. Les mots de
passe sont stockés **hachés avec scrypt et un sel unique**, jamais en clair. La
session reste en mémoire du processus principal : fermer l'application
déconnecte.

- **Système > Utilisateurs** : créer, modifier, désactiver ou supprimer un
  compte, et lui attribuer un rôle.
- **Système > Rôles & permissions** : composer des rôles personnalisés.

Une permission se lit `module.action` : `view` pour consulter, `manage` pour
créer / modifier / supprimer. Accorder `manage` accorde automatiquement `view`.
Les modules sont : Tableau de bord, Rapports, Caisse, Ventes, Achats, Dépenses,
Tiers, Prix des lots, Stock, Inventaire, Catalogue, Références, Entreprise,
Journal d'audit, Sauvegardes, Utilisateurs et Rôles.

Rôles fournis au démarrage :

| Rôle           | Accès                                           |
| -------------- | ----------------------------------------------- |
| Administrateur | Toutes les permissions (rôle système protégé)   |
| Gestionnaire   | Tout sauf Utilisateurs, Rôles et Sauvegardes    |
| Caissier       | Ventes, Caisse, Dépenses, Tiers et consultation |
| Magasinier     | Stock, Inventaire, Achats et consultation       |

Garde-fous : un utilisateur ne peut ni désactiver ni supprimer son propre compte,
et il doit toujours rester au moins un compte actif capable de gérer les
utilisateurs. Les actions sensibles sont tracées dans le **Journal d'audit** avec
le nom de l'utilisateur connecté.

## Configuration entreprise

Le menu **Système > Entreprise** permet de renseigner les informations de
l'entreprise (nom, adresse, téléphone, e-mail, NIF, STAT, RCS). Ces informations
sont affichées dans l'en-tête des bons d'achat / bons de vente imprimés ou
exportés en PDF.

## Prix de vente et paiement immédiat

Le prix de vente d'un article se saisit dans le catalogue, en **prix unitaire de
base**. Chaque **conditionnement imbriqué** peut aussi porter son propre **prix
de vente** (ex. 1 carton). Dans une vente, choisir l'article puis le
conditionnement préremplit automatiquement le **PU vente** avec ce prix ; à
défaut, le prix de base est multiplié par le facteur du conditionnement. Le prix
reste modifiable ligne par ligne.

Le prix de vente est indépendant du coût des lots : deux lots reçus à des prix
différents n'ont aucune incidence sur le prix facturé, seul le coût FIFO valorise
le stock.

La page **Prix des lots** permet de donner à chaque lot (article + référence) un
**prix de vente par conditionnement** : par exemple `LOT-A · carton = 30 000 Ar`
et `LOT-A · paquet = 3 500 Ar`. Un prix vide laisse la main au prix du catalogue.
Ces prix ne modifient jamais le coût FIFO.

Dans une vente, choisir un lot préremplit le PU avec le prix de ce lot. Sans lot
choisi, la sortie suit le FIFO : si elle traverse plusieurs lots ayant des prix
différents, la ligne de vente est **automatiquement découpée par lot et par
prix**, une ligne par lot consommé, pour un total exact.

À la création d'une vente, la case **Encaisser maintenant** permet d'enregistrer
un paiement immédiat (total ou partiel, avec date et note). Laisser le montant
vide encaisse le total exact, y compris après découpage FIFO. La vente reste en
brouillon : il faut encore la **valider** pour sortir le stock. Les paiements
restent consultables depuis le bouton **Paiements**.

Un paiement est rattaché à la **journée de caisse de sa date d'encaissement** :
il ne peut être enregistré que sur la journée ouverte, et devient définitif dès
que cette journée est clôturée. Pour corriger une journée clôturée, passer un
**mouvement de caisse correctif** sur la journée ouverte plutôt que de supprimer
l'historique.

## Dépenses

La page **Dépenses** (groupe éponyme) enregistre les sorties d'exploitation :
date, catégorie, montant, mode de paiement (espèces, mobile money, virement,
chèque, autre), bénéficiaire, référence et note. Les catégories se gèrent
librement dans **Dépenses > Catégories de dépenses** ; une catégorie encore
utilisée ne peut pas être supprimée.

Une dépense réglée **en espèces** suit la règle de la caisse : elle doit être
datée de la journée ouverte et devient définitive dès que cette journée est
clôturée. Son montant est déduit du théorique de caisse et apparaît dans le
tableau de bord. Les autres modes de paiement n'impactent pas la caisse, mais
restent comptabilisés dans les totaux du jour et du mois.

## Consommations par service

La page **Consommations** associe à un article ou service les articles qu'il
consomme, avec une quantité par service. Exemple : `Impression → 1 Papier`,
`Reliure → 2 Couvertures + 1 Spirale`.

Chaque ligne exprime sa quantité soit dans l'**unité de base** de l'article
consommé, soit dans un de ses **conditionnements** (ramette, carton...). La
quantité est alors convertie en unité de base par `base_unit_factor`. Exemple :
`2 rames` de 500 feuilles = `1000` feuilles.

Règles appliquées :

- l'article consommé doit être **suivi en stock** ;
- une même paire service/article ne peut apparaître qu'une fois (choisir son
  conditionnement) ;
- les cycles `A → B → A` sont refusés ;
- supprimer un article utilisé par une consommation supprime les lignes liées.

Ces lignes décrivent la recette du service. Elles sont utilisées par l'action
**Exécuter un service** de la page Stock pour sortir les composants.

## Stock FIFO

La page **Stock** gère un stock FIFO par **emplacement** (magasin, atelier,
dépôt...). Les emplacements se créent dans la page **Emplacements**.

Chaque opération écrit un mouvement dans `stock_movements`, avec une date
modifiable (par défaut maintenant) qui pilote l'ordre FIFO :

- **Entrée** : quantité et **coût unitaire** saisis dans l'unité choisie
  (unité de base ou conditionnement). Le coût total et le coût par unité de base
  sont calculés, puis une couche FIFO est créée. Exemple : `1 ramette` à
  `25 000 Ar/ramette` = `500 feuilles` à `50 Ar/feuille`. Une **référence** (lot)
  peut être saisie ou choisie parmi celles déjà utilisées pour l'article ; une
  même référence peut regrouper plusieurs entrées.
- **Sortie** : consomme les lots les plus anciens du même article et du même
  emplacement. Par défaut le FIFO prend le lot dont la première couche est la
  plus ancienne, puis ses couches dans l'ordre ; il est possible de forcer une
  référence précise (y compris le lot sans référence). Le coût réel de sortie
  est la somme des couches utilisées.
- **Transfert** : sort d'un emplacement et recrée des couches équivalentes dans
  l'autre, en conservant les coûts et les références. Un transfert peut déplacer
  plusieurs lots à la fois en indiquant une quantité par lot.
- **Exécuter un service** : applique la recette du service (consommations) à la
  quantité demandée, en une seule transaction. Chaque composant suit le FIFO par
  défaut, ou peut cibler un lot précis. Si un composant manque, **rien** n'est
  sorti.

Depuis l'onglet **Mouvements**, un mouvement peut être **modifié** (quantité,
conditionnement, coût d'entrée, date, référence, note) ou **supprimé**. Le
journal est alors rejoué dans l'ordre des dates et toutes les couches FIFO sont
recalculées. Un transfert est modifié ou supprimé avec ses deux lignes, un
service avec tous ses composants ; la quantité d'un service reste celle de sa
recette.

L'onglet **Lots** détaille chaque lot encore en stock par article, référence et
emplacement : date d'entrée, quantité disponible, prix unitaire et valeur, avec la
valeur totale affichée en pied de tableau. Si un même lot a été reçu à plusieurs
prix, il apparaît sur une ligne par prix au lieu d'être moyenné.

Le stock ne peut jamais devenir négatif : une sortie, un service ou une
modification/suppression qui rendrait le disponible négatif est refusé et rien
n'est changé. Les niveaux affichent la quantité en unité de base, la valeur FIFO
restante et une alerte lorsque le seuil minimum est atteint.

## Rapports de marge

**Rapports > Marges** calcule la marge brute réelle des ventes validées à partir
du coût FIFO effectivement sorti :

- **CA HT** : total de la ligne net de sa remise, moins sa part de la remise
  globale répartie au prorata du sous-total de la vente. La TVA n'est pas incluse.
- **Coût FIFO** : somme des couches consommées par chaque ligne de vente. Chaque
  mouvement de sortie est relié à sa ligne commerciale (`trade_line_id`), donc le
  coût reste exact même après un découpage automatique en plusieurs lots.
- **Marge** = CA HT − coût FIFO ; le **taux de marge** est la marge divisée par le
  CA HT.

Le rapport se filtre par période, client et emplacement, et se regroupe par
article, client, jour ou mois. Les totaux sont affichés en pied de tableau et le
résultat peut être exporté en CSV.

Les avoirs clients de la période sont signalés mais **non déduits** : leur coût
d'origine n'est pas conservé, les soustraire fausserait la marge. De même, une
vente antérieure au suivi des marges (sans coût FIFO lié) est isolée dans un
bandeau et comptée avec une marge nulle plutôt que d'être ignorée en silence. La
permission `reports.view` est accordée par défaut aux rôles Administrateur et
Gestionnaire.

## Sauvegarder / vider la base

```powershell
npm run db:backup
npm run db:clear
```

La sauvegarde manuelle et celle créée avant un vidage sont déposées dans
`%APPDATA%\novachrono\data\backups`. Une copie de sécurité est également faite
automatiquement avant toute migration du schéma. `db:clear` vide toutes les
tables, y compris les unités, les conditionnements, les comptes et les rôles ;
au démarrage suivant la base est vide et l'écran de création du premier
administrateur réapparaît.

## Migrations

Le schéma est versionné dans la table `schema_migrations`. Chaque migration est
appliquée une seule fois, dans une transaction. Une migration en attente
déclenche d'abord une sauvegarde `novachrono-pre-migration-<date>.db`.

## Tests

```powershell
npm test
```

Les tests couvrent la migration d'une ancienne base, l'idempotence, les
contraintes de consommation, le rollback en cas d'échec, la conversion des
conditionnements, les sorties FIFO par lot, les transferts mono- et multi-lots,
l'exécution atomique d'un service avec choix du lot par composant et la
modification/suppression des mouvements (recalcul FIFO, date personnalisée,
refus du stock négatif), les prix par lot et le découpage automatique d'une
vente FIFO multi-lots, ainsi que l'authentification (premier administrateur,
hachage, connexion, rôles par défaut, permissions et garde-fous). Ils couvrent
aussi les dépenses (catégories, validation, verrouillage de caisse et totaux du
tableau de bord), ainsi que les rapports de marge (coût FIFO multi-lots, remise
globale, regroupements, filtres, avoirs exclus et lignes sans coût signalées).

## Build Windows

```powershell
npm run dist
```

La base SQLite est créée automatiquement dans le dossier utilisateur Electron :

```text
%APPDATA%\novachrono\data\novachrono.db
```
