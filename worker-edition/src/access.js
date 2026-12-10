// Vérification des jetons Cloudflare Access, sans bibliothèque externe (WebCrypto).
// Doc : https://developers.cloudflare.com/cloudflare-one/identity/authorization-cookie/validating-json/

const DUREE_CACHE_CLES_MS = 10 * 60 * 1000; // les clés Access tournent : on les relit toutes les 10 min
let cacheCles = { equipe: null, cles: new Map(), lueLe: 0 };

export class ErreurAccess extends Error {
  constructor(statut, message) {
    super(message);
    this.statut = statut;
  }
}

// "pink-feather-44.cloudflareaccess.com", avec ou sans https:// et / final
export function normaliserEquipe(valeur) {
  return String(valeur || "").trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "");
}

function base64urlEnOctets(texte) {
  const b64 = texte.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(texte.length / 4) * 4, "=");
  const brut = atob(b64);
  const octets = new Uint8Array(brut.length);
  for (let i = 0; i < brut.length; i++) octets[i] = brut.charCodeAt(i);
  return octets;
}

function lireJson(partie) {
  return JSON.parse(new TextDecoder().decode(base64urlEnOctets(partie)));
}

async function chargerCles(equipe, forcer = false) {
  const maintenant = Date.now();
  if (!forcer && cacheCles.equipe === equipe && maintenant - cacheCles.lueLe < DUREE_CACHE_CLES_MS) {
    return cacheCles.cles;
  }
  let reponse;
  try {
    reponse = await fetch(`https://${equipe}/cdn-cgi/access/certs`);
  } catch {
    throw new ErreurAccess(503, "Clés Access injoignables");
  }
  if (!reponse.ok) throw new ErreurAccess(503, "Clés Access injoignables");
  const { keys } = await reponse.json();
  const cles = new Map();
  for (const jwk of keys || []) {
    if (jwk.kty !== "RSA" || !jwk.kid) continue;
    const cle = await crypto.subtle.importKey(
      "jwk",
      { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
    cles.set(jwk.kid, cle);
  }
  cacheCles = { equipe, cles, lueLe: maintenant };
  return cles;
}

// Pour les tests uniquement.
export function viderCacheCles() {
  cacheCles = { equipe: null, cles: new Map(), lueLe: 0 };
}

/**
 * Vérifie le jeton Cf-Access-Jwt-Assertion.
 * Renvoie { email } si tout est bon, sinon lève ErreurAccess (401, ou 503 si réglages vides).
 */
export async function verifierAccess(request, env) {
  const equipe = normaliserEquipe(env.ACCESS_TEAM_DOMAIN);
  const audience = String(env.ACCESS_AUD || "").trim();
  if (!equipe || !audience) throw new ErreurAccess(503, "Protection Access non configurée");

  const jeton = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!jeton) throw new ErreurAccess(401, "Jeton absent");

  const parties = jeton.split(".");
  if (parties.length !== 3) throw new ErreurAccess(401, "Jeton mal formé");

  let entete, contenu, signature;
  try {
    entete = lireJson(parties[0]);
    contenu = lireJson(parties[1]);
    signature = base64urlEnOctets(parties[2]);
  } catch {
    throw new ErreurAccess(401, "Jeton illisible");
  }
  if (entete.alg !== "RS256" || !entete.kid) throw new ErreurAccess(401, "Algorithme refusé");

  // 1. Signature
  let cles = await chargerCles(equipe);
  let cle = cles.get(entete.kid);
  if (!cle) {
    cles = await chargerCles(equipe, true); // clé peut-être renouvelée
    cle = cles.get(entete.kid);
  }
  if (!cle) throw new ErreurAccess(401, "Clé inconnue");
  const signe = new TextEncoder().encode(`${parties[0]}.${parties[1]}`);
  const valide = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", cle, signature, signe);
  if (!valide) throw new ErreurAccess(401, "Signature invalide");

  // 2. Audience
  const auds = Array.isArray(contenu.aud) ? contenu.aud : [contenu.aud];
  if (!auds.includes(audience)) throw new ErreurAccess(401, "Mauvaise audience");

  // 3. Émetteur
  if (contenu.iss !== `https://${equipe}`) throw new ErreurAccess(401, "Mauvais émetteur");

  // 4. Expiration (et date de début si présente)
  const maintenant = Math.floor(Date.now() / 1000);
  if (typeof contenu.exp !== "number" || contenu.exp <= maintenant) throw new ErreurAccess(401, "Jeton périmé");
  if (typeof contenu.nbf === "number" && contenu.nbf > maintenant + 60) throw new ErreurAccess(401, "Jeton pas encore valable");

  // Les jetons de service n'ont pas d'e-mail : on garde alors leur identifiant.
  return { email: contenu.email || contenu.common_name || "inconnu" };
}
