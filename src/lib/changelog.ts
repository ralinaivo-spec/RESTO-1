// Nouveautés de chaque version : affichées une fois après la mise à jour (bandeau « Logiciel mis à jour »,
// comme TSENA-1). La plus récente en premier.
export interface Release { version: string; date: string; items: string[] }

export const CHANGELOG: Release[] = [
  {
    version: '1.8.9', date: '2026-12-28', items: [
      'Versements et rapport WhatsApp de la semaine : nouvelle ligne « Total des dépenses de la semaine (Gérante + Administrateur) », somme exacte des deux totaux. Les lignes annulées ne comptent pas.',
      'Ce total est visible seulement par les personnes qui voient déjà toutes les dépenses. « À verser », le bénéfice et les données enregistrées ne changent pas.',
    ],
  },
  {
    version: '1.8.8', date: '2026-12-28', items: [
      'Le bénéfice compte maintenant les écarts de caisse des jours clôturés : « Bénéfice selon ventes saisies » + « Écarts de caisse (ventes non saisies / manques) » = « Bénéfice réel ». Un excédent s’ajoute, un manque se retire ; un jour pas encore clôturé n’a pas d’écart.',
      'Rapports (jour, semaine, mois, année, période libre), graphique, Accueil, Versements, rapport WhatsApp de la semaine, impressions et exports affichent le bénéfice réel. Le rapport journalier envoyé par l’administration montre aussi ces 3 lignes ; celui de la Gérante ne change pas.',
      'Résultat par menu : l’écart ne peut pas être attribué à un plat, il est sur sa propre ligne « Écarts de caisse (non répartis) ».',
      'Le calcul de « À verser » ne change pas, et aucune donnée enregistrée n’est modifiée. Une semaine déjà verrouillée sans les écarts porte une mention avec le chiffre enregistré.',
    ],
  },
  {
    version: '1.8.7', date: '2026-12-21', items: [
      'Achats et dépenses : les charges du mois (Loyer, Salaires, Électricité et eau, Téléphone et Internet, et toute catégorie « Du mois ») se saisissent avec un seul champ « Montant (Ar) », sans quantité, unité ni prix unitaire. Les noms des employés se notent dans la Description.',
      'Si l’imputation choisie passe à « Du mois », le formulaire montre le champ Montant ; si elle revient à « Du jour » ou « De la semaine », quantité, unité et prix unitaire reviennent (le montant est gardé).',
      'Dans les listes, la fiche, le rapport journalier et les exports, une charge du mois s’affiche avec son montant seul. Les calculs (répartition par jour, marge par plat, caisse, versements) ne changent pas, ni les charges déjà enregistrées.',
    ],
  },
  {
    version: '1.8.6', date: '2026-12-18', items: [
      'Rapport journalier WhatsApp et PDF : la partie Caisse montre toujours, même sans écart, les ventes encaissées, le solde théorique, l’argent compté, l’écart avec son signe (excédent ou manque) et la remarque.',
      'Nouvelle partie « Horaires » dans le rapport journalier et dans la Caisse du jour (administration) : ouverture de la caisse (première connexion sur un appareil du restaurant ou première opération de caisse), première vente, dernière vente et clôture, avec les noms. Calculée aussi pour les anciens jours, à partir des données déjà enregistrées, sans rien modifier.',
      'Juste après la clôture, la fenêtre d’envoi au patron rappelle les ventes encaissées, le solde théorique, l’argent compté, l’écart et la remarque.',
      'Avant chaque mise à jour, une copie complète des données est gardée sur l’appareil (Sauvegardes › « Avant la mise à jour … »).',
    ],
  },
  {
    version: '1.8.5', date: '2026-12-18', items: [
      'La Gérante peut ajouter des plats et fixer ou modifier leurs prix (Menus et prix). Ce sont les droits « Menus et prix › Ajouter » et « Modifier » de Utilisateurs › Rôles, donnés une seule fois au rôle Gérante ; l’administration peut les retirer. Supprimer un plat reste réservé à l’administration. Les Vendeurs et Serveurs ne reçoivent pas ce droit.',
      'Chaque ajout de plat et chaque changement de prix est noté au journal (qui, quand, ancien et nouveau prix). La fiche du plat montre son historique des prix.',
      'Les ventes et commandes déjà enregistrées gardent leur prix d’origine, même encaissées après le changement. Si le plat est au menu du jour, le nouveau prix peut y être appliqué tout de suite (pour les ventes à venir) ; « Reprendre le menu du … » propose le nouveau prix.',
    ],
  },
  {
    version: '1.8.4', date: '2026-12-16', items: [
      'Achats et dépenses par catégorie : chaque catégorie a un en-tête bien visible (pictogramme, nom en gras bordeaux, fond teinté, bordure à gauche, sous-total en gras), et un espace la sépare de la suivante.',
      'Les dépenses sont en dessous, décalées vers la droite, en texte plus petit sur fond blanc. Les lignes annulées sont grisées, leur montant est barré et elles ne comptent pas dans le sous-total (« 2 lignes dont 1 annulée »).',
    ],
  },
  {
    version: '1.8.3', date: '2026-12-16', items: [
      'Versements : « Remis à l’Administrateur » est toujours l’argent compté à la clôture ; le total de la semaine est la somme des jours.',
      'Les clôtures faites avant la 1.7.9 avec le fonds de caisse repris de la veille sont corrigées automatiquement (fonds 0, solde théorique et écart recalculés). L’argent compté et la remarque restent ; les anciennes valeurs sont gardées dans l’historique et notées au journal.',
      'La remarque de chaque clôture s’affiche en entier, sur sa propre ligne, dans le tableau des 7 jours.',
    ],
  },
  {
    version: '1.8.2', date: '2026-12-16', items: [
      'Rapport journalier WhatsApp : nombre de tickets (clients), nombre de plats et boissons vendus, montant moyen par ticket, les 10 plats les plus vendus, et la liste des achats et dépenses saisis par la Gérante ce jour-là avec leur total.',
      'Rapport journalier : la caisse se résume à « Argent remis à l’Administrateur » (l’argent compté), avec l’écart et sa remarque seulement s’il y en a un. Plus de solde théorique, de fonds de caisse ni de bénéfice du jour.',
      'Rapport de la semaine : achats de la Gérante en total (le détail est dans les rapports journaliers), achats de l’Administrateur en détail (date, libellé, catégorie, montant) avec leur total.',
    ],
  },
  {
    version: '1.8.1', date: '2026-12-16', items: [
      'Achats et dépenses : avec « Toutes » les catégories, la liste est groupée par catégorie (nombre de lignes et sous-total, repliable), les catégories les plus chères en premier, avec le total général en bas. La vue « Chronologique » reste disponible.',
      'Droits renforcés : la Gérante et les Vendeurs ne voient que les achats et dépenses qu’ils ont saisis eux-mêmes (liste, filtres, recherche, totaux, export, impression, détails). Dans la Caisse du jour, une sortie de caisse saisie par quelqu’un d’autre est comptée dans « Sorties administration », sans détail.',
      'Nouveau droit « Voir les achats et dépenses saisis par tous les utilisateurs », donné à l’Administrateur et au Super Administrateur.',
    ],
  },
  {
    version: '1.8.0', date: '2026-12-16', items: [
      'Affichage revu partout : plus aucun texte qui se chevauche, déborde ou est coupé, sur téléphone, tablette et ordinateur. Les noms longs passent à la ligne ; sur téléphone, les boutons d’une ligne passent sous le texte.',
      'Fenêtres de détail de la Caisse du jour : le nom en gras, en dessous une ligne courte (catégorie · heure · saisi par · quantité × prix), le montant à droite. L’explication des charges réparties est donnée une seule fois en haut ; « justificatif : aucun » n’est plus affiché.',
      'Nouveau contrôle automatique de l’affichage dans les tests (6 tailles d’écran, tous les écrans, onglets et fenêtres principales) pour que ces problèmes ne reviennent pas.',
    ],
  },
  {
    version: '1.7.9', date: '2026-12-16', items: [
      'Caisse du jour : chaque soir, après la clôture, tout l’argent compté est remis à l’Administrateur. La caisse repart donc de 0 Ar le lendemain : le fonds de caisse n’est plus repris de la clôture de la veille.',
      'Le solde théorique d’un jour ne compte que les mouvements de ce jour : quand le compte est juste, aucun motif d’écart n’est demandé. Option facultative « Monnaie laissée en caisse ce matin » (notée au journal).',
      'Les jours encore ouverts qui reprenaient le fonds de la veille repartent de 0 (noté au journal) ; les clôtures déjà faites ne changent pas. Versements : l’argent remis par la Gérante est l’argent compté à chaque clôture.',
    ],
  },
  {
    version: '1.7.8', date: '2026-12-14', items: [
      'Achats et dépenses : « + Nouvelle catégorie… » dans le champ Catégorie. On crée la catégorie sur place (nom, Dépense ou Recette, du jour ou de la semaine) ; elle est choisie aussitôt et la saisie continue sans rien perdre.',
      'Doublons évités : le nom est comparé sans majuscules ni accents, et une catégorie qui ressemble est proposée. La Gérante ne crée que des catégories du jour ou de la semaine ; « du mois » reste à l’administration.',
      'Nouveau droit « Créer une catégorie de dépense » (Rôles), actif pour la Gérante. L’Administrateur peut renommer, fusionner ou désactiver une catégorie créée par la Gérante ; les achats déjà saisis ne changent pas. Création notée au journal.',
    ],
  },
  {
    version: '1.7.7', date: '2026-12-14', items: [
      'Versement de la semaine simplifié : plus de champs « Reçu par » ni « Remis par » (c’est toujours l’Administrateur qui verse au grand patron), ni dans la saisie ni dans le rapport WhatsApp. Le journal note qui a saisi le versement ; l’historique l’affiche discrètement. Les anciens versements ne changent pas.',
    ],
  },
  {
    version: '1.7.6', date: '2026-12-14', items: [
      'Versement de la semaine comme dans TSENA-1 : il paie toujours les ventes de la semaine PASSÉE (lundi → dimanche), même s’il est fait le lundi, le mardi ou plus tard. La page Versements s’ouvre sur la dernière semaine terminée.',
      '« Nouveau versement » propose la dernière semaine terminée pas encore versée, puis montre les étapes : argent remis par la Gérante, dépenses de l’Administrateur, à verser, reste. Écart à expliquer, confirmation avant d’enregistrer. Verser pour la semaine en cours demande un choix explicite.',
      'Les versements saisis le lundi avec la version 1.7.4 sont rattachés automatiquement à la semaine de leurs opérations (sans suppression, noté au journal). Liste des semaines terminées pas encore versées dans l’historique.',
    ],
  },
  {
    version: '1.7.5', date: '2026-12-14', items: [
      'Versements : un versement compte pour la semaine payée, même s’il est fait le lundi suivant (avant, il tombait dans la nouvelle semaine). « Changer de semaine » corrige un versement déjà saisi (noté au journal).',
      'Historique « Versements effectués » : une ligne par semaine (date, montant, remis par, bénéfice, reste, Versé ou Partiel), filtre par mois ; détail de la semaine avec Imprimer et Renvoyer sur WhatsApp.',
      'Semaine entièrement versée = verrouillée : plus de vente, encaissement, achat, clôture ni versement sur ces 7 jours. Seul le Super Administrateur la rouvre (motif au journal) ; le rapport est alors à renvoyer. Le rapport WhatsApp affiche le BÉNÉFICE DE LA SEMAINE et « À verser = Bénéfice ».',
    ],
  },
  {
    version: '1.7.4', date: '2026-12-14', items: [
      'Versements refaits : les 7 jours de la semaine avec la clôture de la Gérante (par qui, à quelle heure, ventes, dépenses caisse, solde, argent compté, écart, remarque). Un jour non clôturé est signalé en rouge ; touchez un jour pour ouvrir sa Caisse du jour.',
      '« Payé par » a trois choix : Caisse (Gérante), Administrateur (argent remis par la Gérante), Propriétaire (hors restaurant). Les achats payés par l’Administrateur ne touchent pas la Caisse du jour. Un ancien achat peut être corrigé (noté au journal).',
      'À verser au grand patron = argent remis par la Gérante − dépenses payées par l’Administrateur ; puis déjà versé et reste. Le rapprochement avec le Résultat de la semaine montre chaque différence avec sa cause. Rapport de la semaine au patron par WhatsApp après chaque versement.',
    ],
  },
  {
    version: '1.7.3', date: '2026-12-13', items: [
      'iPad : l’aide d’installation reconnaît l’iPad (qui se présente comme un Mac) et montre les étapes Safari : bouton Partager en haut à droite → Sur l’écran d’accueil → Ajouter. Chrome et Edge aussi depuis iPadOS 16.4.',
      'Icônes de l’écran d’accueil pour iPhone et iPad (180, 167 et 152 pixels, sans transparence). Après l’ajout : plein écran, hors connexion, données gardées ; rappel de relier l’appareil au cloud (données séparées de Safari).',
    ],
  },
  {
    version: '1.7.2', date: '2026-12-13', items: [
      'Droits par rôle : Versements, Apports du propriétaire, Rapports, Résultat par menu, Paramètres, Utilisateurs et Rôles et l’export Excel complet sont réservés à l’Administrateur et au Super Administrateur (menu masqué et page « Accès réservé » si on tape l’adresse).',
      'Gérante et Vendeurs : achats et dépenses du jour et de la semaine seulement ; les charges du mois sont invisibles. Dans la Caisse du jour, elles apparaissent en une ligne « Sorties administration » : la caisse tombe toujours juste.',
      'La Gérante voit le bénéfice du jour (Accueil, Caisse du jour, rapport WhatsApp) et le journal de la caisse et des ventes du jour. Les Vendeurs et Serveurs ne voient pas le bénéfice. Droits modifiables dans Utilisateurs › Rôles.',
    ],
  },
  {
    version: '1.7.1', date: '2026-12-13', items: [
      'Rapport du jour au patron par WhatsApp : juste après « Clôturer la caisse », un bouton ouvre WhatsApp avec le message déjà rédigé (ventes, encaissé, reste à encaisser, plats les plus vendus, mouvements de la caisse, solde, écart, bénéfice provisoire, qui a clôturé). Il suffit d’appuyer sur Envoyer.',
      'Numéro WhatsApp du patron dans Paramètres › Société. « Renvoyer sur WhatsApp » sur une caisse déjà clôturée, « Copier le texte », « Partager » et PDF A4. Envoi noté au journal ; fonctionne hors connexion.',
    ],
  },
  {
    version: '1.7.0', date: '2026-12-13', items: [
      'Résultat par menu : marge de chaque plat (ventes − achats directs − part des achats répartis), avec sous-totaux par type et contrôle automatique : le total est égal au bénéfice des Rapports.',
      'Achats et dépenses : destination facultative à trois niveaux (un plat précis, un type de menu ou Général) et rappel pour choisir l’imputation (jour, semaine, mois).',
      'Tableau dans Rapports (jour, semaine, mois, année, période libre) et dans Ventes › Récapitulatif : tri par marge, détail de chaque montant, « Charges non réparties » visibles, impression A4/PDF, Excel et CSV.',
      'Destination multiple : un même achat pour plusieurs plats (ex. 40 kg de henakisoa pour les plats au porc), réparti entre ces plats seulement ; groupe réutilisable (« Plats au porc »).',
      'Charges « De la semaine » (lundi → dimanche de la semaine de l’achat) et « Du mois » : réparties entre les jours au prorata des ventes encaissées de chaque jour (et entre les plats visés selon leurs ventes). Vue d’un jour : part affichée et marquée « provisoire » tant que la semaine ou le mois n’est pas fini. Le résultat de la semaine ne dépend pas du jour de l’achat. Dans la Caisse du jour, l’argent sorti reste sorti en entier, avec la mention « charge répartie sur la semaine ».',
      'Les achats déjà saisis gardent leur destination (type) ou comptent en Général. Les versements et apports du propriétaire ne sont jamais des charges.',
    ],
  },
  {
    version: '1.6.5', date: '2026-12-13', items: [
      'Apports du propriétaire : argent mis dans la caisse pour aider au fonctionnement, saisi depuis la Caisse du jour ou Versements (droit dédié, donné à l’Administrateur).',
      'Caisse du jour : ligne « Apports du propriétaire » comprise dans le solde théorique, avec son détail. Ni recette ni charge : le bénéfice ne change pas.',
      'Versements et Rapports : versements, apports et « net reçu par le propriétaire » (versements − apports). Exports et impressions à jour.',
      'Achats et dépenses : aide sur « Autres recettes » et suggestion d’utiliser « Apport du propriétaire » quand une saisie y ressemble.',
    ],
  },
  {
    version: '1.6.4', date: '2026-12-13', items: [
      'Caisse du jour : chaque ligne s’ouvre sur son détail dans une petite fenêtre (fonds de caisse, ventes encaissées, recettes, achats, charges, versements, solde théorique).',
      'Ventes encaissées : tickets avec heure de commande, heure et auteur de l’encaissement, serveur et plats ; total par plat ; un ticket s’ouvre et se réimprime.',
      'Même détail pour les ventes encaissées plus tard et les ventes non payées du jour. Total en bas, bouton Imprimer, « Aucun mouvement » si la ligne est à 0. Lecture seule.',
    ],
  },
  {
    version: '1.6.3', date: '2026-12-12', items: [
      'Une vente et son encaissement appartiennent toujours au jour de la commande : une commande du 11 réglée le 12 compte dans la caisse, le chiffre d’affaires, la clôture et les rapports du 11. L’heure réelle du paiement et la personne qui a encaissé restent notées.',
      'Caisse du jour : date de la caisse affichée en grand ; la clôture porte sur le jour choisi, même si elle est faite le lendemain.',
      'Caisse : alerte bien visible s’il reste des ventes non payées ou une caisse non clôturée des jours précédents, avec un lien vers le bon jour.',
      'Encaisser une vente d’un jour déjà clôturé : message clair et bouton pour rouvrir la caisse de ce jour (motif noté au journal).',
      'Les ventes déjà encaissées un autre jour sont recomptées au jour de leur commande, avec une note au journal. Rien n’est supprimé.',
    ],
  },
  {
    version: '1.6.2', date: '2026-12-11', items: [
      'Chaque appareil a sa lettre devant le numéro de ticket : « T-245 » pour la tablette, « P-245 » pour le téléphone. Deux tickets n’ont plus jamais le même numéro, même sans Internet.',
      'La lettre est proposée automatiquement (libre parmi les appareils reliés au cloud) et se change dans Paramètres › Imprimantes ; avertissement si deux appareils ont la même.',
      'Ticket : « N° T-245 » en très grand. Champ « N° de ticket » : T245, t-245 ou T 245 ouvre directement la vente ; 245 seul propose la liste. Boutons de lettre sous le champ pour le clavier numérique.',
      'Les tickets déjà émis gardent leur numéro.',
    ],
  },
  {
    version: '1.6.1', date: '2026-12-11', items: [
      'Ticket : numéro imprimé en très grand en haut (ex. « N° 245 »), sans préfixe ni zéros.',
      'Champ « N° de ticket » (clavier numérique) dans Ventes et dans la Caisse : tapez 245 puis Entrée, la vente s’ouvre ; si plusieurs ventes portent ce numéro, elles sont proposées.',
      'Code QR retiré des tickets par défaut ; il peut être remis dans Paramètres › Imprimantes si un lecteur est acheté.',
    ],
  },
  {
    version: '1.6.0', date: '2026-12-11', items: [
      'Commande d’abord, paiement ensuite : dans la Caisse, « Commande (non payée) » enregistre la vente et imprime le ticket (avec un code QR du numéro) ; « Encaisser maintenant » reste pour le client qui paie tout de suite.',
      'Ventes : filtres « Toutes », « Payées », « Non payées » avec leur nombre et leur total ; bouton « Marquer payée » (montant reçu et monnaie rendue) ; recherche rapide par numéro de ticket ou lecteur de code.',
      'Caisse du jour et argent en caisse : seulement les ventes encaissées. Rapports : ventes commandées, encaissé, reste à encaisser.',
      'Clôture : alerte et liste des ventes non payées ; notification si un client n’est pas passé à la caisse.',
      'Nouveau droit « Encaisser une vente » et nouveau rôle « Serveur / Serveuse » (commande sans encaissement). Les ventes déjà enregistrées restent payées.',
    ],
  },
  {
    version: '1.5.3', date: '2026-12-11', items: [
      'Nouvel intitulé « Montant moyen par vente » partout : Accueil, Ventes, Rapports, impressions et exports (même calcul : total encaissé ÷ nombre de ventes).',
      'Caisse : quantité d’une ligne saisissable au clavier (1 à 999).',
    ],
  },
  {
    version: '1.5.2', date: '2026-12-11', items: [
      'Caisse : touchez la quantité d’une ligne pour la taper au clavier (ex. 50), Entrée ou toucher ailleurs pour valider.',
      'Quantité de 1 à 999 ; 0 ou vide propose de retirer la ligne. Les boutons − et + restent.',
      'Nouvel intitulé « Montant moyen par vente » (même calcul : total encaissé ÷ nombre de ventes).',
    ],
  },
  {
    version: '1.5.1', date: '2026-12-11', items: [
      'Menu du jour : la photo de chaque plat est affichée dans sa carte.',
      'Après l’enregistrement : message « Menu du jour enregistré : N plats disponibles dans la Caisse » et bouton « Aller à la Caisse ».',
      'Le bouton grisé indique « Aucune modification à enregistrer ».',
    ],
  },
  {
    version: '1.5.0', date: '2026-12-11', items: [
      'Menus et prix : le prix saisi devient le prix par défaut, et chaque plat peut avoir d’autres prix (ex. 4 000 et 6 000 Ar).',
      'Caisse : les autres prix sont des boutons rapides, et toucher le prix d’une ligne permet de choisir ou saisir le prix réellement payé.',
      'Ticket, ventes, caisse du jour et rapports utilisent toujours le prix payé ; chaque prix modifié est noté dans la vente et le journal.',
      'Nouveau droit « Modifier le prix à la vente », donné aux rôles qui vendent et que l’Administrateur peut retirer.',
    ],
  },
  {
    version: '1.4.0', date: '2026-12-11', items: [
      'Utilisateurs › fiche › « Changer le mot de passe » : l’Administrateur et le Super Administrateur donnent le mot de passe des autres (saisi ou provisoire).',
      'Le changement débloque aussi le compte et efface son code PIN sur tous les appareils, avec l’option « à changer à la prochaine connexion ».',
      'La Gérante et les vendeurs ne changent pas le mot de passe des autres ; l’Administrateur ne touche pas à celui du Super Administrateur.',
    ],
  },
  {
    version: '1.3.9', date: '2026-12-11', items: [
      'Menu : le nom du restaurant reste affiché en entier, même juste après une mise à jour.',
      'Mise à jour plus sûre : l’application n’utilise plus l’ancienne mise en page gardée en mémoire.',
    ],
  },
  {
    version: '1.3.8', date: '2026-12-11', items: [
      'Utilisateurs : un compte créé en double sur deux appareils (même identifiant) est fusionné automatiquement, sans rien effacer ; le mot de passe du compte réellement utilisé est gardé.',
      'Menu : le nom du restaurant est toujours affiché en entier, même long.',
      'Écrans d’entrée : le grand cercle montre maintenant le tilapia sauce avec son riz.',
    ],
  },
  {
    version: '1.3.7', date: '2026-12-11', items: [
      'Versements : reçu imprimable pour chaque versement (montant, qui reçoit, signatures).',
      'Notification « écart de caisse à la clôture » pour les responsables.',
      'Paramètres › Outils : export Excel complet de toutes les données (sans mot de passe ni photo).',
    ],
  },
  {
    version: '1.3.6', date: '2026-12-11', items: [
      'Cloud et synchronisation : conflits à vérifier, avec « Rétablir l’autre valeur » ou « C’est bon ».',
      'Liste des appareils reliés au cloud du restaurant (nom, dernière présence, version).',
      'Bouton « Réparer la synchronisation » : tout renvoyer et tout retélécharger, sans rien effacer.',
    ],
  },
  {
    version: '1.3.5', date: '2026-12-11', items: [
      'Restaurer une sauvegarde « en complétant » (par défaut) : seules les fiches manquantes reviennent, rien d’existant n’est écrasé.',
      'Avant de restaurer : liste des actions faites depuis la sauvegarde, et choix « Revenir exactement » si besoin.',
      'Fichier de sauvegarde protégé par un mot de passe (facultatif).',
      'Outils › Vérifier les données : recherche des incohérences, sans rien modifier.',
    ],
  },
  {
    version: '1.3.4', date: '2026-12-11', items: [
      'Imprimantes comme TSENA-1 : marges du ticket (haut, bas, gauche, droite) avec la largeur de texte qui reste.',
      'Poste d’impression partagé : un appareil relié à l’imprimante imprime les tickets envoyés par les téléphones (iPhone compris).',
      'Historique des impressions de l’appareil et réimpression en un clic (mention « RÉIMPRESSION »).',
      'Rapports imprimables en A4 / PDF, aux couleurs de RESTO-1.',
    ],
  },
  {
    version: '1.3.3', date: '2026-12-11', items: [
      'Paramètres rangés comme TSENA-1 : Société, Apparence, Imprimantes, Cloud et synchronisation, Sauvegardes, Outils, Système.',
      'Les sauvegardes sont maintenant dans Paramètres ; les remises à zéro dans Paramètres › Système.',
      'Système : version installée et bouton « Chercher une mise à jour ». Outils : données et place utilisée sur l’appareil.',
    ],
  },
  {
    version: '1.3.2', date: '2026-12-11', items: [
      'Page d’installation dans la même composition que l’écran de connexion (photos des plats, panneau crème, bordeaux).',
      'Intérieur toujours au bordeaux de RESTO-1 : menu foncé teinté bordeaux et boutons bordeaux.',
      'Code PIN facultatif pour déverrouiller rapidement l’écran (Mon compte).',
      'Mot de passe oublié : lien de réinitialisation par e-mail (appareil relié au cloud).',
      'Actions importantes à vérifier dans le Journal (Vérifiée / Suspecte) et historique des connexions de chaque personne.',
    ],
  },
  {
    version: '1.3.1', date: '2026-12-11', items: [
      'Page d’installation plein écran à l’ouverture du lien (comme TSENA-1) : bouton « Installer RESTO-1 » ou étapes illustrées selon l’appareil.',
      '« Continuer dans le navigateur » la cache seulement 1 jour ; le bouton « Installer l’application » reste toujours disponible.',
    ],
  },
  {
    version: '1.3.0', date: '2026-12-11', items: [
      'Nouvelle présentation commune avec TSENA-1 : menu groupé par rubriques, barre du haut et du bas sur téléphone.',
      'Voyant de synchronisation détaillé (synchronisé, en cours, hors ligne, erreur, nombre de modifications en attente).',
      'Cloche et page Notifications : caisse non clôturée, menu du jour à préparer, semaine à verser, sauvegarde en retard.',
      'Flèche « Retour » vers l’écran précédent et ce bandeau des nouveautés après chaque mise à jour.',
    ],
  },
  { version: '1.2.6', date: '2026-12-10', items: ['Écrans d’entrée : photos des plats du restaurant.'] },
];

const num = (v: string) => v.split(/[.-]/).slice(0, 3).map((x) => Number(x) || 0);
/** a > b (versions « 1.2.6 »). */
export function newer(a: string, b: string) {
  const x = num(a), y = num(b);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}
/** Nouveautés arrivées depuis la version `since` (exclue) jusqu'à `current` (incluse). */
export function newsSince(since: string, current: string): string[] {
  return CHANGELOG.filter((r) => newer(r.version, since) && !newer(r.version, current)).flatMap((r) => r.items);
}
