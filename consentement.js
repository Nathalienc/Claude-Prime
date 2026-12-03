/* Claude-Prime – panneau « Paramétrer vos choix »
   Aucun outil externe. Rien n'est chargé avant le choix.

   Comment bloquer un service dans une page :
   1. Script (statistiques) : écrire le script avec type="text/plain" et data-consentement.
        <script type="text/plain" data-consentement="statistiques" data-src="https://exemple/script.js"></script>
      ou, pour un script écrit dans la page :
        <script type="text/plain" data-consentement="statistiques"> ... </script>
      Le navigateur n'exécute pas un script text/plain : il est activé seulement après le « oui ».
   2. Vidéo ou carte : un bloc vide, sans iframe.
        <div data-integration="videos" data-type="video"
             data-src="https://www.youtube-nocookie.com/embed/IDENTIFIANT"
             data-titre="Titre de la vidéo"></div>
      data-type="carte" pour une carte. L'iframe n'est créée qu'après accord. */
(function () {
  "use strict";

  var VERSION = "2026-12-03";
  var CLE = "claude-prime-consentement";
  var DUREE_MOIS = 6;
  var PAGE_COOKIES = "cookies.html";

  var USAGES = [
    {
      id: "statistiques",
      nom: "Statistiques",
      texte: "Mesure d'audience : savoir quelles pages sont consultées."
    },
    {
      id: "videos",
      nom: "Vidéos (YouTube, carte)",
      texte: "Affichage des vidéos YouTube et des cartes. Ces services peuvent déposer leurs propres cookies."
    }
  ];

  var etat = null;          // choix en cours (copie mémoire si le localStorage est indisponible)
  var panneau = null;
  var declencheur = null;   // élément qui a ouvert le panneau, pour lui rendre le focus

  /* ---------- Stockage ---------- */

  function choixVides() {
    var c = {};
    USAGES.forEach(function (u) { c[u.id] = false; });
    return c;
  }

  function lire() {
    var brut = null;
    try { brut = window.localStorage.getItem(CLE); } catch (e) { return etat; }
    if (!brut) return null;
    var c = null;
    try { c = JSON.parse(brut); } catch (e) { c = null; }
    var valide = c && c.version === VERSION && c.choix && typeof c.choix === "object" &&
      !isNaN(Date.parse(c.expire)) && Date.now() <= Date.parse(c.expire);
    if (!valide) {
      try { window.localStorage.removeItem(CLE); } catch (e) { /* rien */ }
      return null;
    }
    return c;
  }

  function dateLimite(depuis) {
    var d = new Date(depuis.getTime());
    var jour = d.getDate();
    d.setMonth(d.getMonth() + DUREE_MOIS);
    if (d.getDate() !== jour) d.setDate(0); // 31 août + 6 mois = 28/29 février, pas début mars
    return d;
  }

  function enregistrer(choix) {
    var maintenant = new Date();
    var c = {
      version: VERSION,
      date: maintenant.toISOString(),
      expire: dateLimite(maintenant).toISOString(),
      choix: {}
    };
    USAGES.forEach(function (u) { c.choix[u.id] = choix[u.id] === true; });
    etat = c;
    try { window.localStorage.setItem(CLE, JSON.stringify(c)); } catch (e) { /* choix gardé pour cette page seulement */ }
    return c;
  }

  /* ---------- Activation des services ---------- */

  function activerScripts(choix) {
    var blocs = document.querySelectorAll('script[type="text/plain"][data-consentement]');
    Array.prototype.forEach.call(blocs, function (ancien) {
      if (!choix[ancien.getAttribute("data-consentement")] || ancien.hasAttribute("data-active")) return;
      var s = document.createElement("script");
      Array.prototype.forEach.call(ancien.attributes, function (a) {
        if (a.name !== "type" && a.name !== "data-consentement" && a.name !== "data-src") s.setAttribute(a.name, a.value);
      });
      if (ancien.getAttribute("data-src")) s.src = ancien.getAttribute("data-src");
      else s.text = ancien.text;
      ancien.setAttribute("data-active", "");
      ancien.parentNode.insertBefore(s, ancien.nextSibling);
    });
  }

  function creerIframe(bloc) {
    var src = bloc.getAttribute("data-src") || "";
    if (!/^https:\/\//.test(src)) return;
    var f = document.createElement("iframe");
    f.src = src;
    f.title = bloc.getAttribute("data-titre") || (bloc.getAttribute("data-type") === "carte" ? "Carte" : "Vidéo");
    f.loading = "lazy";
    f.referrerPolicy = "strict-origin-when-cross-origin";
    f.setAttribute("allowfullscreen", "");
    if (bloc.getAttribute("data-type") !== "carte") {
      f.setAttribute("allow", "accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen");
    }
    bloc.textContent = "";
    bloc.classList.remove("integration-bloquee");
    bloc.classList.add("integration-active");
    bloc.appendChild(f);
  }

  function preparerIntegrations(choix) {
    var blocs = document.querySelectorAll("[data-integration]");
    Array.prototype.forEach.call(blocs, function (bloc) {
      if (bloc.classList.contains("integration-active")) return;
      if (choix && choix[bloc.getAttribute("data-integration")]) { creerIframe(bloc); return; }
      if (bloc.classList.contains("integration-bloquee")) return;

      var carte = bloc.getAttribute("data-type") === "carte";
      var titre = bloc.getAttribute("data-titre");
      bloc.textContent = "";
      bloc.classList.add("integration-bloquee");

      var p = document.createElement("p");
      p.textContent = (carte ? "Carte masquée" : "Vidéo masquée") + (titre ? " : " + titre : "") +
        ". En l'affichant, vous acceptez que " + (carte ? "le service de cartes" : "YouTube") +
        " dépose ses cookies. ";
      var lien = document.createElement("a");
      lien.href = PAGE_COOKIES;
      lien.textContent = "En savoir plus";
      p.appendChild(lien);

      var b = document.createElement("button");
      b.type = "button";
      b.className = "consentement-bouton";
      b.textContent = carte ? "Afficher la carte" : "Afficher la vidéo";
      b.addEventListener("click", function () {
        creerIframe(bloc);
        var f = bloc.querySelector("iframe");
        if (f) f.focus();
      });

      bloc.appendChild(p);
      bloc.appendChild(b);
    });
  }

  function appliquer(c) {
    var choix = c ? c.choix : null;
    if (choix) activerScripts(choix);
    preparerIntegrations(choix);
  }

  /* ---------- Panneau ---------- */

  function el(balise, attributs, texte) {
    var n = document.createElement(balise);
    Object.keys(attributs || {}).forEach(function (k) { n.setAttribute(k, attributs[k]); });
    if (texte) n.textContent = texte;
    return n;
  }

  function bouton(action, texte) {
    return el("button", { type: "button", "class": "consentement-bouton", "data-action": action }, texte);
  }

  function construirePanneau() {
    var p = el("div", {
      id: "consentement", "class": "consentement", role: "dialog",
      "aria-modal": "false", "aria-labelledby": "consentement-titre", hidden: ""
    });

    /* Écran 1 */
    var e1 = el("div", { "class": "consentement-ecran", "data-ecran": "accueil" });
    e1.appendChild(el("h2", { id: "consentement-titre", tabindex: "-1" }, "Paramétrer vos choix"));
    var phrase = el("p", {}, "Avec votre accord, ce site mesure son audience et affiche des vidéos et des cartes de services externes. ");
    phrase.appendChild(el("a", { href: PAGE_COOKIES }, "Liste des cookies"));
    e1.appendChild(phrase);
    var r1 = el("div", { "class": "consentement-boutons" });
    r1.appendChild(bouton("refuser", "Tout refuser"));
    r1.appendChild(bouton("personnaliser", "Personnaliser"));
    r1.appendChild(bouton("accepter", "Tout accepter"));
    e1.appendChild(r1);
    e1.appendChild(el("p", { "class": "consentement-aide" }, "Touche Échap : tout refuser."));

    /* Écran 2 */
    var e2 = el("div", { "class": "consentement-ecran", "data-ecran": "personnaliser", hidden: "" });
    e2.appendChild(el("h2", { id: "consentement-titre-perso", tabindex: "-1" }, "Personnaliser vos choix"));
    var liste = el("ul", { "class": "consentement-usages" });
    USAGES.forEach(function (u) {
      var li = el("li", { "class": "consentement-usage" });
      var txt = el("div", {});
      txt.appendChild(el("span", { id: "usage-" + u.id + "-nom", "class": "consentement-usage-nom" }, u.nom));
      txt.appendChild(el("p", { id: "usage-" + u.id + "-texte" }, u.texte));
      var inter = el("button", {
        type: "button", role: "switch", "aria-checked": "false", "class": "consentement-interrupteur",
        "data-usage": u.id, "aria-labelledby": "usage-" + u.id + "-nom", "aria-describedby": "usage-" + u.id + "-texte"
      });
      inter.appendChild(el("span", { "class": "consentement-piste", "aria-hidden": "true" }));
      inter.appendChild(el("span", { "class": "consentement-etat", "aria-hidden": "true" }, "Non"));
      inter.addEventListener("click", function () { regler(inter, inter.getAttribute("aria-checked") !== "true"); });
      li.appendChild(txt);
      li.appendChild(inter);
      liste.appendChild(li);
    });
    e2.appendChild(liste);
    var r2 = el("div", { "class": "consentement-boutons" });
    r2.appendChild(bouton("enregistrer", "Enregistrer mes choix"));
    e2.appendChild(r2);
    e2.appendChild(el("p", { "class": "consentement-aide" }, "Touche Échap : tout refuser."));

    p.appendChild(e1);
    p.appendChild(e2);

    p.addEventListener("click", function (ev) {
      var b = ev.target.closest("[data-action]");
      if (!b) return;
      var a = b.getAttribute("data-action");
      if (a === "refuser") valider(choixVides());
      else if (a === "accepter") valider(toutOui());
      else if (a === "personnaliser") ecran("personnaliser");
      else if (a === "enregistrer") valider(lireInterrupteurs());
    });

    document.body.insertBefore(p, document.body.firstChild); // premier dans l'ordre du clavier
    return p;
  }

  function regler(inter, oui) {
    inter.setAttribute("aria-checked", oui ? "true" : "false");
    inter.querySelector(".consentement-etat").textContent = oui ? "Oui" : "Non";
  }

  function toutOui() {
    var c = {};
    USAGES.forEach(function (u) { c[u.id] = true; });
    return c;
  }

  function lireInterrupteurs() {
    var c = choixVides();
    Array.prototype.forEach.call(panneau.querySelectorAll("[role=switch]"), function (i) {
      c[i.getAttribute("data-usage")] = i.getAttribute("aria-checked") === "true";
    });
    return c;
  }

  function ecran(nom) {
    Array.prototype.forEach.call(panneau.querySelectorAll("[data-ecran]"), function (e) {
      e.hidden = e.getAttribute("data-ecran") !== nom;
    });
    panneau.setAttribute("aria-labelledby", nom === "accueil" ? "consentement-titre" : "consentement-titre-perso");
    if (nom === "personnaliser") {
      var avant = lire();
      Array.prototype.forEach.call(panneau.querySelectorAll("[role=switch]"), function (i) {
        regler(i, !!(avant && avant.choix[i.getAttribute("data-usage")])); // « non » tant que rien n'a été accepté
      });
      panneau.querySelector("#consentement-titre-perso").focus();
    }
  }

  function ouvrir(depuis) {
    if (!panneau) panneau = construirePanneau();
    declencheur = depuis || null;
    ecran("accueil");
    panneau.hidden = false;
    document.addEventListener("keydown", surTouche);
    if (depuis) panneau.querySelector("#consentement-titre").focus();
  }

  function fermer() {
    var focusDedans = panneau.contains(document.activeElement);
    panneau.hidden = true;
    document.removeEventListener("keydown", surTouche);
    if (focusDedans || document.activeElement === document.body) {
      var cible = declencheur && document.contains(declencheur) ? declencheur : document.getElementById("contenu");
      if (cible) cible.focus({ preventScroll: !declencheur });
    }
    declencheur = null;
  }

  function surTouche(ev) {
    if (ev.key === "Escape" || ev.key === "Esc") {
      ev.preventDefault();
      valider(choixVides());
    }
  }

  function valider(choix) {
    var avant = lire();
    var c = enregistrer(choix);
    var retrait = avant && USAGES.some(function (u) { return avant.choix[u.id] && !c.choix[u.id]; });
    fermer();
    if (retrait) { window.location.reload(); return; } // un script déjà lancé ne peut pas être arrêté
    appliquer(c);
  }

  /* ---------- Démarrage ---------- */

  function demarrer() {
    var c = lire();
    appliquer(c);
    if (!c) ouvrir(null);
    document.addEventListener("click", function (ev) {
      var lien = ev.target.closest("[data-consentement-ouvrir]");
      if (!lien) return;
      ev.preventDefault();
      ouvrir(lien);
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", demarrer);
  else demarrer();
})();
