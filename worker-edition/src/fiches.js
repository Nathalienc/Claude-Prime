// Fiches : titre + information + commentaire, envoyés depuis un formulaire
// accessible (sous /edition/, donc derrière Cloudflare Access) et rangés en
// JSON privé dans le bucket R2 lié au Worker (FICHES). Aucune clé d'accès :
// la liaison R2 suffit, et le bucket n'a pas d'accès public.

export const LIMITES = { titre: 120, information: 2000, commentaire: 2000 };

const echapper = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const ENTETES_HTML = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "Content-Security-Policy":
    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  "X-Content-Type-Options": "nosniff",
};

const json = (donnees, statut = 200) =>
  new Response(JSON.stringify(donnees), {
    status: statut,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });

// Vérifie et nettoie les trois champs. Renvoie { valeurs, erreurs }.
export function verifierChamps(brut) {
  const valeurs = {}, erreurs = {};
  const noms = { titre: "Le titre", information: "L'information", commentaire: "Le commentaire" };
  for (const champ of Object.keys(LIMITES)) {
    const v = typeof brut?.[champ] === "string" ? brut[champ].trim() : "";
    valeurs[champ] = v;
    if (champ !== "commentaire" && !v) erreurs[champ] = `${noms[champ]} est obligatoire.`;
    else if (v.length > LIMITES[champ]) erreurs[champ] = `${noms[champ]} dépasse ${LIMITES[champ]} caractères.`;
  }
  return { valeurs, erreurs };
}

// Page du formulaire. Fonctionne sans JavaScript (envoi classique) ;
// avec JavaScript, l'envoi se fait sans recharger et le message est lu
// par les lecteurs d'écran. « Enregistré » n'apparaît qu'après la réponse
// du Worker, elle-même donnée seulement une fois R2 a confirmé le stockage.
export function pageFormulaire({ valeurs = {}, erreurs = {}, message = "" } = {}) {
  const v = (c) => echapper(valeurs[c] || "");
  const err = (c) => (erreurs[c] ? `<p class="erreur" id="${c}-erreur">${echapper(erreurs[c])}</p>` : "");
  const decrit = (c) => `${c}-aide${erreurs[c] ? ` ${c}-erreur` : ""}`;
  const invalide = (c) => (erreurs[c] ? ' aria-invalid="true"' : "");
  const nbErreurs = Object.keys(erreurs).length;
  const resume = nbErreurs
    ? `<div id="resume" class="resume" role="alert" tabindex="-1"><h2>Le formulaire contient ${nbErreurs} erreur${nbErreurs > 1 ? "s" : ""}</h2><ul>${Object.entries(erreurs)
        .map(([c, t]) => `<li><a href="#${c}">${echapper(t)}</a></li>`)
        .join("")}</ul></div>`
    : "";
  return `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${nbErreurs ? "Erreur – " : ""}Nouvelle fiche – Claude-Prime</title>
<style>
body{font-family:system-ui,sans-serif;max-width:40rem;margin:2rem auto;padding:0 1rem;line-height:1.5;color:#1a1a1a;background:#fff}
label{display:block;margin-top:1.25rem;font-weight:600}
.aide{margin:.1rem 0 .3rem;color:#4a4a4a;font-size:.95rem}
input,textarea{width:100%;font:inherit;padding:.5rem;box-sizing:border-box;border:2px solid #555;border-radius:4px}
textarea{min-height:8rem}
input:focus,textarea:focus,button:focus,a:focus{outline:3px solid #0b57d0;outline-offset:2px}
[aria-invalid="true"]{border-color:#b3261e}
.erreur{color:#b3261e;font-weight:600;margin:.2rem 0}
.resume{border:3px solid #b3261e;padding:.5rem 1rem;margin:1rem 0}
.resume h2{font-size:1.1rem;margin:.3rem 0}
button{margin-top:1.5rem;font:inherit;padding:.6rem 1.2rem;border:2px solid #0b57d0;background:#0b57d0;color:#fff;border-radius:4px;cursor:pointer}
button[disabled]{opacity:.6;cursor:wait}
#etat{margin-top:1rem;font-weight:600}
.obligatoire{color:#b3261e}
</style></head>
<body>
<main>
<h1>Nouvelle fiche</h1>
<p>Les champs marqués <span class="obligatoire" aria-hidden="true">*</span><span class="visuellement-cache"> d'un astérisque</span> sont obligatoires.</p>
${resume}
<form id="fiche" method="post" action="/edition/fiches" novalidate>
  <label for="titre">Titre <span class="obligatoire" aria-hidden="true">*</span></label>
  <p class="aide" id="titre-aide">${LIMITES.titre} caractères au plus.</p>
  ${err("titre")}
  <input id="titre" name="titre" type="text" required maxlength="${LIMITES.titre}" autocomplete="off" aria-describedby="${decrit("titre")}"${invalide("titre")} value="${v("titre")}">

  <label for="information">Information <span class="obligatoire" aria-hidden="true">*</span></label>
  <p class="aide" id="information-aide">Le texte principal de la fiche, ${LIMITES.information} caractères au plus.</p>
  ${err("information")}
  <textarea id="information" name="information" required maxlength="${LIMITES.information}" aria-describedby="${decrit("information")}"${invalide("information")}>${v("information")}</textarea>

  <label for="commentaire">Commentaire (facultatif)</label>
  <p class="aide" id="commentaire-aide">Une remarque pour vous ou l'équipe, ${LIMITES.commentaire} caractères au plus.</p>
  ${err("commentaire")}
  <textarea id="commentaire" name="commentaire" maxlength="${LIMITES.commentaire}" aria-describedby="${decrit("commentaire")}"${invalide("commentaire")}>${v("commentaire")}</textarea>

  <button type="submit" id="envoyer">Enregistrer la fiche</button>
</form>
<p id="etat" role="status" aria-live="polite">${echapper(message)}</p>
<p><a href="/edition/">Retour à l'édition des contenus</a></p>
</main>
<style>.visuellement-cache{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}</style>
<script>
const f = document.getElementById("fiche"), etat = document.getElementById("etat"), bouton = document.getElementById("envoyer");
const resume = document.getElementById("resume"); if (resume) resume.focus();
f.addEventListener("submit", async (e) => {
  e.preventDefault();
  // Vérification locale : mêmes règles que le Worker.
  for (const el of f.querySelectorAll("input,textarea")) {
    el.removeAttribute("aria-invalid");
    if (el.required && !el.value.trim()) {
      el.setAttribute("aria-invalid", "true");
      etat.textContent = "Erreur : le champ « " + f.querySelector('label[for="' + el.id + '"]').firstChild.textContent.trim() + " » est obligatoire.";
      el.focus();
      return;
    }
  }
  bouton.disabled = true; f.setAttribute("aria-busy", "true");
  etat.textContent = "Envoi en cours…";
  try {
    const r = await fetch("/edition/fiches", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify({ titre: f.titre.value, information: f.information.value, commentaire: f.commentaire.value }),
    });
    const d = await r.json().catch(() => ({}));
    if (r.ok && d.ok && d.id) {
      etat.textContent = "Fiche enregistrée le " + new Date(d.enregistreLe).toLocaleString("fr-FR") + ".";
      f.reset();
    } else {
      const premiere = d.erreurs && Object.keys(d.erreurs)[0];
      etat.textContent = "Erreur : " + (premiere ? d.erreurs[premiere] : (d.erreur || "la fiche n'a pas été enregistrée."));
      if (premiere) { f[premiere].setAttribute("aria-invalid", "true"); f[premiere].focus(); }
    }
  } catch {
    etat.textContent = "Erreur : connexion impossible, la fiche n'a pas été enregistrée.";
  } finally {
    bouton.disabled = false; f.removeAttribute("aria-busy");
  }
});
</script>
</body></html>`;
}

