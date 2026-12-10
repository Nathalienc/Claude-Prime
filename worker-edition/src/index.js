// Worker d'édition de Claude-Prime.
// - Lecture publique :   GET  /contenus/<nom>
// - Modification (Access) : PUT /edition/contenus/<nom>   (corps = texte)
//                           DELETE /edition/contenus/<nom>
// Tout ce qui modifie des contenus est sous /edition/ et passe par verifierAccess.
// L'e-mail de la personne est noté avec chaque modification (métadonnées KV),
// mais n'est jamais renvoyé dans une réponse.

import { verifierAccess, ErreurAccess } from "./access.js";
import { routeFiches } from "./fiches.js";

const NOM_VALIDE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const TAILLE_MAX = 100 * 1024; // 100 Ko par contenu

function json(donnees, statut = 200) {
  return new Response(JSON.stringify(donnees), {
    status: statut,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

// "/edition", "/edition/…", et les variantes en majuscules ou encodées
export function estSousEdition(pathname) {
  let chemin = pathname;
  try { chemin = decodeURIComponent(pathname); } catch { /* chemin laissé tel quel */ }
  chemin = chemin.toLowerCase().replace(/\/{2,}/g, "/");
  return chemin === "/edition" || chemin.startsWith("/edition/");
}

const PAGE_EDITION = `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>Édition – Claude-Prime</title>
<style>body{font-family:system-ui,sans-serif;max-width:40rem;margin:2rem auto;padding:0 1rem;line-height:1.5}
label{display:block;margin-top:1rem;font-weight:600}input,textarea{width:100%;font:inherit;padding:.4rem;box-sizing:border-box}
textarea{min-height:12rem}button{margin-top:1rem;font:inherit;padding:.4rem 1rem}#etat{margin-top:1rem}</style></head>
<body><h1>Édition des contenus</h1>
<p><a href="/edition/fiche">Nouvelle fiche (titre, information, commentaire)</a></p>
<form id="f"><label for="nom">Nom du contenu (a-z, 0-9, tirets)</label>
<input id="nom" name="nom" required pattern="[a-z0-9][a-z0-9\\-]{0,63}" value="accueil">
<button type="button" id="charger">Charger</button>
<label for="texte">Texte</label><textarea id="texte" name="texte"></textarea>
<button type="submit">Enregistrer</button></form>
<p id="etat" role="status" aria-live="polite"></p>
<script>
const $ = (id) => document.getElementById(id), etat = $("etat");
$("charger").onclick = async () => {
  const r = await fetch("/contenus/" + encodeURIComponent($("nom").value));
  $("texte").value = r.ok ? await r.text() : "";
  etat.textContent = r.ok ? "Texte chargé." : "Nouveau contenu.";
};
$("f").onsubmit = async (e) => {
  e.preventDefault();
  const r = await fetch("/edition/contenus/" + encodeURIComponent($("nom").value), { method: "PUT", body: $("texte").value });
  const d = await r.json().catch(() => ({}));
  etat.textContent = r.ok ? "Enregistré le " + new Date(d.modifieLe).toLocaleString("fr-FR") + "." : "Erreur : " + (d.erreur || r.status);
};
</script></body></html>`;

const PAGE_ACCUEIL = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Claude-Prime – contenus</title></head>
<body style="font-family:system-ui,sans-serif;max-width:40rem;margin:2rem auto;padding:0 1rem">
<h1>Claude-Prime – contenus</h1><p>Cette adresse sert les textes du site. Lecture : <code>/contenus/&lt;nom&gt;</code>.</p></body></html>`;

// Liste publique des contenus : noms seulement (ni e-mail, ni journal).
async function pageListe(env) {
  const noms = [];
  let curseur;
  do {
    const r = await env.CONTENUS.list({ cursor: curseur });
    for (const k of r.keys) if (NOM_VALIDE.test(k.name)) noms.push(k.name);
    curseur = r.list_complete ? undefined : r.cursor;
  } while (curseur);
  const liste = noms.length
    ? `<ul>${noms.map((n) => `<li><a href="/contenus/${n}">${n}</a></li>`).join("")}</ul>`
    : "<p>Aucun contenu pour l'instant.</p>";
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Contenus – Claude-Prime</title></head>
<body style="font-family:system-ui,sans-serif;max-width:40rem;margin:2rem auto;padding:0 1rem;line-height:1.5">
<h1>Contenus enregistrés</h1><p>Choisissez un contenu pour afficher son texte.</p>${liste}
<p><a href="/">Retour</a></p></body></html>`;
}

const html = (page) => new Response(page, {
  headers: {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    "X-Content-Type-Options": "nosniff",
  },
});

async function edition(request, env, email, chemin) {
  if ((chemin === "/edition" || chemin === "/edition/") && (request.method === "GET" || request.method === "HEAD")) {
    return html(PAGE_EDITION);
  }
  const reponseFiche = await routeFiches(request, env, email, chemin);
  if (reponseFiche) return reponseFiche;
  const m = chemin.match(/^\/edition\/contenus\/([^/]+)$/);
  if (!m) return json({ erreur: "Introuvable" }, 404);
  const nom = m[1];
  if (!NOM_VALIDE.test(nom)) return json({ erreur: "Nom invalide (a-z, 0-9, tirets)" }, 400);

  const modifieLe = new Date().toISOString();
  if (request.method === "PUT") {
    const texte = await request.text();
    if (new TextEncoder().encode(texte).length > TAILLE_MAX) return json({ erreur: "Contenu trop long" }, 413);
    await env.CONTENUS.put(nom, texte, { metadata: { modifiePar: email, modifieLe } });
    return json({ ok: true, nom, modifieLe });
  }
  if (request.method === "DELETE") {
    await env.CONTENUS.delete(nom);
    // On garde une trace de qui a supprimé quoi.
    await env.CONTENUS.put(`_journal:${modifieLe}:${nom}`, "suppression", { metadata: { modifiePar: email, modifieLe } });
    return json({ ok: true, nom, supprimeLe: modifieLe });
  }
  return json({ erreur: "Méthode non permise" }, 405);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (estSousEdition(url.pathname)) {
      let email;
      try {
        ({ email } = await verifierAccess(request, env));
      } catch (e) {
        if (e instanceof ErreurAccess) return json({ erreur: e.statut === 503 ? "Service non configuré" : "Accès refusé" }, e.statut);
        throw e;
      }
      return edition(request, env, email, url.pathname);
    }

    // Partie publique : lecture seule.
    if (request.method !== "GET" && request.method !== "HEAD") return json({ erreur: "Méthode non permise" }, 405);
    if (url.pathname === "/") return html(PAGE_ACCUEIL);
    if (url.pathname === "/contenus" || url.pathname === "/contenus/") return html(await pageListe(env));
    const m = url.pathname.match(/^\/contenus\/([^/]+)$/);
    if (!m || !NOM_VALIDE.test(m[1])) return json({ erreur: "Introuvable" }, 404);
    const texte = await env.CONTENUS.get(m[1]); // valeur seule, sans les métadonnées (donc sans e-mail)
    if (texte === null) return json({ erreur: "Introuvable" }, 404);
    return new Response(texte, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
  },
};
