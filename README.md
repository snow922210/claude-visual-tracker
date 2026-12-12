<h1 align="center">Claude Visual Tracker · mod Claude Code</h1>

<p align="center">
  A Claude Code mod: a compact status line for the desktop app<br>
  <sub>Un mod Claude Code : une ligne de statut compacte pour l'app de bureau</sub>
</p>

<p align="center">
  <img src="docs/apercu-7.png" alt="Preview, above an empty prompt box: context bar at 45 %, 180k / 400k tokens, session 14,80 €, prompt 0,27 € using +2 % of the 5h limit, 5h and 7d limit rings" width="100%">
</p>

<p align="center"><b><a href="#english">English</a> · <a href="#français">Français</a></b></p>

---

## English

A mod for the Claude Code desktop app: one compact line above the prompt box.

- **Context**: a slim bar, the percentage used, and tokens against the auto-compact window (for example `101k / 400k`). The window is read from your own settings.
  The colour follows the app's thresholds: blue below 70 %, yellow from 70 to 90 %, red above that.
- **Session**: the cost of the session so far. It is remembered across app restarts.
- **Prompt**: the cost of the prompt in progress and the share of your 5-hour limit it has used so far (for example `· 5h +0.8%`), both updated live in blue; then the same two figures for the last prompt.
- **Limits**: two filling rings for your subscription's usage limits, one for the 5-hour limit (`5h`) and one for the 7-day limit (`7d`). They start empty until the first answer of the session.

### Language

The line follows your language automatically:

1. Claude Code's `language` setting, if you set one.
2. Otherwise the system's `LANG` variables (macOS, Linux).
3. Otherwise the Windows display language.

If you use French, labels are in French and costs are in euros. Any other language gets English labels and costs in dollars.

### Install

```
/plugin install ligne-statut --marketplace snow922210/claude-visual-tracker
```

Answer `y` to add the marketplace, then choose a scope.

In the desktop app, where `/plugin` does not run, use the menu instead:
1. Click **+** next to the prompt box, then **Plugins**.
2. Choose **Add marketplace** and enter `snow922210/claude-visual-tracker`.
3. Choose **Add plugin**.

### Good to know

- **Short delay at launch.** When a session opens, the line takes a moment to appear: the mod first reads the session's usage. It then redraws at once from what it already knows and updates in the background.
- **Usage rings before the first answer.** Claude Code only reports your limits after a first answer, so the `5h` and `7d` rings start empty and fill in after it. If your account has no such limits (an API key, for example), they disappear after the first answer.
- **What it stores.** A few numbers per session (cost, last prompt, its share of the 5-hour limit), your limits and the detected language, in Claude Code's own plugin store on your computer. Only the 30 most recent sessions are kept; older ones are erased, so the file never keeps growing. It only writes when a value changes.
- **Nothing leaves your computer.** The mod reads Claude Code's own usage figures. It sends nothing anywhere and calls no outside service.

### Settings

You can change these in `hooks/register.tsx`:

- `USD_TO_EUR`: the dollar-to-euro rate used for the French display.
- `ctxColor`: the colour thresholds.
- `barW`: the width of the context bar.

### Second mod: `suivi-sessions`

A separate mod in the same repository: a small band above the prompt box that follows your running sessions, so you don't have to open them. Its labels are in French.

- **First line**: the session's title, its model and effort, and a cross to hide it. A hidden session comes back the next time it works.
- **Second line**: a bar with one notch per step, then a state icon, the step in progress and the next one. Solid icons mean it is your turn: yellow when the session waits for an answer, red when it stopped, green when it is finished.
- The session you are in comes first, marked `(ici)` (“here”) in bold, and only while it works.
- The band sits above the status line, with a thin rule between the two.
- The current step stays in place; the remaining ones are all listed after it, on one line. When they do not fit, they scroll, and stop under the pointer (desktop app).
- Nothing is shown when no session is running. Four sessions at most: this one, then the ones waiting for you.
- **What it reads and stores.** It reads the app's session list and the local history files of those sessions, to find their steps. It stores only which sessions are shown or hidden, for the 30 most recent main sessions. Nothing leaves your computer.
- It needs the Claude desktop app: the step list comes from there.

```
/plugin install suivi-sessions --marketplace snow922210/claude-visual-tracker
```

In the desktop app: **+**, then **Plugins**, as above.

---

## Français

Mod pour l'app de bureau Claude Code : une ligne compacte au-dessus de la zone de saisie.

- **Contexte** : une barre fine, le pourcentage utilisé, et les tokens sur la fenêtre de compactage (par exemple `101k / 400k`). La fenêtre est lue dans tes propres réglages.
  La couleur suit les seuils de l'app : bleu sous 70 %, jaune de 70 à 90 %, rouge au-delà.
