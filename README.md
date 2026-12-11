# RESTO-1

Logiciel de gestion de restaurant : ventes, achats et dépenses, caisse journalière, versements hebdomadaires, rapports et tableaux de bord — utilisable en ligne et hors ligne, sur téléphone, tablette et ordinateur (application web installable).

Construit sur les bonnes pratiques de [TSENA-1](https://github.com/ralinaivo-spec/TSENA-1) (base locale, synchronisation, sauvegardes, impression), sans modifier TSENA-1.

- **Application en ligne : https://ralinaivo-spec.github.io/RESTO-1/**
- Architecture et plan validés : document « RESTO-1 — Phase 1 : diagnostic, architecture et plan »

## Avancement

| Phase | Contenu | État |
|---|---|---|
| 1 | Analyse de TSENA-1, architecture, plan | ✅ validée |
| 2 | Interface, installation, premier lancement, connexion, paramètres de l'entreprise | ✅ validée |
| 3 | Utilisateurs, rôles et permissions, importation CSV / Excel, journaux | ✅ en ligne |
| 4 | Menus et menu du jour | ✅ en ligne |
| 5 | Ventes et tickets de caisse (caisse tactile, tickets 58/80 mm, annulation autorisée) | ✅ en ligne |
| 6 | Achats, dépenses, recettes diverses, catégories personnalisables | ✅ en ligne |
| 7 | Caisse journalière (clôture, réouverture) et versements hebdomadaires (lundi → dimanche) | ✅ en ligne |
| 8 | Rapports jour / semaine / mois / année (PDF, CSV) et tableaux de bord par rôle | ✅ en ligne |
| 9 | Synchronisation en ligne (Supabase) : plusieurs appareils, hors ligne puis envoi automatique | ✅ en ligne |
| 10 | Sauvegardes (fichier vérifié, copie du jour sur l’appareil et dans le cloud), restauration, transfert, remises à zéro protégées | ✅ en ligne |
| 11 | Tests complets (calculs + navigateur, 2 appareils, une année de données, mise à jour) et mise en service | ✅ en ligne |

## Premier lancement

Il n'existe **aucun mot de passe par défaut**. À la première ouverture, un assistant crée le compte Super Administrateur avec le mot de passe choisi, puis affiche un **code de récupération** à garder en lieu sûr (il permet de remplacer un mot de passe oublié).

## Technique

- React 19 + TypeScript, construit avec esbuild (`npm run build` → `dist/`).
- Données locales dans IndexedDB, écriture durable (`src/lib/db.ts`), boîte d'envoi, fusion champ par champ (`src/lib/merge.ts`, repris de TSENA-1).
- Synchronisation (`src/lib/sync.ts`) avec un projet Supabase : table `records` (la version la plus récente gagne), accès réservé aux comptes listés dans `members` (schéma : `supabase/schema.sql`).
- Service worker (`src/sw.js`) : fonctionnement hors ligne.
- Mots de passe et codes hachés (PBKDF2-SHA256, `src/lib/crypto.ts`), jamais stockés en clair.
- Droits : 13 modules × 7 actions (consulter, ajouter, modifier, supprimer, valider, imprimer, exporter), 4 rôles de départ (`src/lib/permissions.ts`).
- Montants en nombres entiers d'Ariary (`src/lib/format.ts`).
- Mise en ligne automatique sur GitHub Pages à chaque modification de `main` (`.github/workflows/deploy.yml`).

## Tests

```
npm install
npm test          # vérification des types + tests de calcul + construction + tests dans un navigateur
```

Les tests navigateur utilisent Playwright et Chromium (`PLAYWRIGHT` et `CHROME` permettent d'indiquer leur emplacement).

## Design, photos et crédits

- Style « bordeaux et crème » : titres manuscrits en police **Dancing Script** (licence SIL Open Font License 1.1, `src/fonts/OFL-dancing-script.txt`), incluse dans l'application pour fonctionner hors ligne.
- Photos des plats : chaque menu peut recevoir une photo prise sur place (Menus et prix → Modifier → Photo), réduite automatiquement (WebP, environ 5 à 20 Ko) et partagée entre les appareils.
- Photos d'illustration fournies avec l'application : `public/photos/<plat>.webp` (vary-henakisoa, ravitoto, akoho-voanio, romazava, tilapia, mofo-gasy, nem, sambos, jus), reconnues d'après le nom du menu. Uniquement des photos libres de droits ; leurs crédits sont listés ci-dessous.

### Crédits des photos

**Écrans d'entrée (connexion, écran verrouillé, premier lancement…)** : visuels fournis par le restaurant (ses propres affiches : Henakisoa sy ravitoto, Vorona sy henakisoa, Tilapia sauce, Saosisy vao mafana, Côtelette, Jus naturel / Nem / Sambos / Frite), recadrés sur les plats sans le texte des affiches et convertis en WebP (`public/photos/restaurant/`).

**Accueil, caisse, Menus et prix** :

Photos de plats malgaches provenant de Wikimedia Commons, recadrées, réduites et converties en WebP pour RESTO-1 (dossier `public/photos/`). Le bandeau de l'écran de connexion (`bandeau-akoho-voanio.webp`) est tiré de la photo « Akoho sy voanio ». Les photos sous licence CC BY-SA sont redistribuées sous la même licence. Les mêmes crédits sont affichés dans l'application : **Mon compte → À propos → Crédits photos** (et lien « Crédits photos » sur l'écran de connexion).

| Fichier | Auteur | Licence | Source |
|---|---|---|---|
| ravitoto.webp | lovarakotomalala | CC BY 2.0 | [File:Ravitoto.jpg](https://commons.wikimedia.org/wiki/File:Ravitoto.jpg) |
| tsaramaso-henakisoa.webp | Andriaherinosy Mendrika | CC BY-SA 4.0 | [File:Tsaramaso_sy_henakisoa.jpg](https://commons.wikimedia.org/wiki/File:Tsaramaso_sy_henakisoa.jpg) |
| trondro-voanio.webp | Chirocca77 | CC0 | [File:Poisson_au_coco,_accompagné_du_riz_à_Majunga.jpg](https://commons.wikimedia.org/wiki/File:Poisson_au_coco,_accompagné_du_riz_à_Majunga.jpg) |
| mokary.webp | Andria2 | CC BY-SA 4.0 | [File:Mokary_vary.jpg](https://commons.wikimedia.org/wiki/File:Mokary_vary.jpg) |
| nem.webp | Mammysou17 | CC0 | [File:Plat_de_nems.jpg](https://commons.wikimedia.org/wiki/File:Plat_de_nems.jpg) |
| jus-naturel.webp | Bluerose25 | CC BY-SA 4.0 | [File:Jus_de_fruit-bluerose25-Mada.jpg](https://commons.wikimedia.org/wiki/File:Jus_de_fruit-bluerose25-Mada.jpg) |
| voanjobory-henakisoa.webp | Lemurbaby (English Wikipedia) | CC BY 3.0 | [File:Voanjobory_Bambara_Groundnut_Madagascar.jpg](https://commons.wikimedia.org/wiki/File:Voanjobory_Bambara_Groundnut_Madagascar.jpg) |
| akoho-voanio.webp, bandeau-akoho-voanio.webp | Chirocca77 | CC0 | [File:Poulet_au_coco.jpg](https://commons.wikimedia.org/wiki/File:Poulet_au_coco.jpg) |
| vary-sy-henakisoa.webp | Bienvenue Fidèle | CC BY-SA 4.0 | [File:Sakafo_Malagasy_Vary_sy_Laoka.jpg](https://commons.wikimedia.org/wiki/File:Sakafo_Malagasy_Vary_sy_Laoka.jpg) |
| sambos.webp | Ayshamarjana | CC BY-SA 4.0 | [File:Samoosa.jpg](https://commons.wikimedia.org/wiki/File:Samoosa.jpg) |

Choix de la photo d'un plat : la photo prise par le restaurant (Menus et prix) ; sinon la photo fournie reconnue d'après le nom du plat (ravitoto, tsaramaso, voanjobory, akoho/poulet, trondro/poisson/tilapia, mokary/mofo, nem, sambos/samosa, jus, henakisoa/porc/côtelette…) ; sinon la photo par défaut du type (Boissons → jus, Snack → sambos, Vary sy laoka → vary sy henakisoa, Dessert/Goûter → mokary).

Police manuscrite : Dancing Script (Impallari Type), SIL Open Font License 1.1.
