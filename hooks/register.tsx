import type { Register } from 'claude-code'

// Etat du module (repart de zéro à chaque rechargement du mod)
let costAtSubmit = -1
let lastPrompt = -1
// Part de la limite 5h prise par le prompt: valeur au moment de l'envoi, et
// part prise par le dernier prompt terminé (-1 si inconnue)
let limitAtSubmit = -1
let lastPromptLimit = -1
// Un « prompt » = ce que tu tapes + les tours automatiques qui le suivent
// (notifications, relances par un hook). isRunning: un tour est en cours.
let isRunning = false
let isPromptCounted = false
let sumAtSubmit = 0
// Dernière limite 5h donnée par le moteur dans cette session, et quand
// (les valeurs en mémoire peuvent dater et venir d'autres sessions)
let fresh5h = -1
let fresh5hAt = 0
const FRESH_MS = 2 * 60 * 1000
let promptSum = 0
let promptCount = 0
// Dernières limites d'usage connues (le moteur ne les donne qu'après une réponse)
let cache5h = -1
let cacheWeek = -1
let isLoaded = false
// Langue de l'affichage, détectée une fois par session ('fr' ou 'en')
let lang: Lang = 'en'
let isLangKnown = false

type Lang = 'fr' | 'en'

const WORDS = {
  fr: { session: 'session', prompt: 'prompt', avg: 'moy.', context: 'Contexte', limit5h: 'Limite 5 h', limitWeek: 'Limite hebdomadaire' },
  en: { session: 'session', prompt: 'prompt', avg: 'avg.', context: 'Context', limit5h: '5-hour limit', limitWeek: 'Weekly limit' },
}

function langOf(value: unknown): Lang | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined
  const v = value.trim().toLowerCase()
  if (v.startsWith('fr') || v.includes('fran')) return 'fr'
  if (v === 'c' || v === 'posix') return undefined
  return 'en'
}

// Ordre: réglage « language » de Claude Code, puis variables LANG du système,
// puis langue de Windows. Anglais si rien n'est trouvé. La langue trouvée est
// mémorisée: les sessions suivantes n'ont aucun programme à lancer.
async function detectLang($: any): Promise<void> {
  if (isLangKnown) return
  isLangKnown = true
  try {
    const saved = await $.store.get('lang')
    if (saved === 'fr' || saved === 'en') { lang = saved; return }
  } catch { /* mémoire illisible */ }
  await findLang($)
  try {
    await $.store.set('lang', lang)
  } catch { /* sans mémoire, on cherchera de nouveau la prochaine fois */ }
}

async function findLang($: any): Promise<void> {
  try {
    const found = langOf(await $.settings.read({ key: 'language' }))
    if (found) { lang = found; return }
  } catch { /* réglage absent */ }
  try {
    const found = langOf(await $.env.get('LC_ALL')) ?? langOf(await $.env.get('LC_MESSAGES')) ?? langOf(await $.env.get('LANG'))
    if (found) { lang = found; return }
  } catch { /* variables illisibles */ }
  // Windows: le registre se lit instantanément, PowerShell met une seconde à démarrer
  try {
    const r = await $.process.run(['reg', 'query', 'HKCU\\Control Panel\\International', '/v', 'LocaleName'], {})
    const m = r.exitCode === 0 ? /LocaleName\s+REG_SZ\s+(\S+)/.exec(r.stdout) : null
    const found = m ? langOf(m[1]) : undefined
    if (found) { lang = found; return }
  } catch { /* pas Windows */ }
  try {
    const r = await $.process.run(['powershell', '-NoProfile', '-Command', '(Get-UICulture).Name'], {})
    const found = r.exitCode === 0 ? langOf(r.stdout) : undefined
    if (found) lang = found
  } catch { /* pas Windows */ }
}

type SavedStats = { lastPrompt: number; sum: number; count: number; c5?: number; cw?: number; pl?: number }

