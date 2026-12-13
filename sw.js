'use strict';
/* =============================================================================
   ALBION FLIP - sw.js : "service worker" (permet d'installer l'appli et de
   l'ouvrir instantanément, même avec une connexion lente).
   - Les fichiers de l'appli sont gardés en cache sur l'appareil.
   - Les prix (API Albion Online Data) ne sont JAMAIS mis en cache : ils
     viennent toujours d'Internet, pour rester à jour.
   Quand tu modifies un fichier de l'appli, augmente le numéro de VERSION
   ci-dessous : les appareils téléchargeront la nouvelle version.
   ============================================================================= */
const VERSION = 'albion-flip-v2';

// Fichiers de l'application à garder sur l'appareil.
const FILES = ['./', './index.html', './style.css', './app.js', './items.js', './manifest.json',
  './icon.png', './icon-192.png', './icon-512.png', './icon-maskable-512.png'];

// Installation : on télécharge et range les fichiers de l'appli.
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

// Activation : on supprime les caches des anciennes versions.
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Requêtes : seuls les fichiers de l'appli (même site, GET) passent par le cache.
// Stratégie "réseau d'abord" : on prend la version en ligne si possible (et on met le cache
// à jour), sinon la copie en cache. Tout le reste (API, icônes du jeu) n'est pas touché.
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); }
        return res;
      })
      .catch(() => caches.match(req).then((r) => r || caches.match('./index.html')))
  );
});
