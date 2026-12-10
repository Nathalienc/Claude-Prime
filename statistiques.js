/* Claude-Prime – mesure d'audience Cloudflare Web Analytics.
   Ce fichier n'est chargé qu'après le « oui » à « Statistiques »
   (voir consentement.js). Aucun cookie, rien n'est enregistré sur l'appareil.
   Une clé par copie du site ; les adresses de prévisualisation ne sont pas mesurées. */
(function () {
  "use strict";
  var CLES = {
    "claude-prime-248.pages.dev": "25f0045821e24400b413d8f622598909",
    "nathalienc.github.io": "313b49add2824db9917a87ae8e253822"
  };
  var cle = CLES[window.location.hostname];
  if (!cle) return;
  var s = document.createElement("script");
  s.defer = true;
  s.src = "https://static.cloudflareinsights.com/beacon.min.js";
  s.setAttribute("data-cf-beacon", JSON.stringify({ token: cle }));
  document.head.appendChild(s);
})();
