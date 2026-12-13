# Albion Flip

Application web pour trouver les **achats / reventes rentables entre les villes d'Albion Online**.
Les prix viennent de l'API publique [Albion Online Data Project](https://www.albion-online-data.com/)
et se mettent à jour environ chaque seconde.

## Utiliser l'appli

Ouvre le lien du site, puis installe-la :

- **PC (Brave, Chrome, Edge)** : icône « Installer » à droite de la barre d'adresse.
- **Android** : menu ⋮ puis « Installer l'application » ou « Ajouter à l'écran d'accueil ».
- **iPhone (Safari)** : bouton Partager puis « Sur l'écran d'accueil ».

## Comment ça marche

- Choisis le serveur, la catégorie, le tier, l'enchantement et la qualité.
- Le tableau indique où **acheter** et où **revendre**, avec le profit après taxes.
- « Trier par » : rentabilité (%) ou profit par objet.
- Vérifie toujours le prix en jeu avant d'acheter : les prix sont envoyés par les joueurs.

## Fichiers

| Fichier | Rôle |
| --- | --- |
| `index.html` | Structure de la page |
| `style.css` | Apparence |
| `app.js` | Programme (requêtes à l'API, calcul des flips, affichage) |
| `items.js` | Liste des objets avec leurs noms en français |
| `sw.js` | Service worker (installation de l'appli) |
| `manifest.json` | Nom et icônes de l'appli installée |

Tout le code est commenté en français.

## Sécurité

- Aucune donnée de l'API n'est insérée comme du code (`textContent` uniquement, pas d'`innerHTML`).
- Réponses de l'API et réglages validés.
- Politique de sécurité (CSP) stricte : seuls les scripts du site et l'API Albion sont autorisés.
- Aucun compte, mot de passe, cookie ni clé secrète.

Site non officiel, sans lien avec Sandbox Interactive.