type Info = {
  tokens: number
  window: number
  percent: number
  usd: number
  isUnknownPrice: boolean
  // Limites d'usage de l'abonnement, en % (-1 si inconnues)
  limit5h: number
  limitWeek: number
  // Mémoire du coût: le compteur du moteur repart de zéro à chaque redémarrage
  raw: number
  offset: number
  key: string
}

type SavedCost = { offset: number; last: number }

// Gris des libellés: lisible, même taille que les montants
const LABEL = '#9b9b98'

function fmt(n: number): string {
  return n >= 1000 ? `${Math.round(n / 1000)}k` : `${n}`
}

// Le moteur chiffre en dollars: conversion en euros au taux du 30/11/2026.
// Pour le mettre à jour, change cette valeur (1 $ = X €).
const USD_TO_EUR = 0.918

// En français: euros. En anglais: dollars, le chiffre du moteur tel quel.
function money(usd: number): string {
  if (lang === 'en') return `$${usd.toFixed(usd < 0.1 ? 3 : 2)}`
  const eur = usd * USD_TO_EUR
  return `${eur.toFixed(eur < 0.1 ? 3 : 2).replace('.', ',')} €`
}

// Part de la limite 5h prise depuis l'envoi du prompt. Si la fenêtre de 5 h
// s'est réinitialisée entre-temps, tout ce qui est utilisé depuis compte.
function limitShare(start: number, now: number): number {
  if (start < 0 || now < 0) return -1
  return now >= start ? Math.round((now - start) * 10) / 10 : now
}

function percentText(v: number): string {
  const n = Number.isInteger(v) ? String(v) : v.toFixed(1)
  return lang === 'fr' ? `+${n.replace('.', ',')} %` : `+${n}%`
}

// Largeur (en cellules) sous laquelle la ligne passe sur deux, puis trois lignes.
// Mesuré dans l'app de bureau: une cellule ≈ 9,7 px; la ligne complète demande
// ≈ 86 cellules, chacune des deux lignes ≈ 47.
const WIDE_COLUMNS = 88
// De 66 à 87: deux lignes avec le % des limites; de 54 à 65: deux lignes sans ce %,
// pour laisser la place; en dessous: trois lignes.
const MEDIUM_COLUMNS = 66
const COMPACT_COLUMNS = 54
// De 40 à 53: toujours deux lignes, les anneaux montent à côté de la barre
// (qui rétrécit) et la session et le prompt restent en bas. En dessous: trois lignes.
const TIGHT_COLUMNS = 40
const CELL_PX = 9.7

// Palette de Claude Code: bleu / jaune / rouge
function ctxColor(percent: number): string {
  if (percent < 70) return '#257de0'
  if (percent < 90) return '#ffc107'
  return '#ff6b80'
}

// Fine barre arrondie (SVG). La barre fait 3 px d'épaisseur; le SVG fait 6 px
// de haut avec la barre dans sa moitié basse, pour l'aligner sur le centre du texte.
// Même barre, mais étirable: le dessin annonce une très grande largeur et
// l'app le ramène à la place disponible. `w` sert de repère pour que
// l'étirement reste proche de 1 et que les bouts restent ronds.
function stretchBar(percent: number, color: string, w: number): string {
  const h = 3
  const top = 3
  const fill = percent <= 0 ? 0 : Math.max(h, Math.min(w, Math.round((w * percent) / 100)))
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="4000" height="${top + h}" viewBox="0 0 ${w} ${top + h}" preserveAspectRatio="none">` +
    `<rect y="${top}" width="${w}" height="${h}" rx="${h / 2}" ry="${h / 2}" fill="#8a8a8a" fill-opacity="0.28"/>` +
    (fill > 0 ? `<rect y="${top}" width="${fill}" height="${h}" rx="${h / 2}" ry="${h / 2}" fill="${color}"/>` : '') +
    `</svg>`
  )
}

function slimBar(percent: number, color: string, w: number): string {
  const h = 3
  const top = 3
  const fill = percent <= 0 ? 0 : Math.max(h, Math.min(w, Math.round((w * percent) / 100)))
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${top + h}" viewBox="0 0 ${w} ${top + h}">` +
    `<rect y="${top}" width="${w}" height="${h}" rx="${h / 2}" fill="#8a8a8a" fill-opacity="0.28"/>` +
    (fill > 0 ? `<rect y="${top}" width="${fill}" height="${h}" rx="${h / 2}" fill="${color}"/>` : '') +
    `</svg>`
  )
}

