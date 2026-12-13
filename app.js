'use strict';
/* =============================================================================
   ALBION FLIP - app.js
   -----------------------------------------------------------------------------
   Rôle de ce fichier :
     1. Lire la liste des objets (fichier items.js, variable ITEM_DATA).
     2. Interroger l'API publique "Albion Online Data Project" environ chaque seconde.
     3. Comparer les prix entre les villes et afficher les achats/reventes rentables.

   Règles de sécurité appliquées partout dans ce fichier :
     - On n'utilise JAMAIS innerHTML : tout texte est inséré avec textContent,
       donc une donnée piégée venant de l'API ne peut pas devenir du code (pas de XSS).
     - Toutes les réponses de l'API sont vérifiées (format, ville connue, nombres valides).
     - Tous les réglages (formulaire et sauvegarde locale) sont validés et bornés.
     - Aucune clé secrète, aucun mot de passe, aucun cookie n'est utilisé.

   Organisation :
     A. Constantes (réglages fixes)
     B. Raccourcis vers les éléments de la page
     C. Chargement de la liste des objets
     D. Réglages de l'utilisateur (lecture, validation, sauvegarde)
     E. Requêtes vers l'API (paquets, limites, rafraîchissement)
     F. Calcul des opportunités de flip
     G. Affichage du tableau
     H. Démarrage
   ============================================================================= */