- **Session** : le coût cumulé de la session. Il est mémorisé et survit aux redémarrages de l'app.
- **Prompt** : le coût du prompt en cours et la part de ta limite de 5 heures qu'il a déjà prise (par exemple `· 5h +0,8 %`), tous deux en direct, en bleu ; puis les mêmes chiffres pour le dernier prompt.
- **Limites** : deux anneaux qui se remplissent pour les limites d'usage de ton abonnement, l'un pour la limite sur 5 heures (`5h`), l'autre pour la limite sur 7 jours (`7d`). Ils restent vides jusqu'à la première réponse de la session.

### Langue

La ligne suit ta langue automatiquement :

1. Le réglage `language` de Claude Code, si tu en as mis un.
2. Sinon, les variables `LANG` du système (macOS, Linux).
3. Sinon, la langue d'affichage de Windows.

En français, les libellés sont en français et les coûts en euros. Dans toute autre langue, les libellés sont en anglais et les coûts en dollars.

### Installation

```
/plugin install ligne-statut --marketplace snow922210/claude-visual-tracker
```

Réponds `y` pour ajouter le marketplace, puis choisis une portée.

Dans l'app de bureau, où `/plugin` ne fonctionne pas, passe par le menu :
1. Clique sur **+** à côté de la zone de saisie, puis sur **Plugins**.
2. Choisis **Add marketplace** et saisis `snow922210/claude-visual-tracker`.
3. Choisis **Add plugin**.

### Bon à savoir

- **Petit délai au lancement.** À l'ouverture d'une session, la ligne met un instant à apparaître : le mod lit d'abord l'usage de la session. Ensuite, il se redessine tout de suite avec ce qu'il connaît déjà et se met à jour en arrière-plan.
- **Anneaux avant la première réponse.** Claude Code ne donne tes limites qu'après une première réponse : les anneaux `5h` et `7d` démarrent vides et se remplissent ensuite. Si ton compte n'a pas ces limites (une clé API par exemple), ils disparaissent après la première réponse.
- **Ce qu'il mémorise.** Quelques chiffres par session (coût, dernier prompt, sa part de la limite 5 h), tes limites et la langue détectée, dans la mémoire des plugins de Claude Code, sur ton ordinateur. Seules les 30 sessions les plus récentes sont gardées ; les plus anciennes sont effacées, donc le fichier ne grossit jamais sans fin. Il n'écrit que lorsqu'une valeur change.
- **Rien ne sort de ton ordinateur.** Le mod lit les chiffres d'usage de Claude Code lui-même. Il n'envoie rien et n'appelle aucun service extérieur.

### Réglages

Tu peux modifier ces valeurs dans `hooks/register.tsx` :

- `USD_TO_EUR` : le taux de conversion du dollar en euro, utilisé pour l'affichage en français.
- `ctxColor` : les seuils et les couleurs.
- `barW` : la largeur de la barre de contexte.

### Deuxième mod : `suivi-sessions`

Un mod séparé, dans le même dépôt : un petit bandeau au-dessus de la zone de saisie qui suit tes sessions en cours, sans avoir à les ouvrir.

- **Première ligne** : le titre de la session, son modèle et son effort, et une croix pour la masquer. Une session masquée revient la prochaine fois qu'elle travaille.
- **Deuxième ligne** : une barre avec un cran par étape, puis le logo de l'état, l'étape en cours et la suivante. Un logo plein veut dire que c'est à toi d'agir : jaune si la session attend une réponse, rouge si elle s'est arrêtée, vert si elle a fini.
- La session où tu te trouves vient en premier, avec `(ici)` en gras, seulement pendant qu'elle travaille.
- Le bandeau se place au-dessus de la ligne de statut, séparé d'elle par un trait fin.
- L'étape en cours reste en place ; toutes les suivantes sont sur la même ligne, séparées par des flèches. Quand elles ne rentrent pas, elles défilent, et s'arrêtent sous la souris (application de bureau).
- Rien ne s'affiche quand aucune session ne tourne. Quatre sessions au plus : celle-ci, puis celles qui t'attendent.
- **Ce qu'il lit et mémorise.** Il lit la liste des sessions de l'app et l'historique local de ces sessions, pour y trouver leurs étapes. Il ne mémorise que les sessions affichées ou masquées, pour les 30 sessions principales les plus récentes. Rien ne sort de ton ordinateur.
- Il lui faut l'app de bureau Claude : la liste d'étapes vient d'elle.

```
/plugin install suivi-sessions --marketplace snow922210/claude-visual-tracker
```

Dans l'app de bureau : **+**, puis **Plugins**, comme plus haut.