// Anneau qui se remplit (limites d'usage). Anneau de 14 px dessiné 3 px plus bas
// dans un SVG de 17 px de haut, pour l'aligner sur le centre du texte.
function ring(percent: number, color: string): string {
  const r = 5.5
  const c = 2 * Math.PI * r
  const p = Math.max(0, Math.min(100, percent))
  const dash = (c * p) / 100
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="17" viewBox="0 0 14 17">` +
    `<circle cx="7" cy="10" r="${r}" fill="none" stroke="#8a8a8a" stroke-opacity="0.28" stroke-width="2.4"/>` +
    (p > 0
      ? `<circle cx="7" cy="10" r="${r}" fill="none" stroke="${color}" stroke-width="2.4" stroke-linecap="round" stroke-dasharray="${dash.toFixed(2)} ${c.toFixed(2)}" transform="rotate(-90 7 10)"/>`
      : '') +
    `</svg>`
  )
}

// Séparateur vertical en SVG: un trait gris net, que le lissage du texte ne teinte pas
const SEP_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="5" height="14" viewBox="0 0 5 14">' +
  '<rect x="2" y="0" width="1" height="14" fill="#5a5a58"/></svg>'

function textBar(percent: number): string {
  const filled = Math.max(0, Math.min(10, Math.round(percent / 10)))
  return '▰'.repeat(filled) + '▱'.repeat(10 - filled)
}

// Valeurs lues une seule fois puis gardées en mémoire, pour que chaque
// affichage coûte le moins possible
let sessionId = ''
// Fenêtre de compactage. Juste après le démarrage, le moteur répond encore la
// limite du modèle (1000k) avant de connaître la vraie (400k): on redemande tant
// que la réponse n'est pas plus petite que cette limite, puis de loin en loin.
let compactWindow = 0
let modelWindow = 0
let windowAskedAt = 0
let windowAsks = 0
const ASK_SOON_MS = 15 * 1000
const ASK_LATER_MS = 10 * 60 * 1000
const SOON_ASKS = 8

function isWindowDue(now: number): boolean {
  if (compactWindow === 0) return true
  const isSettled = compactWindow < modelWindow || windowAsks >= SOON_ASKS
  return now - windowAskedAt >= (isSettled ? ASK_LATER_MS : ASK_SOON_MS)
}

let isCostLoaded = false
let costOffset = 0
let costLast = 0
// Dernier état affiché: la ligne se dessine tout de suite avec, puis se
// met à jour en arrière-plan
let snapshot: Info | null = null
let pending: Promise<void> | null = null

async function sid($: any): Promise<string> {
  if (!sessionId) sessionId = String(await $.session.id())
  return sessionId
}

// Reprend les stats enregistrées (survit aux rechargements et aux redémarrages)
async function loadStats($: any): Promise<void> {
  if (isLoaded) return
  isLoaded = true
  try {
    const id = await sid($)
    const s = (await $.store.get(`stats:${id}`)) as SavedStats | undefined
    if (s) {
      lastPrompt = typeof s.lastPrompt === 'number' ? s.lastPrompt : -1
      lastPromptLimit = typeof s.pl === 'number' ? s.pl : -1
      promptSum = typeof s.sum === 'number' ? s.sum : 0
      promptCount = typeof s.count === 'number' ? s.count : 0
      cache5h = typeof s.c5 === 'number' ? s.c5 : -1
      cacheWeek = typeof s.cw === 'number' ? s.cw : -1
    }
    // Les limites sont celles du compte: la dernière valeur vue dans n'importe
    // quelle session sert aussi aux autres.
    const l = (await $.store.get('limits')) as { c5?: number; cw?: number } | undefined
    if (l && typeof l.c5 === 'number' && l.c5 >= 0) cache5h = l.c5
    if (l && typeof l.cw === 'number' && l.cw >= 0) cacheWeek = l.cw
  } catch {
    isLoaded = true
  }
}

// Nombre de sessions dont on garde la mémoire; les plus anciennes sont effacées
// pour que le fichier de mémoire ne grossisse jamais sans limite.
const MAX_SESSIONS = 30
let isSessionListed = false
// Dernière valeur écrite par clé: on n'écrit sur le disque que ce qui a changé
const written = new Map<string, string>()

async function write($: any, key: string, value: unknown): Promise<void> {
  const json = JSON.stringify(value)
  if (written.get(key) === json) return
  await $.store.set(key, value)
  written.set(key, json)
}

// Inscrit la session en tête de liste et efface la mémoire des plus anciennes
async function trackSession($: any, id: string): Promise<void> {
  if (isSessionListed) return
  isSessionListed = true
  const saved = await $.store.get('sessions')
  const list: string[] = Array.isArray(saved) ? saved.filter((x: unknown) => typeof x === 'string') : []
  const next = [id, ...list.filter(x => x !== id)]
  for (const old of next.slice(MAX_SESSIONS)) {
    await $.store.delete(`stats:${old}`)
    await $.store.delete(`cost:${old}`)
  }
  await $.store.set('sessions', next.slice(0, MAX_SESSIONS))
}

async function saveStats($: any): Promise<void> {
  try {
    const id = await sid($)
    await trackSession($, id)
    await write($, `stats:${id}`, {
      lastPrompt,
      pl: lastPromptLimit,
      sum: promptSum,
      count: promptCount,
      c5: cache5h,
      cw: cacheWeek,
    })
    if (cache5h >= 0 || cacheWeek >= 0) await write($, 'limits', { c5: cache5h, cw: cacheWeek })
  } catch {
    // la carte reste affichée même si la mémoire échoue
  }
}

async function read($: any): Promise<Info> {
  await Promise.all([loadStats($), detectLang($)])
  let tokens = 0
  let window = 0
  let percent = 0
  let usd = 0
  let raw = 0
  let limit5h = -1
  let limitWeek = -1
  let isUnknownPrice = false
  let isUsageRead = false
  try {
    // Le détail du contexte (qui donne la fenêtre de compactage) n'est demandé
    // que de temps en temps: sans lui, la lecture de l'usage est gratuite.
    const now: number = await $.clock.now()
    const isAsking = isWindowDue(now)
    if (isAsking) {
      windowAskedAt = now
      windowAsks += 1
    }
    const u = isAsking ? await $.session.usage({ breakdown: 'summary' }) : await $.session.usage()
    tokens = u.context.tokens ?? 0
    window = u.context.window ?? 0
    const b = u.context.breakdown
    // Autre modèle: l'ancienne fenêtre ne vaut plus, la prochaine lecture la redemande
    if (window > 0 && window !== modelWindow) {
      if (modelWindow > 0) {
        compactWindow = 0
        windowAsks = 0
      }
      modelWindow = window
    }
    if (b && b.rawMaxTokens > 0) compactWindow = b.rawMaxTokens
    if (compactWindow > 0) window = compactWindow
    percent = window > 0 ? Math.round((tokens / window) * 100) : (u.context.percent ?? 0)
    raw = u.cost ? u.cost.usd : 0
    isUnknownPrice = u.cost ? u.cost.hasUnknownPrice === true : false
    for (const r of u.rateLimits ?? []) {
      if (r.kind === 'five_hour') limit5h = r.percentUsed
      if (r.kind === 'seven_day') limitWeek = r.percentUsed
    }
    isUsageRead = true
  } catch {
    tokens = 0
  }
  // Lecture ratée: on renvoie le dernier état plutôt que des zéros, qui feraient
  // croire à un redémarrage et compteraient le coût deux fois.
  if (!isUsageRead && snapshot) return snapshot

  // Limites: on garde la dernière valeur connue tant que le moteur n'en donne pas,
  // en relisant celle que les autres sessions ont enregistrée tant qu'on n'en a pas.
  if ((limit5h < 0 && cache5h < 0) || (limitWeek < 0 && cacheWeek < 0)) {
    try {
      const l = (await $.store.get('limits')) as { c5?: number; cw?: number } | undefined
      if (l && typeof l.c5 === 'number' && l.c5 >= 0) cache5h = l.c5
      if (l && typeof l.cw === 'number' && l.cw >= 0) cacheWeek = l.cw
    } catch {
      // mémoire illisible: on garde ce qu'on a
    }
  }
  if (limit5h >= 0) {
    fresh5h = limit5h
    fresh5hAt = Date.now()
    if (costAtSubmit >= 0 && limitAtSubmit < 0 && isRunning) limitAtSubmit = limit5h
  }
  if (limit5h >= 0) cache5h = limit5h
  else limit5h = cache5h
  if (limitWeek >= 0) cacheWeek = limitWeek
  else limitWeek = cacheWeek

  // Si le compteur du moteur est retombé sous la dernière valeur vue, l'app a
  // redémarré: on ajoute l'ancien total pour garder le cumul de la session.
  // La mémoire n'est lue qu'une fois, puis suivie en mémoire vive.
  let key = 'cost:unknown'
  try {
    key = `cost:${await sid($)}`
    if (!isCostLoaded) {
      isCostLoaded = true
      const saved = (await $.store.get(key)) as SavedCost | undefined
      if (saved && typeof saved.offset === 'number') costOffset = saved.offset
      if (saved && typeof saved.last === 'number') costLast = saved.last
    }
  } catch {
    isCostLoaded = true
  }
  if (isUsageRead) {
    if (raw < costLast - 0.0005) costOffset += costLast
    costLast = raw
  }
  const offset = costOffset
  usd = offset + raw
  return { tokens, window, percent, usd, isUnknownPrice, limit5h, limitWeek, raw, offset, key }
}

// Relit l'état en arrière-plan et ne redessine que si quelque chose a changé
function refreshSnapshot($: any): void {
  if (pending) return
  pending = read($)
    .then(i => {
      const isChanged = JSON.stringify(i) !== JSON.stringify(snapshot)
      snapshot = i
      if (isChanged) redraw($)
    })
    .catch(() => undefined)
    .finally(() => {
      pending = null
    })
}

// Relit l'état tout de suite puis redessine (pendant un tour)
async function update($: any): Promise<void> {
  try {
    snapshot = await read($)
  } catch {
    // on garde l'état précédent
  }
  redraw($)
}

// Lance une tâche sans faire attendre l'app; une erreur ne casse rien
function background(work: Promise<void>): void {
  work.catch(() => undefined)
}

async function persist($: any): Promise<void> {
  try {
    const i = await read($)
    await write($, i.key, { offset: i.offset, last: i.raw })
    await saveStats($)
  } catch {
    // la carte reste affichée même si la mémoire échoue
  }
}

async function refresh($: any): Promise<void> {
  // Le texte brut sous la zone de saisie n'est pas stylisable: on le retire.
  $.ui.status(undefined)
  await persist($)
}

async function markSubmit($: any, isMeta: boolean): Promise<void> {
  const i = await read($)
  snapshot = i
  isRunning = true
  // Tour automatique: il continue le dernier prompt tapé, sans en ouvrir un nouveau
  if (isMeta && costAtSubmit >= 0) {
    redraw($)
    return
  }
  costAtSubmit = i.usd
  sumAtSubmit = promptSum
  isPromptCounted = false
  // Base de la limite: seulement une valeur récente de cette session; sinon,
  // la première valeur reçue pendant le tour servira de base.
  limitAtSubmit = fresh5h >= 0 && Date.now() - fresh5hAt < FRESH_MS ? fresh5h : -1
  redraw($)
}

// Redessine la ligne: le coût de la session et du prompt en cours suivent en direct
function redraw($: any): void {
  try {
    $.ui.invalidate('ui.render')
  } catch {
    // pas de redessin possible: la ligne se mettra à jour à la fin du tour
  }
}

async function finishTurn($: any): Promise<void> {
  const i = await read($)
  isRunning = false
  if (costAtSubmit >= 0) {
    lastPrompt = Math.max(0, i.usd - costAtSubmit)
    promptSum = sumAtSubmit + lastPrompt
    if (!isPromptCounted) {
      promptCount += 1
      isPromptCounted = true
    }
    lastPromptLimit = limitShare(limitAtSubmit, i.limit5h)
  }
  $.ui.status(undefined)
  snapshot = i
  await persist($)
  redraw($)
}

export const register: Register = on => {
  // Rien de lent avant l'app: la mise à jour se fait à côté
  on('session.start', async ($, e, next) => {
    background(refresh($))
    // La vraie fenêtre de contexte arrive un peu après le démarrage
    $.clock.after(ASK_SOON_MS + 1000, () => background(update($)))
    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    background(refresh($))
    return next(e)
  })

  // Une erreur du mod ne doit jamais empêcher l'envoi d'un message
  on('prompt.submit', async ($, e, next) => {
    await markSubmit($, e.isMeta === true).catch(() => undefined)
    return next(e)
  }).catch(($, e, next) => next(e))

  // Chaque réponse du modèle (une étape du tour) met à jour le coût
  on('turn.step', async function* ($, e, next) {
    const r = yield* next(e)
    await update($).catch(() => undefined)
    return r
  })

  on('tool.call', async ($, e, next) => {
    const r = await next(e)
    await update($).catch(() => undefined)
    return r
  }).catch(($, e, next) => next(e))

  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    await finishTurn($).catch(() => undefined)
    return r
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    // Dessin immédiat avec le dernier état connu, mise à jour juste après
    let i: Info
    if (snapshot) {
      i = snapshot
      refreshSnapshot($)
    } else {
      i = await read($)
      snapshot = i
    }

    const ui: any = $.ui.resolve(e)
    const { Box, Text } = ui
    const Svg = ui.Svg
    const color = ctxColor(i.percent)
    // Largeur disponible en cellules: décide de la mise en page (1, 2 ou 3 lignes)
    const cols = typeof e.props.bodyColumns === 'number' ? e.props.bodyColumns : 999
    const isWide = cols >= WIDE_COLUMNS
    const isMedium = !isWide && cols >= COMPACT_COLUMNS
    const showLimitPct = !isWide && cols >= MEDIUM_COLUMNS
    // Largeur de la barre: fixe sur une ligne. Sur plusieurs lignes, ce n'est
    // qu'une estimation qui garde les bouts arrondis bien ronds; la vraie
    // largeur vient de la mise en page.
    const BASE_BAR = 80
    const freeCells = isWide ? 0 : isMedium ? cols - 30 : cols - 45
    const barW = BASE_BAR + Math.max(0, Math.round(freeCells * CELL_PX))
    const c5 = ctxColor(i.limit5h)
    const cW = ctxColor(i.limitWeek)
    // Le moteur ne donne les limites qu'après une première réponse: d'ici là,
    // les anneaux restent affichés vides. Après une réponse sans limites
    // (clé API par exemple), ils disparaissent.
    const isLimitPending = promptCount === 0
    const has5h = i.limit5h >= 0 || isLimitPending
    const hasWeek = i.limitWeek >= 0 || isLimitPending
    const SEP = '#5a5a58'
    const w = WORDS[lang]
    const sep = (k: string) =>
      Svg ? (
        <Svg key={k} source={SEP_SVG} alt="|" width={5} height={14} />
      ) : (
        <Text key={k} size="caption" maxLines={1} color={SEP}>│</Text>
      )
    const shown = costAtSubmit >= 0 ? Math.max(0, i.usd - costAtSubmit) : lastPrompt
    const shownLimit = costAtSubmit >= 0 ? limitShare(limitAtSubmit, i.limit5h) : lastPromptLimit

    // Blocs de la ligne, dans l'ordre: contexte, tokens, session, prompt, limites
    // Sur plusieurs lignes, la barre prend tout l'espace libre de sa ligne: c'est
    // la mise en page qui la dimensionne, pas une estimation en pixels.
    const isStretched = !isWide && !!Svg
    const ctxBlock = (
      <Box key="ctx" flexDirection="row" alignItems="center" gap={3} flexGrow={isStretched ? 1 : 0} flexShrink={isStretched ? 1 : 0}>
        {isStretched ? (
          <Box flexGrow={1} flexShrink={1} minWidth={0} overflow="hidden">
            <Svg source={stretchBar(i.percent, color, barW)} alt={`${w.context} ${i.percent}%`} height={6} />
          </Box>
        ) : Svg ? (
          <Svg source={slimBar(i.percent, color, barW)} alt={`${w.context} ${i.percent}%`} width={barW} height={6} />
        ) : (
          <Text size="caption" maxLines={1} color={color}>{textBar(i.percent)}</Text>
        )}
        {/* Le pourcentage ne doit jamais rétrécir: c'est la barre qui cède la place */}
        <Box flexShrink={0}>
          <Text size="caption" maxLines={1} weight="medium" color={color}>{`${i.percent}%`}</Text>
        </Box>
      </Box>
    )
    const tokensBlock = (
      <Box key="tokens" flexShrink={0}>
        <Text size="caption" maxLines={1}>
          <Text weight="medium">{fmt(i.tokens)}</Text>
          <Text color={LABEL}>{`  /  ${fmt(i.window)}`}</Text>
        </Text>
      </Box>
    )
    const sessionBlock = (
      <Box key="session" flexDirection="row" alignItems="center" gap={1} flexShrink={0}>
        <Text size="caption" maxLines={1} color={LABEL}>{w.session}</Text>
        <Text size="caption" maxLines={1} weight="medium">{`${money(i.usd)}${i.isUnknownPrice ? '?' : ''}`}</Text>
      </Box>
    )
    const promptBlock = (
      <Box key="prompt" flexDirection="row" alignItems="center" gap={1} flexShrink={0}>
        <Text size="caption" maxLines={1} color={LABEL}>{w.prompt}</Text>
        {shown >= 0 ? (
          <Text size="caption" maxLines={1} weight="medium" color={isRunning ? '#257de0' : undefined}>{`${money(shown)}${isRunning ? ' …' : ''}`}</Text>
        ) : (
          <Text size="caption" maxLines={1} color={LABEL}>–</Text>
        )}
        {shown >= 0 && shownLimit >= 0 ? (
          <Text size="caption" maxLines={1}>
            <Text color={LABEL}>{'· 5h '}</Text>
            <Text weight="medium" color={isRunning ? '#257de0' : undefined}>{percentText(shownLimit)}</Text>
          </Text>
        ) : null}
      </Box>
    )
    // Sur plusieurs lignes, il y a la place d'écrire le pourcentage des limites
    const limitPct = (v: number) =>
      showLimitPct && v >= 0 ? (
        <Text size="caption" maxLines={1} weight="medium">{`${Math.round(v)}%`}</Text>
      ) : null
    const limitsBlock =
      has5h || hasWeek ? (
        <Box key="limits" flexDirection="row" alignItems="center" gap={3} flexShrink={0}>
          {has5h ? (
            <Box flexDirection="row" alignItems="center" gap={2}>
              {Svg ? <Svg source={ring(Math.max(0, i.limit5h), c5)} alt={`${w.limit5h} ${Math.round(i.limit5h)}%`} width={14} height={17} /> : null}
              <Text size="caption" maxLines={1} color={LABEL}>5h</Text>
              {limitPct(i.limit5h)}
            </Box>
          ) : null}
          {hasWeek ? (
            <Box flexDirection="row" alignItems="center" gap={2}>
              {Svg ? <Svg source={ring(Math.max(0, i.limitWeek), cW)} alt={`${w.limitWeek} ${Math.round(i.limitWeek)}%`} width={14} height={17} /> : null}
              <Text size="caption" maxLines={1} color={LABEL}>7d</Text>
              {limitPct(i.limitWeek)}
            </Box>
          ) : null}
        </Box>
      ) : null

    // Groupes séparés par un trait; le contexte et ses tokens restent ensemble
    type Group = { key: string; items: any[] }
    const ctxGroup: Group = { key: 'g-ctx', items: [ctxBlock, tokensBlock] }
    const sessionGroup: Group = { key: 'g-session', items: [sessionBlock] }
    const promptGroup: Group = { key: 'g-prompt', items: [promptBlock] }
    const limitsGroup: Group | null = limitsBlock ? { key: 'g-limits', items: [limitsBlock] } : null

    // Selon la largeur disponible (en cellules), une, deux ou trois lignes:
    // rien n'est jamais coupé, chaque ligne s'étale sur toute la largeur.
    const all = [ctxGroup, sessionGroup, promptGroup, limitsGroup].filter(Boolean) as Group[]
    const lines: Group[][] =
      isWide
        ? [all]
        : isMedium
          ? [[ctxGroup], [sessionGroup, promptGroup, limitsGroup].filter(Boolean) as Group[]]
          : cols >= TIGHT_COLUMNS
            ? [[ctxGroup, limitsGroup].filter(Boolean) as Group[], [sessionGroup, promptGroup]]
            : [[ctxGroup], [sessionGroup, limitsGroup].filter(Boolean) as Group[], [promptGroup]]

    // Sur plusieurs lignes: pas de séparateurs flottants. Chaque ligne a un groupe
    // calé à gauche et un groupe calé à droite, pour que les bords s'alignent
    // d'une ligne à l'autre; les éléments d'un même groupe restent serrés.
    // Le groupe de la barre grandit (et peut rétrécir); les autres gardent leur taille.
    const groupBox = (g: Group) => {
      const grows = isStretched && g === ctxGroup
      return (
        <Box key={g.key} flexDirection="row" alignItems="center" gap={4} flexGrow={grows ? 1 : 0} flexShrink={grows ? 1 : 0} minWidth={grows ? 0 : undefined}>
          {g.items}
        </Box>
      )
    }
    const stackedLine = (groups: Group[], k: string) => (
      <Box key={k} flexDirection="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" columnGap={3} rowGap={1} width="100%">
        {groups.map(groupBox)}
      </Box>
    )

    const line = (groups: Group[], k: string) => {
      if (lines.length > 1) return stackedLine(groups, k)
      const children: any[] = []
      groups.forEach((g, n) => {
        if (n > 0) children.push(sep(`${k}-sep${n}`))
        children.push(...g.items)
      })
      return (
        <Box key={k} flexDirection="row" flexWrap="wrap" alignItems="center" justifyContent="space-between" width="100%" rowGap={1}>
          {children}
        </Box>
      )
    }

    return (
      <Box flexDirection="column" width="100%" paddingX={2} gap={1}>
        {lines.map((g, n) => line(g, `line${n}`))}
      </Box>
    )
  })
}
