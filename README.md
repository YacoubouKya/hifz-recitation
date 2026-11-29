# Hifz - Récitation

Application web pour réciter le Coran de mémoire. Le texte de la page est caché, l'application écoute la récitation, fait apparaître les mots au fur et à mesure et signale par un buzz les mots oubliés ou faux. En fin de récitation, un rapport détaille les erreurs et indique si la page est validée.

Lecture : Hafs 'an 'Asim, pages du Mushaf de Médine (604 pages).

## Fonctionnalités

- **Texte caché** : chaque mot est remplacé par une barre, révélée quand il est reconnu.
- **Buzz en direct** : vibration (téléphone) et signal sonore 1 à 3 secondes après un mot oublié ou faux, avec le mot attendu affiché.
- **Rapport en fin de récitation** : mots faux, oubliés, doutes à vérifier, indices utilisés, durée. Les deux modes s'activent séparément ou ensemble.
- **Indice** : affiche le mot suivant ; une page récitée avec indice n'est pas validée.
- **Choix du passage** : par page, sourate ou juz', de 1 à 20 pages d'un coup.
- **Sensibilité réglable** (stricte, normale, tolérante) pour limiter les faux buzz.
- **Historique** : grille des 604 pages (validée, à reprendre) et liste des dernières récitations, enregistrées dans le navigateur.
- **Confidentialité** : la reconnaissance vocale tourne dans le navigateur. L'audio n'est envoyé à aucun serveur.
- **Installable** sur téléphone et ordinateur (PWA), utilisable hors connexion une fois le modèle téléchargé.

## Fonctionnement

1. **Capture** (`js/audio.js`) : le micro est découpé en segments à chaque pause (détection d'activité vocale par énergie, seuil adapté au bruit ambiant).
2. **Reconnaissance** (`js/asr-worker.js`) : chaque segment est transcrit par Whisper base affiné sur le Coran ([tarteel-ai/whisper-base-ar-quran](https://huggingface.co/tarteel-ai/whisper-base-ar-quran), export ONNX), exécuté avec [transformers.js](https://github.com/huggingface/transformers.js) sur la carte graphique (WebGPU) ou, à défaut, sur le processeur (WebAssembly).
3. **Comparaison** (`js/matcher.js`) : la transcription et le texte attendu sont ramenés à un squelette commun (sans voyelles, alifs et hamzas isolées, lettres équivalentes unifiées), puis alignés par programmation dynamique avec une similarité floue. L'alignement gère les mots collés ou séparés différemment, les lettres isolées prononcées par leur nom (الم), l'isti'adha et la basmala au début, et les reprises d'un passage déjà récité.

Le moteur de comparaison est testé sur le Coran entier : le texte en écriture courante, aligné verset par verset sur le texte uthmani, ne produit aucune fausse erreur sur les 77 430 mots.

## Limites

- La reconnaissance porte sur les **mots**, pas sur le tajwid (durée des madd, ghunna, points d'articulation). Le contrôle du tajwid reste l'affaire d'un professeur.
- Le modèle peut mal entendre un mot : dans ce cas il est marqué comme **doute** (en jaune), sans buzz. Une page validée par l'application ne remplace pas une récitation devant un professeur.
- Le premier lancement télécharge le modèle (environ 100 Mo sur processeur, jusqu'à 200 Mo sur carte graphique). Il est ensuite gardé en cache par le navigateur.
- Navigateurs conseillés : Chrome ou Edge récents (WebGPU). Firefox et Safari fonctionnent en mode processeur, plus lent.

## Lancer en local

Aucune compilation n'est nécessaire, ce sont des fichiers statiques :

```bash
python3 -m http.server 8000
# puis ouvrir http://localhost:8000
```

Le micro n'est accessible que sur `localhost` ou en HTTPS.

**Mode test** : `http://localhost:8000/?test=1` remplace le micro par une zone de saisie (on tape le texte récité). Utile pour tester l'interface sans télécharger le modèle.

## Tests

```bash
npm test
```

- `tests/matcher.test.mjs` : cas unitaires (mot oublié, mot faux, reprise, isti'adha, lettres isolées, bruit).
- `tests/whole-quran.mjs` : alignement du Coran entier, page par page.

## Données

`data/quran-hafs.json` est généré par `scripts/build_data.py` à partir de [fawazahmed0/quran-api](https://github.com/fawazahmed0/quran-api) :

- texte : `ara-quranuthmanihaf`, Hafs 'an 'Asim du Complexe du Roi Fahd (version 13) ;
- découpage en pages et juz' : `info.json`.

Police coranique : [Scheherazade New](https://software.sil.org/scheherazade/) (SIL, licence OFL, voir `fonts/OFL-ScheherazadeNew.txt`).

## Pistes

- Contrôle du tajwid mot par mot avec un modèle dédié (par exemple [HisnLabs Tajweed v2](https://huggingface.co/HisnLabs/tajweed-v2), Apache-2.0).
- Révision espacée : proposer chaque jour les pages à réviser selon l'historique.
- Mode « ne pas avancer tant que l'erreur n'est pas corrigée ».

## Licence

Code sous licence MIT. Le texte du Coran et la police conservent leurs licences respectives.