// Tout le code est enfermé dans une fonction appelée immédiatement :
// aucune variable n'est exposée globalement (rien ne peut être modifié depuis l'extérieur).
(function () {

  /* ===========================================================================
     A. CONSTANTES
     =========================================================================== */

  // Intervalle entre deux requêtes à l'API, en millisecondes.
  // L'API autorise au maximum 300 requêtes par 5 minutes, soit 1 par seconde en moyenne.
  // 1150 ms = environ 260 requêtes / 5 min : le plus rapide possible en restant sous la limite.
  // NE PAS descendre sous 1000 ms : l'API bloquerait le site (erreur 429).
  // Attention : ouvrir le site dans 2 onglets en même temps double le nombre de requêtes.
  const REFRESH_MS = 1150;

  // Adresse de l'API selon le serveur de jeu choisi.
  // Si tu ajoutes une adresse ici, ajoute-la aussi dans la CSP (index.html et serveur.ps1).
  const HOSTS = Object.freeze({
    europe: 'https://europe.albion-online-data.com',
    west: 'https://west.albion-online-data.com',
    east: 'https://east.albion-online-data.com'
  });

  // Villes comparées, avec leur nom exact tel que l'API l'attend.
  const CITIES = Object.freeze(['Bridgewatch', 'Martlock', 'Lymhurst', 'Fort Sterling', 'Thetford', 'Caerleon', 'Brecilien', 'Black Market']);

  // Traduction française des villes dont le nom change (les autres gardent leur nom).
  const CITY_FR = Object.freeze({ 'Black Market': 'Marché noir' });

  // Classe CSS de chaque ville (donne sa couleur dans le tableau, voir style.css).
  const CITY_CLASS = Object.freeze({
    'Bridgewatch': 'c-bw', 'Martlock': 'c-ml', 'Lymhurst': 'c-ly', 'Fort Sterling': 'c-fs',
    'Thetford': 'c-th', 'Caerleon': 'c-ca', 'Brecilien': 'c-br', 'Black Market': 'c-bm'
  });

  // Le Marché noir ne vend rien aux joueurs : on ne peut que lui revendre.
  const BLACK_MARKET = 'Black Market';

  // Frais de mise en vente d'un ordre de vente (2,5 %), en plus de la taxe.
  const SETUP_FEE = 0.025;

  // Nombre maximum de lignes affichées dans le tableau (au-delà, la page ralentit).
  const MAX_ROWS = 300;

  // L'API refuse les adresses de plus de 4096 caractères : on garde une marge.
  const MAX_URL = 4000;

  // Limites officielles de l'API : 180 requêtes / minute et 300 / 5 minutes.
  // On se fixe des limites plus basses par sécurité (le site en fait 100 / 5 min en temps normal).
  const LIMIT_1M = 150;
  const LIMIT_5M = 270;

  // Format autorisé d'un identifiant d'objet, ex. "T4_BAG" ou "T6_MAIN_SWORD@2".
  const ID_RE = /^T[1-8]_[A-Z0-9_]+(@[1-4])?$/;

  // Nom de la case de sauvegarde des réglages dans le navigateur (localStorage).
  const STORE_KEY = 'albionFlipSettings.v2';

  /* ===========================================================================
     B. RACCOURCIS VERS LES ÉLÉMENTS DE LA PAGE
     =========================================================================== */

  // $('xxx') renvoie l'élément HTML qui a l'id "xxx".
  const $ = (id) => document.getElementById(id);

  // Tous les éléments utilisés, récupérés une seule fois au démarrage.
  const el = {
    status: $('status'),       // texte d'état en haut à droite
    nojs: $('nojs'),           // message d'aide affiché si le script ne se charge pas
    region: $('region'),       // choix du serveur de jeu
    category: $('category'),   // choix de la catégorie d'objets
    tier: $('tier'),           // filtre de tier
    enchant: $('enchant'),     // filtre d'enchantement
    quality: $('quality'),     // qualité des objets
    mode: $('mode'),           // façon de revendre (immédiate ou ordre)
    sort: $('sort'),           // ordre du tableau (rentabilité ou profit)
    minProfit: $('minProfit'), // profit minimum par objet
    minRoi: $('minRoi'),       // rentabilité minimum en %
    maxAge: $('maxAge'),       // âge maximum d'un prix, en minutes
    search: $('search'),       // recherche par nom
    premium: $('premium'),     // case "Premium"
    cities: $('cities'),       // zone des cases à cocher des villes
    rows: $('rows'),           // corps du tableau des résultats
    empty: $('empty')          // message "aucune opportunité"
  };

  // Si on arrive ici, le script fonctionne : on cache le message d'aide.
  el.nojs.classList.add('hidden');

  /* ===========================================================================
     C. CHARGEMENT DE LA LISTE DES OBJETS (depuis items.js)
     =========================================================================== */

  // CATS : clé de catégorie -> { label: nom affiché, items: liste d'objets }
  const CATS = new Map();

  for (const c of ITEM_DATA.categories) {
    const list = [];
    for (const [id, name] of c.items) {
      // On ignore toute entrée qui n'a pas le bon format (prudence).
      if (typeof id !== 'string' || !ID_RE.test(id) || typeof name !== 'string') continue;
      // On extrait le tier (chiffre après "T") et l'enchantement (chiffre après "@", 0 sinon).
      const m = /^T(\d)_.*?(?:@(\d))?$/.exec(id);
      list.push({ id, name, tier: Number(m[1]), enchant: m[2] ? Number(m[2]) : 0 });
    }
    CATS.set(c.key, { label: c.label, items: list });

    // On ajoute la catégorie dans la liste déroulante (texte inséré avec textContent).
    const o = document.createElement('option');
    o.value = c.key;
    o.textContent = c.label + ' (' + list.length + ')';
    el.category.appendChild(o);
  }

  // Catégorie spéciale "Toutes les catégories" : regroupe tous les objets.
  // Elle est placée en tête de la liste déroulante.
  // Attention : avec ~9 000 objets, un tour complet de tous les prix prend environ 2 à 3 minutes
  // (l'API limite le nombre de requêtes). Filtrer par tier ou enchantement accélère beaucoup.
  {
    const all = [];
    for (const c of CATS.values()) all.push(...c.items);
    CATS.set('tous', { label: 'Toutes les catégories', items: all });
    const o = document.createElement('option');
    o.value = 'tous';
    o.textContent = 'Toutes les catégories (' + all.length + ')';
    el.category.insertBefore(o, el.category.firstChild);
  }

  /* ===========================================================================
     D. RÉGLAGES DE L'UTILISATEUR
     =========================================================================== */

  // Valeurs utilisées la toute première fois.
  // Les prix de l'API sont envoyés par les joueurs : beaucoup datent de quelques heures.
  // On accepte donc par défaut les prix de moins de 6 h (360 min), sinon le tableau reste vide.
  const DEFAULTS = {
    region: 'europe', category: 'sac', tier: '0', enchant: '-1', quality: '1', mode: 'instant', sort: 'roi',
    minProfit: 1000, minRoi: 3, maxAge: 360, premium: false, search: '', cities: CITIES.slice()
  };

  // Transforme v en nombre entier compris entre min et max (sinon renvoie def).
  function clampInt(v, min, max, def) {
    const n = Math.floor(Number(v));
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
  }

  // Renvoie v seulement si c'est une des options de la liste déroulante, sinon def.
  // Empêche d'injecter une valeur inventée (ex. une fausse région).
  function pick(selectEl, v, def) {
    return Array.from(selectEl.options).some((o) => o.value === v) ? v : def;
  }

  // Valide et nettoie un objet de réglages, quelle que soit sa provenance.
  function sanitize(s) {
    s = (s && typeof s === 'object') ? s : {};
    return {
      region: pick(el.region, String(s.region), DEFAULTS.region),
      category: pick(el.category, String(s.category), DEFAULTS.category),
      tier: pick(el.tier, String(s.tier), DEFAULTS.tier),
      enchant: pick(el.enchant, String(s.enchant), DEFAULTS.enchant),
      quality: pick(el.quality, String(s.quality), DEFAULTS.quality),
      mode: pick(el.mode, String(s.mode), DEFAULTS.mode),
      sort: pick(el.sort, String(s.sort), DEFAULTS.sort),
      minProfit: clampInt(s.minProfit, 0, 100000000, DEFAULTS.minProfit),
      minRoi: clampInt(s.minRoi, 0, 1000, DEFAULTS.minRoi),
      maxAge: clampInt(s.maxAge, 1, 1440, DEFAULTS.maxAge),
      premium: s.premium === true,
      search: typeof s.search === 'string' ? s.search.slice(0, 50) : '',
      // On ne garde que les villes connues.
      cities: Array.isArray(s.cities) ? CITIES.filter((c) => s.cities.includes(c)) : DEFAULTS.cities.slice()
    };
  }

  // Relit les réglages sauvegardés (ou les valeurs par défaut si rien / illisible).
  function load() {
    try { return sanitize(JSON.parse(localStorage.getItem(STORE_KEY) || '{}')); } catch (e) { return sanitize({}); }
  }

  // Sauvegarde les réglages dans le navigateur pour la prochaine visite.
  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(settings)); } catch (e) { /* stockage indisponible : on ignore */ }
  }

  // Crée une case à cocher par ville.
  for (const c of CITIES) {
    const lab = document.createElement('label');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.value = c;
    lab.className = 'chip ' + CITY_CLASS[c];   // bouton coloré à la couleur de la ville
    lab.appendChild(cb);
    lab.appendChild(span('', CITY_FR[c] || c));
    el.cities.appendChild(lab);
  }

  // Réglages en cours d'utilisation.
  let settings = load();

  // Noms des champs simples du formulaire (ceux qui ont une propriété .value).
  const FIELDS = ['region', 'category', 'tier', 'enchant', 'quality', 'mode', 'sort', 'minProfit', 'minRoi', 'maxAge', 'search'];

  // Recopie les réglages dans le formulaire.
  function applyToForm() {
    for (const k of FIELDS) el[k].value = String(settings[k]);
    el.premium.checked = settings.premium;
    for (const cb of el.cities.querySelectorAll('input')) cb.checked = settings.cities.includes(cb.value);
  }

  // Lit le formulaire, valide, sauvegarde, puis met à jour les requêtes et l'affichage.
  function readForm() {
    const raw = {};
    for (const k of FIELDS) raw[k] = el[k].value;
    raw.premium = el.premium.checked;
    raw.cities = Array.from(el.cities.querySelectorAll('input')).filter((cb) => cb.checked).map((cb) => cb.value);

    const prev = settings;
    settings = sanitize(raw);
    save();

    // Changement de serveur : les prix d'avant ne sont plus valables.
    if (prev.region !== settings.region) cache.clear();

    // Si la liste d'objets ou de villes à demander change, on refait les paquets
    // et on lance une requête tout de suite.
    if (prev.region !== settings.region || prev.category !== settings.category || prev.tier !== settings.tier ||
        prev.enchant !== settings.enchant || prev.quality !== settings.quality || prev.cities.join() !== settings.cities.join()) {
      rebuildChunks();
      schedule(0);
    }
    render();
  }

  applyToForm();
  // Un seul écouteur pour tout le panneau : tout changement relit le formulaire.
  document.querySelector('.panel').addEventListener('change', readForm);
  // La recherche se met à jour à chaque lettre tapée.
  el.search.addEventListener('input', readForm);

  /* ===========================================================================
     E. REQUÊTES VERS L'API
     ---------------------------------------------------------------------------
     Une catégorie peut contenir des milliers d'objets, mais une adresse d'API
     est limitée à ~4000 caractères. On découpe donc les objets en "paquets"
     (chunks). Environ chaque seconde, on demande UN paquet, à tour de rôle,
     en alternant avec les objets rentables déjà affichés (priorité).
     Petite sélection = 1 paquet = tout est rafraîchi environ chaque seconde.
     =========================================================================== */

  const cache = new Map(); // derniers prix connus : "id|ville|qualité" -> enregistrement validé
  let chunks = [];         // liste des paquets d'identifiants
  let chunkIdx = 0;        // prochain paquet à demander
  let turn = 0;            // compteur de requêtes : 1 sur 3 sert aux objets rentables affichés
  let hotIds = [];         // objets actuellement rentables (remplie par render())
  let timer = null;        // minuterie de la prochaine requête
  let inFlight = null;     // requête en cours (pour pouvoir l'annuler)
  let backoff = 0;         // attente supplémentaire si l'API dit "trop de requêtes"
  const sent = [];         // heures des requêtes envoyées (pour respecter les limites)

  // Objets correspondant à la catégorie + tier + enchantement choisis.
  function selectedItems() {
    const cat = CATS.get(settings.category);
    const t = Number(settings.tier), e = Number(settings.enchant);
    return cat.items.filter((it) => (t === 0 || it.tier === t) && (e === -1 || it.enchant === e));
  }

  // Fin de l'adresse : villes et qualité demandées (tout est encodé pour l'URL).
  function queryString() {
    return '.json?locations=' + settings.cities.map(encodeURIComponent).join(',') + '&qualities=' + encodeURIComponent(settings.quality);
  }

  // Découpe les objets sélectionnés en paquets dont l'adresse reste sous MAX_URL caractères.
  function rebuildChunks() {
    const base = HOSTS[settings.region].length + '/api/v2/stats/prices/'.length + queryString().length;
    chunks = [];
    let cur = [], len = base;
    for (const it of selectedItems()) {
      // Longueur réelle une fois encodée ("@" devient "%40") + la virgule.
      const add = encodeURIComponent(it.id).length + 1;
      if (cur.length && len + add > MAX_URL) { chunks.push(cur); cur = []; len = base; }
      cur.push(it.id);
      len += add;
    }
    if (cur.length) chunks.push(cur);
    chunkIdx = 0;
  }

  // Vrai si on peut envoyer une requête sans dépasser nos limites.
  function canSend(now) {
    // On oublie les requêtes de plus de 5 minutes.
    while (sent.length && now - sent[0] > 300000) sent.shift();
    const lastMin = sent.filter((t) => now - t < 60000).length;
    return lastMin < LIMIT_1M && sent.length < LIMIT_5M;
  }

  // Programme la prochaine requête dans "ms" millisecondes (annule la précédente).
  function schedule(ms) {
    clearTimeout(timer);
    timer = setTimeout(tick, ms);
  }

  // Met à jour le texte d'état (vert si ok, rouge sinon).
  function setStatus(text, ok) {
    el.status.textContent = text;
    el.status.className = 'status ' + (ok ? 'ok' : 'err');
  }

  // Convertit un prix de l'API en entier sûr (0 si absent ou bizarre).
  const toNum = (v) => (Number.isFinite(v) && v >= 0 && v < 1e13 ? Math.floor(v) : 0);

  // Convertit une date de l'API (heure UTC sans fuseau, ex. "2026-12-13T12:00:00")
  // en millisecondes. L'API renvoie "0001-01-01..." quand il n'y a pas de prix : on renvoie 0.
  const toDate = (v) => {
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(v) || v.startsWith('0001')) return 0;
    const t = Date.parse(v.slice(0, 19) + 'Z');
    return Number.isFinite(t) ? t : 0;
  };

  // Vérifie la réponse de l'API et range les prix valides dans le cache.
  // "requested" = identifiants demandés : tout objet non demandé est ignoré.
  function ingest(data, requested) {
    if (!Array.isArray(data)) throw new Error('réponse inattendue');
    for (const r of data) {
      if (!r || typeof r !== 'object') continue;
      const id = r.item_id, city = r.city, q = r.quality;
      if (typeof id !== 'string' || !requested.has(id) || !CITIES.includes(city) || !Number.isInteger(q) || q < 1 || q > 5) continue;
      cache.set(id + '|' + city + '|' + q, {
        id, city, q,
        sell: toNum(r.sell_price_min),         // prix de vente le plus bas = prix pour acheter tout de suite
        sellDate: toDate(r.sell_price_min_date),
        buy: toNum(r.buy_price_max),           // ordre d'achat le plus haut = prix pour revendre tout de suite
        buyDate: toDate(r.buy_price_max_date)
      });
    }
  }

  // Une "tournée" : demande un paquet à l'API, range les prix, réaffiche, puis reprogramme.
  async function tick() {
    // Onglet caché : on se met en pause pour ne pas consommer l'API pour rien.
    if (document.hidden) { setStatus('En pause (onglet caché)', true); return; }

    const now = Date.now();
    if (!chunks.length || !settings.cities.length) {
      setStatus('Choisis au moins une ville et un objet', false);
      render();
      return schedule(REFRESH_MS);
    }
    if (!canSend(now)) { setStatus('Limite de l\'API atteinte, attente…', false); return schedule(REFRESH_MS); }

    // Choix du paquet à demander :
    //  - s'il y a plusieurs paquets, une requête sur trois sert à réactualiser en priorité
    //    les objets rentables affichés dans le tableau (ils restent ainsi à jour toutes les ~3,5 s) ;
    //  - sinon on demande le paquet suivant, à tour de rôle.
    let ids;
    turn = (turn + 1) % 3;
    if (turn === 0 && chunks.length > 1 && hotIds.length) {
      ids = hotIds;
    } else {
      if (chunkIdx >= chunks.length) chunkIdx = 0;
      ids = chunks[chunkIdx];
      chunkIdx = (chunkIdx + 1) % chunks.length;
    }
    const url = HOSTS[settings.region] + '/api/v2/stats/prices/' + ids.map(encodeURIComponent).join(',') + queryString();

    // Une seule requête à la fois : on annule l'éventuelle précédente.
    if (inFlight) inFlight.abort();
    const ctrl = new AbortController();
    inFlight = ctrl;
    // Abandon automatique au bout de 10 s si l'API ne répond pas.
    const to = setTimeout(() => ctrl.abort(), 10000);
    sent.push(now);

    try {
      // credentials 'omit' : aucun cookie envoyé ; no-referrer : l'API ne voit pas d'où vient la requête.
      const res = await fetch(url, { signal: ctrl.signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' });

      // 429 = "trop de requêtes" : on attend de plus en plus longtemps (10 s, 20 s, 40 s, 60 s max).
      if (res.status === 429) {
        backoff = Math.min(60000, backoff ? backoff * 2 : 10000);
        setStatus('Trop de requêtes, nouvel essai dans ' + Math.round(backoff / 1000) + ' s', false);
        return schedule(backoff);
      }
      if (!res.ok) throw new Error('HTTP ' + res.status);

      ingest(await res.json(), new Set(ids));
      backoff = 0;

      // Durée d'un tour complet de tous les paquets (+50 % si on alterne avec les objets rentables).
      const perChunk = (chunks.length > 1 && hotIds.length ? 1.5 : 1) * REFRESH_MS / 1000;
      const cycle = Math.round(chunks.length * perChunk);
      setStatus('En direct' + (chunks.length > 1
        ? ' · tour complet en ' + cycle + ' s'
        : ' · toutes les ' + String(REFRESH_MS / 1000).replace('.', ',') + ' s'), true);
      render();
    } catch (e) {
      // Requête annulée parce qu'une plus récente l'a remplacée : rien à faire.
      if (ctrl.signal.aborted && inFlight !== ctrl) return;
      setStatus('Connexion à l\'API impossible, nouvel essai…', false);
    } finally {
      clearTimeout(to);
      if (inFlight === ctrl) inFlight = null;
    }
    schedule(REFRESH_MS);
  }

  // Quand l'onglet redevient visible, on relance tout de suite.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) schedule(0); });

  /* ===========================================================================
     F. CALCUL DES OPPORTUNITÉS DE FLIP
     ---------------------------------------------------------------------------
     Pour chaque objet, pour chaque ville de départ A et ville d'arrivée B :
       - Achat à A au prix de vente le plus bas (achat immédiat).
       - Revente à B :
           * "Vente immédiate" : à l'ordre d'achat le plus haut de B, moins la taxe.
           * "Ordre de vente"  : 1 argent sous le prix le plus bas de B,
                                 moins la taxe et les 2,5 % de frais d'ordre.
       - Profit = revente nette - achat. Rentabilité = profit / achat.
     Taxe du marché : 4 % avec Premium, 8 % sans.
     =========================================================================== */

  // Formatage des nombres à la française (ex. 12 345).
  const fmt = new Intl.NumberFormat('fr-FR');

  // Transforme une date en texte lisible ("il y a 5 min").
  function ageText(t, now) {
    const m = Math.max(0, Math.round((now - t) / 60000));
    return m < 1 ? "à l'instant" : m < 60 ? 'il y a ' + m + ' min' : 'il y a ' + Math.floor(m / 60) + ' h ' + (m % 60) + ' min';
  }

  function computeOpportunities() {
    const now = Date.now();
    const maxAge = settings.maxAge * 60000;          // âge maximum d'un prix, en ms
    const tax = settings.premium ? 0.04 : 0.08;
    const q = Number(settings.quality);
    const needle = settings.search.trim().toLocaleLowerCase('fr'); // texte recherché
    const fresh = (t) => t > 0 && now - t <= maxAge;  // le prix est-il assez récent ?
    const out = [];
    let known = 0;   // nombre de prix reçus pour la sélection (sert au message d'aide)

    for (const it of selectedItems()) {
      // Filtre de recherche (sur le nom français ou l'identifiant).
      if (needle && !it.name.toLocaleLowerCase('fr').includes(needle) && !it.id.toLowerCase().includes(needle)) continue;

      // Prix connus de cet objet dans les villes cochées.
      const recs = [];
      for (const c of settings.cities) {
        const r = cache.get(it.id + '|' + c + '|' + q);
        if (r) { recs.push(r); known++; }
      }

      for (const src of recs) {
        // On ne peut pas acheter au Marché noir, et il faut un prix d'achat récent.
        if (src.city === BLACK_MARKET || !src.sell || !fresh(src.sellDate)) continue;

        for (const dst of recs) {
          if (dst.city === src.city) continue;
          let price, date, net;
          if (settings.mode === 'instant') {
            // Revente immédiate à l'ordre d'achat le plus haut.
            if (!dst.buy || !fresh(dst.buyDate)) continue;
            price = dst.buy;
            date = dst.buyDate;
            net = price * (1 - tax);
          } else {
            // Ordre de vente juste sous le moins cher (impossible au Marché noir).
            if (dst.city === BLACK_MARKET || !dst.sell || !fresh(dst.sellDate)) continue;
            price = dst.sell - 1;
            date = dst.sellDate;
            net = price * (1 - tax - SETUP_FEE);
          }
          const profit = Math.floor(net - src.sell);
          const roi = profit / src.sell * 100;
          // On ne garde que ce qui dépasse les seuils choisis.
          if (profit < settings.minProfit || roi < settings.minRoi) continue;
          out.push({ it, src, dst, price, date, profit, roi });
        }
      }
    }

    // Tri choisi par l'utilisateur, du meilleur au moins bon, limité à MAX_ROWS lignes :
    //  - "roi"    : meilleure rentabilité (%) en premier (à égalité, le plus gros profit) ;
    //  - "profit" : plus gros profit par objet en premier (à égalité, la meilleure rentabilité).
    if (settings.sort === 'roi') out.sort((a, b) => b.roi - a.roi || b.profit - a.profit);
    else out.sort((a, b) => b.profit - a.profit || b.roi - a.roi);
    return { list: out.slice(0, MAX_ROWS), now, known };
  }

  /* ===========================================================================
     G. AFFICHAGE DU TABLEAU (uniquement avec textContent, jamais innerHTML)
     =========================================================================== */

  // Crée un <span> avec une classe CSS et un texte.
  function span(cls, text) {
    const s = document.createElement('span');
    if (cls) s.className = cls;
    s.textContent = text;
    return s;
  }

  // Crée une cellule <td> avec une classe CSS facultative.
  function td(cls) {
    const c = document.createElement('td');
    if (cls) c.className = cls;
    return c;
  }

  // Cellule "ville" : nom (coloré), prix, et âge du prix (en jaune s'il est un peu vieux).
  // "label" sert à l'affichage en cartes sur téléphone.
  function cityCell(city, price, date, now, maxAge, label) {
    const c = td('cityCell');
    c.dataset.label = label;
    c.appendChild(span('city ' + CITY_CLASS[city], CITY_FR[city] || city));
    c.appendChild(span('sub', fmt.format(price) + ' argent'));
    c.appendChild(span('sub' + (now - date > maxAge / 2 ? ' old' : ''), ageText(date, now)));
    return c;
  }

  // Reconstruit tout le tableau à partir du cache.
  function render() {
    const { list, now, known } = computeOpportunities();
    const maxAge = settings.maxAge * 60000;
    // On prépare les lignes hors de la page puis on les insère d'un coup (plus rapide).
    const frag = document.createDocumentFragment();

    for (const o of list) {
      const tr = document.createElement('tr');

      // Colonne 1 : icône + nom de l'objet + tier.enchantement
      const c1 = td();
      const box = document.createElement('div');
      box.className = 'item';
      const img = document.createElement('img');
      img.alt = '';
      img.loading = 'lazy';                 // l'image ne se charge que si elle est visible
      img.referrerPolicy = 'no-referrer';
      img.width = 40;
      img.height = 40;
      // Si l'icône ne charge pas, on la cache (au lieu d'une image cassée).
      img.addEventListener('error', () => { img.style.visibility = 'hidden'; });
      // Icône officielle du jeu (l'identifiant a été validé, et il est encodé).
      img.src = 'https://render.albiononline.com/v1/item/' + encodeURIComponent(o.it.id) + '.png?size=40&quality=' + encodeURIComponent(settings.quality);
      box.appendChild(img);
      const txt = document.createElement('div');
      txt.appendChild(span('name', o.it.name));
      txt.appendChild(span('tier t' + o.it.tier, 'T' + o.it.tier + '.' + o.it.enchant));
      box.appendChild(txt);
      c1.appendChild(box);
      tr.appendChild(c1);

      // Colonne 2 : où acheter. Colonne 3 : flèche. Colonne 4 : où revendre.
      tr.appendChild(cityCell(o.src.city, o.src.sell, o.src.sellDate, now, maxAge, 'Acheter à'));
      const ca = td('arrow');                 // flèche entre les deux villes
      ca.textContent = '→';
      ca.setAttribute('aria-hidden', 'true');
      tr.appendChild(ca);
      tr.appendChild(cityCell(o.dst.city, o.price, o.date, now, maxAge, 'Revendre à'));

      // Colonne 5 : profit par objet.
      const c4 = td('num');
      c4.dataset.label = 'Profit';
      c4.appendChild(span('profit', '+' + fmt.format(o.profit)));
      tr.appendChild(c4);

      // Colonne 6 : rentabilité en % (virgule à la française) + petite barre de couleur
      // (pleine à partir de 50 %). La largeur passe par une propriété CSSOM, autorisée par la CSP.
      const c5 = td('num');
      c5.dataset.label = 'Rentabilité';
      c5.appendChild(span('roi', o.roi.toFixed(1).replace('.', ',') + ' %'));
      const bar = document.createElement('span');
      bar.className = 'bar';
      const fill = document.createElement('span');
      fill.style.width = Math.min(100, Math.max(4, o.roi * 2)) + '%';
      bar.appendChild(fill);
      c5.appendChild(bar);
      tr.appendChild(c5);

      frag.appendChild(tr);
    }

    el.rows.replaceChildren(frag);                           // remplace l'ancien contenu

    // Mémorise les objets rentables affichés (sans doublon) pour les réactualiser en priorité,
    // en restant sous la longueur maximale d'adresse de l'API.
    const base = HOSTS[settings.region].length + '/api/v2/stats/prices/'.length + queryString().length;
    let len = base;
    const seen = new Set();
    hotIds = [];
    for (const o of list) {
      if (seen.has(o.it.id)) continue;
      const add = encodeURIComponent(o.it.id).length + 1;
      if (len + add > MAX_URL) break;
      seen.add(o.it.id);
      hotIds.push(o.it.id);
      len += add;
    }
    el.empty.classList.toggle('hidden', list.length > 0);    // message si tableau vide
    // Texte du message selon la situation : pas encore de prix, ou filtres trop stricts.
    el.empty.textContent = known === 0
      ? 'Chargement des prix… (les premiers résultats arrivent en quelques secondes)'
      : 'Aucune opportunité rentable avec ces filtres (' + known + ' prix reçus). ' +
        'Essaie d\'augmenter « Prix max. âge », de baisser le profit ou la rentabilité minimum, ' +
        'ou de changer de catégorie (les sacs, capes et équipements donnent plus de résultats que les ressources).';
  }

  /* ===========================================================================
     H. DÉMARRAGE
     =========================================================================== */
  // Enregistre le service worker (sw.js) : rend l'appli installable sur PC et téléphone.
  // Il ne fonctionne qu'en https (ou sur localhost) ; ailleurs on l'ignore simplement.
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(() => { /* pas grave : le site marche sans */ });
  }

  rebuildChunks(); // prépare les paquets d'objets
  render();        // affiche le tableau (vide au début)
  schedule(0);     // première requête immédiate, puis environ chaque seconde
})();
