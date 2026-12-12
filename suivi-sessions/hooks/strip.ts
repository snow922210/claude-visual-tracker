// La liste des étapes restantes, sur une seule ligne. Elle défile en boucle quand
// elle ne rentre pas, et s'arrête sous le pointeur. Tout est fait par le CSS du
// dessin: le mod ne travaille pas pendant qu'elle défile.
const INK = '#9b9b98'
const RING = '<circle cx="7" cy="8" r="5.6" fill="none" stroke="#8a8a8a" stroke-opacity="0.6" stroke-width="1.6"/>'
// La même flèche qu'entre l'étape en cours et la suivante, centrée sur 16 px
const ARROW = '<path d="M2 8H13M10 5L13 8L10 11" fill="none" stroke="#8a8a8a" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/>'

export const STRIP_H = 16
const FADE = 8 // marge de gauche, où le texte s'efface en sortant
const TEXT_X = 22 // du bord du rond au texte, comme dans le reste du bandeau
const BEFORE = 6 // du texte à la flèche, comme après l'étape en cours
const ARROW_W = 16
const AFTER = 8 // de la flèche au rond suivant, comme après l'étape en cours
const LOOP = 48 // avant que la liste recommence: pas de flèche, la dernière ne mène pas à la première
const PX_PER_S = 30
const HOLD_S = 1.5 // arrêt au départ, le temps de lire la première

// Largeur des lettres à 12 px, au demi-pixel (police du système, mesurée). Une
// autre police ne change que l'espace entre deux étapes: chacune a sa place fixe.
const WIDTHS: [number, string][] = [
  [2.5, ',.:;·'],
  [3, " 'I`ijl|’‘"],
  [3.5, '!()[]{}'],
  [4, 'frt'],
  [4.5, '"/J\\'],
  [5, '*-_s'],
  [5.5, '?Lcxz'],
  [6, 'EFakvy«»–'],
  [6.5, '$0123456789PSTYe€'],
  [7, '#BKRXZbdghnopqu'],
  [7.5, 'ACV'],
  [8, '+<=>GU^~×'],
  [8.5, 'DHw'],
  [9, 'NOQ…'],
  [9.5, '&'],
  [10.5, 'm→'],
  [11, 'MWœ'],
]
const WIDTH = new Map(WIDTHS.flatMap(([w, letters]) => [...letters].map((c): [string, number] => [c, w])))

export function widthOf(text: string): number {
  let w = 0
  // Les accents, décomposés, ne prennent pas de place
  for (const c of text.normalize('NFD')) if (!/\p{M}/u.test(c)) w += WIDTH.get(c) ?? 12
  return w
}

const SAFE: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;' }
const safe = (text: string) => text.replace(/[&<>]/g, c => SAFE[c] ?? c)

export function strip(items: readonly string[]): string {
  let x = 0
  let body = ''
  items.forEach((item, i) => {
    if (i > 0) {
      body += `<g transform="translate(${x + BEFORE} 0)">${ARROW}</g>`
      x += BEFORE + ARROW_W + AFTER
    }
    body += `<g transform="translate(${x} 0)">${RING}<text x="${TEXT_X}" y="13">${safe(item)}</text></g>`
    x += TEXT_X + widthOf(item)
  })
  const end = x
  const turn = end + LOOP // un tour complet: la copie arrive pile à la place de l'original
  const total = FADE + turn + end
  // La largeur de l'écran du dessin est celle que le bandeau lui laisse
  const css = `
.s{width:${total}px!important;font:400 12px system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;fill:${INK};user-select:none;cursor:default}
.c{display:none}
@media (max-width:${FADE + end - 1}px){
.c{display:inline}
.s{animation:s ${(turn / PX_PER_S).toFixed(1)}s linear ${HOLD_S}s infinite}
.s:hover{animation-play-state:paused}
body{-webkit-mask-image:linear-gradient(90deg,transparent,#000 ${FADE}px,#000 calc(100% - 24px),transparent);mask-image:linear-gradient(90deg,transparent,#000 ${FADE}px,#000 calc(100% - 24px),transparent)}
}
@keyframes s{to{transform:translateX(-${turn}px)}}`
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" class="s" width="${total}" height="${STRIP_H}" viewBox="0 0 ${total} ${STRIP_H}"><style>${css}</style>` +
    `<g transform="translate(${FADE} 0)">${body}</g><g class="c" transform="translate(${FADE + turn} 0)">${body}</g></svg>`
  )
}
