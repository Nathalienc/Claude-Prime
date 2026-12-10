// Tests sans bibliothèque : node --test (Node 20+), WebCrypto de Node.
// On fabrique une vraie paire de clés RSA, on sert la clé publique comme le ferait
// https://<équipe>/cdn-cgi/access/certs, et on signe des jetons de test.

import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { viderCacheCles } from "../src/access.js";

const EQUIPE = "equipe-test.cloudflareaccess.com";
const AUD = "aud-de-test-0123456789abcdef";
const EMAIL = "nathalie@example.com";

// --- clés et jetons -------------------------------------------------------
const algo = { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" };
const bonnesCles = await crypto.subtle.generateKey(algo, true, ["sign", "verify"]);
const autresCles = await crypto.subtle.generateKey(algo, true, ["sign", "verify"]); // clé d'un fraudeur
const jwkPublique = { ...(await crypto.subtle.exportKey("jwk", bonnesCles.publicKey)), kid: "cle-1" };

const b64url = (octets) => Buffer.from(octets).toString("base64url");
const enc = (obj) => b64url(new TextEncoder().encode(JSON.stringify(obj)));

async function signer(contenu, { cle = bonnesCles.privateKey, kid = "cle-1" } = {}) {
  const tete = enc({ alg: "RS256", kid, typ: "JWT" });
  const corps = enc(contenu);
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", cle, new TextEncoder().encode(`${tete}.${corps}`));
  return `${tete}.${corps}.${b64url(new Uint8Array(sig))}`;
}

const maintenant = () => Math.floor(Date.now() / 1000);
const contenuValide = (plus = {}) => ({
  aud: [AUD], iss: `https://${EQUIPE}`, email: EMAIL, sub: "abc", iat: maintenant(), exp: maintenant() + 3600, ...plus,
});

// --- faux environnement ---------------------------------------------------
function fauxKV() {
  const donnees = new Map();
  return {
    donnees,
    async put(k, v, o = {}) { donnees.set(k, { valeur: v, metadata: o.metadata }); },
    async get(k) { return donnees.has(k) ? donnees.get(k).valeur : null; },
    async delete(k) { donnees.delete(k); },
    async list() { return { keys: [...donnees.keys()].sort().map((name) => ({ name })), list_complete: true }; },
  };
}

let env, appelsCerts;
beforeEach(() => {
  viderCacheCles();
  appelsCerts = [];
  env = { ACCESS_TEAM_DOMAIN: EQUIPE, ACCESS_AUD: AUD, CONTENUS: fauxKV() };
  globalThis.fetch = async (url) => {
    appelsCerts.push(String(url));
    if (String(url) === `https://${EQUIPE}/cdn-cgi/access/certs`) {
      return new Response(JSON.stringify({ keys: [jwkPublique] }), { headers: { "Content-Type": "application/json" } });
    }
    return new Response("inconnu", { status: 404 });
  };
});

const modifier = (jeton, nom = "accueil", texte = "Bonjour") =>
  worker.fetch(
    new Request(`https://claude-prime-edition.example.workers.dev/edition/contenus/${nom}`, {
      method: "PUT", body: texte, headers: jeton ? { "Cf-Access-Jwt-Assertion": jeton } : {},
    }),
    env,
  );

// --- les 5 cas demandés ---------------------------------------------------
test("sans jeton → 401, rien d'enregistré", async () => {
  const r = await modifier(null);
  assert.equal(r.status, 401);
  assert.equal(env.CONTENUS.donnees.size, 0);
});

test("faux jeton (texte quelconque) → 401", async () => {
  const r = await modifier("pas.un.jeton");
  assert.equal(r.status, 401);
  assert.equal(env.CONTENUS.donnees.size, 0);
});

test("faux jeton (bien formé mais signé par une autre clé) → 401", async () => {
  const r = await modifier(await signer(contenuValide(), { cle: autresCles.privateKey }));
  assert.equal(r.status, 401);
  assert.equal(env.CONTENUS.donnees.size, 0);
});

test("faux jeton (contenu changé après signature) → 401", async () => {
  const vrai = await signer(contenuValide());
  const [t, , s] = vrai.split(".");
  const r = await modifier(`${t}.${enc(contenuValide({ email: "pirate@example.com" }))}.${s}`);
  assert.equal(r.status, 401);
});

test("mauvaise audience → 401", async () => {
  const r = await modifier(await signer(contenuValide({ aud: ["une-autre-application"] })));
  assert.equal(r.status, 401);
  assert.equal(env.CONTENUS.donnees.size, 0);
});

test("jeton périmé → 401", async () => {
  const r = await modifier(await signer(contenuValide({ iat: maintenant() - 7200, exp: maintenant() - 10 })));
  assert.equal(r.status, 401);
  assert.equal(env.CONTENUS.donnees.size, 0);
});

test("bon jeton → 200, contenu enregistré, e-mail noté mais pas affiché", async () => {
  const r = await modifier(await signer(contenuValide()), "accueil", "Nouveau texte");
  assert.equal(r.status, 200);
  const corps = await r.text();
  assert.ok(!corps.includes(EMAIL), "l'e-mail ne doit pas apparaître dans la réponse");
  const enr = env.CONTENUS.donnees.get("accueil");
  assert.equal(enr.valeur, "Nouveau texte");
  assert.equal(enr.metadata.modifiePar, EMAIL);
  assert.deepEqual(appelsCerts, [`https://${EQUIPE}/cdn-cgi/access/certs`]);

  // La lecture publique renvoie le texte, sans l'e-mail.
  const lecture = await worker.fetch(new Request("https://x.workers.dev/contenus/accueil"), env);
  assert.equal(lecture.status, 200);
  const texte = await lecture.text();
  assert.equal(texte, "Nouveau texte");
  assert.ok(!texte.includes(EMAIL));
});

// --- page d'édition ----------------------------------------------------------
test("page /edition/ : 401 sans jeton, formulaire avec bon jeton, sans e-mail", async () => {
  const sans = await worker.fetch(new Request("https://x.workers.dev/edition/"), env);
  assert.equal(sans.status, 401);
  const avec = await worker.fetch(new Request("https://x.workers.dev/edition/", { headers: { "Cf-Access-Jwt-Assertion": await signer(contenuValide()) } }), env);
  assert.equal(avec.status, 200);
  const page = await avec.text();
  assert.match(page, /<form/);
  assert.ok(!page.includes(EMAIL));
});

test("page d'accueil publique sans connexion → 200", async () => {
  const r = await worker.fetch(new Request("https://x.workers.dev/"), env);
  assert.equal(r.status, 200);
});

test("/contenus liste les noms, sans e-mail ni journal", async () => {
  const vide = await worker.fetch(new Request("https://x.workers.dev/contenus"), env);
  assert.equal(vide.status, 200);
  assert.match(await vide.text(), /Aucun contenu/);

  await modifier(await signer(contenuValide()), "accueil", "Bonjour");
  await worker.fetch(new Request("https://x.workers.dev/edition/contenus/accueil", { method: "DELETE", headers: { "Cf-Access-Jwt-Assertion": await signer(contenuValide()) } }), env);
  await modifier(await signer(contenuValide()), "horaires", "9h-18h");
  const r = await worker.fetch(new Request("https://x.workers.dev/contenus/"), env);
  const page = await r.text();
  assert.match(page, /href="\/contenus\/horaires"/);
  assert.ok(!page.includes("_journal"));
  assert.ok(!page.includes(EMAIL));
});

// --- cas en plus -----------------------------------------------------------
test("réglages vides → 503", async () => {
  env.ACCESS_AUD = "";
  assert.equal((await modifier(await signer(contenuValide()))).status, 503);
  env.ACCESS_AUD = AUD;
  env.ACCESS_TEAM_DOMAIN = "";
  assert.equal((await modifier(await signer(contenuValide()))).status, 503);
});

test("mauvais émetteur (iss) → 401", async () => {
  const r = await modifier(await signer(contenuValide({ iss: "https://autre-equipe.cloudflareaccess.com" })));
  assert.equal(r.status, 401);
});

test("algorithme « none » → 401", async () => {
  const jeton = `${enc({ alg: "none", kid: "cle-1" })}.${enc(contenuValide())}.`;
  assert.equal((await modifier(jeton)).status, 401);
});

test("variantes du chemin (/Edition/, /%65dition/) restent protégées", async () => {
  for (const chemin of ["/Edition/contenus/accueil", "/%65dition/contenus/accueil", "//edition/contenus/accueil", "/edition"]) {
    const r = await worker.fetch(new Request(`https://x.workers.dev${chemin}`, { method: "PUT", body: "x" }), env);
    assert.equal(r.status, 401, chemin);
  }
});

test("hors /edition/, aucune modification possible → 405", async () => {
  const r = await worker.fetch(new Request("https://x.workers.dev/contenus/accueil", { method: "PUT", body: "x" }), env);
  assert.equal(r.status, 405);
  assert.equal(env.CONTENUS.donnees.size, 0);
});

test("suppression avec bon jeton → trace avec l'e-mail", async () => {
  await modifier(await signer(contenuValide()));
  const r = await worker.fetch(
    new Request("https://x.workers.dev/edition/contenus/accueil", { method: "DELETE", headers: { "Cf-Access-Jwt-Assertion": await signer(contenuValide()) } }),
    env,
  );
  assert.equal(r.status, 200);
  assert.ok(!(await r.text()).includes(EMAIL));
  assert.equal(env.CONTENUS.donnees.has("accueil"), false);
  const trace = [...env.CONTENUS.donnees.entries()].find(([k]) => k.startsWith("_journal:"));
  assert.equal(trace[1].metadata.modifiePar, EMAIL);
});
