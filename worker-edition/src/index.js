// Worker d'édition de Claude-Prime.
// - Lecture publique :   GET  /contenus/<nom>
// - Modification (Access) : PUT /edition/contenus/<nom>   (corps = texte)
//                           DELETE /edition/contenus/<nom>
// Tout ce qui modifie des contenus est sous /edition/ et passe par verifierAccess.
// L'e-mail de la personne est noté avec chaque modification (métadonnées KV),
// mais n'est jamais renvoyé dans une réponse.

import { verifierAccess, ErreurAccess } from "./access.js";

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

async function edition(request, env, email, chemin) {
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
    const m = url.pathname.match(/^\/contenus\/([^/]+)$/);
    if (!m || !NOM_VALIDE.test(m[1])) return json({ erreur: "Introuvable" }, 404);
    const texte = await env.CONTENUS.get(m[1]); // valeur seule, sans les métadonnées (donc sans e-mail)
    if (texte === null) return json({ erreur: "Introuvable" }, 404);
    return new Response(texte, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
  },
};
