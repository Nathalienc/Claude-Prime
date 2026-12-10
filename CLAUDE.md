# Claude-Prime – notes pour Claude

Site statique en HTML, CSS et JavaScript, sans outil de build. Autrice et éditrice : Nathalie Nino.

## Règles
- Le site reste en français.
- Travailler sur une branche, puis ouvrir une pull request vers `main`. Nathalie fusionne elle-même.
- Le style commun est dans `site.css` ; certaines pages (dont `index.html`) ont aussi des styles intégrés.
- Pied de page identique sur toutes les pages : toute modification se fait sur les 10 pages.

## Hébergement
- Deux copies publiques, les deux voulues : Cloudflare Pages (claude-prime-248.pages.dev) et GitHub Pages. Les deux se mettent à jour à chaque fusion dans `main`.
- Les pages légales nomment les deux hébergeurs. Si un hébergeur change, mettre à jour : mentions-legales.html, cookies.html, donnees-personnelles.html, info-site.html, Credits.html.

## Consentement et statistiques
- `consentement.js` gère le panneau « Paramétrer vos choix ». Si la liste des usages change, changer `VERSION` dans consentement.js et la date « Version de cette liste » dans cookies.html.
- Statistiques : Cloudflare Web Analytics (sans cookie), chargé par `statistiques.js` seulement après le « oui » à « Statistiques ». Une clé par copie du site.

## À rappeler quand le sujet revient
- **Carte** : la ligne « Carte » a été retirée le 10/12/2026 (aucune carte sur le site). Si une carte est ajoutée, remettre la ligne dans le tableau de cookies.html (service, cookies, durée), la mention des cartes dans l'usage « Vidéos » de consentement.js (et changer VERSION), et la phrase de donnees-personnelles.html. consentement.js sait déjà bloquer une carte (`data-integration="videos" data-type="carte"`).
- **Accessibilité** : trois blancs à remplir dans accessibilite.html (audit, non-conformités et dérogations, date de la déclaration).
- **Adresse e-mail de contact** : `nathalieexample@gmail.com` ressemble à une adresse provisoire (mentions-legales.html, contact.html, donnees-personnelles.html). Demander à Nathalie laquelle afficher.

## Automatique
- `.github/workflows/date-mise-a-jour.yml` écrit la date « Dernière mise à jour du site » dans info-site.html à chaque modification de `main`. Ne pas modifier cette date à la main.