// Enregistre une fiche dans R2 et ne répond « ok » qu'après confirmation.
export async function enregistrerFiche(env, valeurs, email) {
  const enregistreLe = new Date().toISOString();
  const id = `${enregistreLe.slice(0, 10)}-${crypto.randomUUID()}`;
  const cle = `fiches/${id}.json`;
  const fiche = { id, ...valeurs, enregistreLe, enregistrePar: email };
  const objet = await env.FICHES.put(cle, JSON.stringify(fiche, null, 2), {
    httpMetadata: { contentType: "application/json; charset=utf-8" },
    customMetadata: { enregistrePar: email },
    onlyIf: { etagDoesNotMatch: "*" }, // n'écrase jamais une fiche existante
  });
  if (!objet) throw new Error("R2 n'a pas confirmé l'écriture");
  // Seconde confirmation : l'objet est bien lisible dans le bucket.
  const verifie = await env.FICHES.head(cle);
  if (!verifie || verifie.etag !== objet.etag) throw new Error("Fiche introuvable après écriture");
  return { id, cle, enregistreLe };
}

// Refuse les envois venus d'un autre site (le cookie Access suivrait sinon).
function memeOrigine(request) {
  const origine = request.headers.get("Origin");
  if (origine) return origine === new URL(request.url).origin;
  const site = request.headers.get("Sec-Fetch-Site");
  return !site || site === "same-origin" || site === "none";
}

export async function routeFiches(request, env, email, chemin) {
  const page = (opts, statut = 200) => new Response(pageFormulaire(opts), { status: statut, headers: ENTETES_HTML });

  if (chemin === "/edition/fiche" || chemin === "/edition/fiche/") {
    if (request.method !== "GET" && request.method !== "HEAD") return json({ erreur: "Méthode non permise" }, 405);
    return page();
  }
  if (chemin !== "/edition/fiches") return null;
  if (request.method !== "POST") return json({ erreur: "Méthode non permise" }, 405);

  const veutJson = (request.headers.get("Accept") || "").includes("application/json");
  if (!memeOrigine(request)) return json({ erreur: "Origine refusée" }, 403);
  if (!env.FICHES) {
    return veutJson ? json({ erreur: "Stockage non configuré" }, 503) : page({ message: "Erreur : stockage non configuré." }, 503);
  }

  let brut;
  const type = request.headers.get("Content-Type") || "";
  try {
    if (type.includes("application/json")) brut = await request.json();
    else if (type.includes("application/x-www-form-urlencoded") || type.includes("multipart/form-data")) {
      brut = Object.fromEntries(await request.formData());
    } else return json({ erreur: "Type de contenu non pris en charge" }, 415);
  } catch {
    return json({ erreur: "Données illisibles" }, 400);
  }

  const { valeurs, erreurs } = verifierChamps(brut);
  if (Object.keys(erreurs).length) {
    return veutJson ? json({ ok: false, erreurs }, 422) : page({ valeurs, erreurs, message: "Erreur : la fiche n'a pas été enregistrée." }, 422);
  }

  try {
    const { id, enregistreLe } = await enregistrerFiche(env, valeurs, email);
    if (veutJson) return json({ ok: true, id, enregistreLe }, 201);
    const date = new Date(enregistreLe).toLocaleString("fr-FR", { timeZone: "Europe/Paris" });
    return page({ message: `Fiche enregistrée le ${date}.` }, 201);
  } catch {
    return veutJson ? json({ erreur: "La fiche n'a pas été enregistrée" }, 502) : page({ valeurs, message: "Erreur : la fiche n'a pas été enregistrée." }, 502);
  }
}
