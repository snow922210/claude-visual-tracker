import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { Mark, Row } from '../types'
import { modelLabel } from './model'
import { applyLines, split } from './plan'
import type { Plan } from './plan'
import { strip, STRIP_H } from './strip'

const rows = atom({ plugin: 'suivi-sessions', key: 'rows' } as const, [], { shape: 'rows-5' })

// Mêmes textes et couleurs que la ligne de statut (mod claude-visual-tracker)
const RUN = '#D97757' // orange de Claude: en cours
const ASK = '#ffc107'
const STOP = '#ff6b80'
const DONE = '#4eba65'
const INSIDE = '#1f1e1d' // signe posé sur un logo plein
const GREY = '#8a8a8a'
const LABEL = '#9b9b98'
const TITLE = '#c9c8c0'
const BAR = '#5a5a58'
const TODO = '#4a4a48' // cran d'une étape à venir

const TICK_MS = 5000
// Tours d'attente entre deux lectures: une session travaille, ou aucune
const EVERY = { busy: 1, calm: 3 }
const RETRY = 2 // après une lecture ratée: l'application démarre peut-être encore
const DAY_MS = 24 * 3600 * 1000
const MAX_ROWS = 4
const METER_W = 72 // barre des étapes, la même largeur pour toutes les sessions
const MAX_NOTCHES = 30
const MAX_KEPT = 50 // sessions retenues par session principale
const MAX_HOSTS = 30 // sessions principales retenues
const TAIL = 4 * 1024 * 1024 - 1024
const MAX_PARTS = 16 // au plus 64 Mo d'historique relus au démarrage

// Ce que l'application dit d'une session (outil list_sessions)
type Listed = {
  sessionId: string
  title?: string
  state?: string
  isRunning?: boolean
  isArchived?: boolean
  lastActivityAt?: string
  startedBy?: string
}

type Track = { file: string; at: number; plan: Plan; seen: Set<string> }

// Sessions à qui la principale a écrit: suivies comme celles qu'elle a lancées
const adopted = new Set<string>()
const tracks = new Map<string, Track>()
let host = ''
let cards = ''
let isBusyReading = false

let waited = 0
let gap = EVERY.calm
let isTurnOpen = false // cette session-ci travaille

// Toutes les sessions en cours s'affichent, celle où l'on se trouve en premier
// et seulement pendant qu'elle travaille (list_sessions ne la donne pas).
// 'open': une session lancée d'ici reste jusqu'à la croix, une autre jusqu'à ce
// que son résultat soit lu. 'closed': fermée par la croix pendant ce travail-ci;
// 'away': ce travail est fini, elle reviendra au prochain.
type Shown = 'open' | 'closed' | 'away'
const SHOWN: readonly unknown[] = ['open', 'closed', 'away']
const shown = new Map<string, Shown>()
let isShownLoaded = false

async function loadShown($: any): Promise<void> {
  if (isShownLoaded || !host) return
  const saved = await $.store.get(`vues:${host}`)
  if (Array.isArray(saved)) {
    for (const [id, how] of saved) if (!shown.has(id) && SHOWN.includes(how)) shown.set(id, how)
  }
  isShownLoaded = true
}

async function saveShown($: any): Promise<void> {
  if (!host) return
  await $.store.set(`vues:${host}`, [...shown].slice(-MAX_KEPT))
  const hosts = await $.store.get('principales')
  const list: string[] = Array.isArray(hosts) ? hosts : []
  if (list[0] === host) return
  const next = [host, ...list.filter(h => h !== host)]
  for (const old of next.slice(MAX_HOSTS)) await $.store.delete(`vues:${old}`)
  await $.store.set('principales', next.slice(0, MAX_HOSTS))
}

async function close($: any, id: string): Promise<void> {
  shown.set(id, 'closed')
  await update($, rows, list => (list ?? []).filter(r => r.id !== id))
  await saveShown($)
}

const HOST_ID = /^local_[0-9a-f-]+$/

function adopt(tool: unknown, input: any): boolean {
  const to = tool === 'SendMessage' ? input?.to : tool === 'mcp__ccd_session_mgmt__send_message' ? input?.session_id : undefined
  if (typeof to !== 'string' || !HOST_ID.test(to) || to === host) return false
  adopted.add(to)
  return true
}

async function listed($: any): Promise<Listed[]> {
  const r = await $.mcp.call('ccd_session_mgmt', 'list_sessions', { limit: 50 })
  if (r.isError) throw new Error('list_sessions')
  const text = r.content.map((b: any) => (b.type === 'text' ? b.text : '')).join('')
  const list = JSON.parse(text.slice(text.indexOf('['), text.lastIndexOf(']') + 1))
  return Array.isArray(list) ? list : []
}

const profile = async ($: any): Promise<string> => (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? ''
const config = async ($: any): Promise<string> => (await $.env.get('CLAUDE_CONFIG_DIR')) ?? `${await profile($)}/.claude`

async function dirs($: any, path: string): Promise<string[]> {
  try {
    return (await $.fs.list(path)).filter((f: any) => f.kind === 'dir').map((f: any) => `${path}/${f.name}`)
  } catch {
    return []
  }
}

// Le nom que l'application donne à cette session
async function whoami($: any): Promise<string> {
  const given = await $.env.get('CLAUDE_CODE_HOST_SESSION_ID')
  if (given) return given
  const id = await $.session.id()
  const folder = `${await config($)}/sessions`
  for (const f of await $.fs.list(folder)) {
    if (!/^\d+\.json$/.test(f.name)) continue
    try {
      const s = JSON.parse(await $.fs.read(`${folder}/${f.name}`))
      if (s.sessionId === id && typeof s.hostSessionId === 'string') return s.hostSessionId
    } catch {
      // fichier en cours d'écriture
    }
  }
  return ''
}

// Le dossier où l'application range ses fiches: celui qui contient la nôtre
async function findCards($: any): Promise<string> {
  const base = await profile($)
  const roots = [...(await dirs($, `${base}/AppData/Local/Claude-Data`)), `${base}/AppData/Roaming/Claude`, `${base}/Library/Application Support/Claude`]
  for (const root of roots) {
    for (const account of await dirs($, `${root}/claude-code-sessions`)) {
      for (const org of await dirs($, account)) {
        try {
          await $.fs.stat(`${org}/${host}.json`)
          return org
        } catch {
          // pas ici
        }
      }
    }
  }
  return ''
}

// Où une session écrit son historique. L'application garde une fiche par session,
// ouverte ou non: ~/.claude/sessions, lui, oublie une session dès qu'elle se ferme.
// Elle dit aussi le modèle et l'effort choisis.
type Card = { file?: string; title?: string; model: string }
const known = new Map<string, Card>()

async function cardOf($: any, id: string): Promise<Card> {
  const last = known.get(id) ?? { model: '' }
  try {
    if (!cards) cards = await findCards($)
    if (!cards) return last
    const s = JSON.parse(await $.fs.read(`${cards}/${id}.json`))
    const card: Card = { file: last.file, title: typeof s.title === 'string' ? s.title : last.title, model: modelLabel(s.model, s.effort) }
    if (typeof s.cliSessionId === 'string' && typeof s.cwd === 'string') {
      card.file = `${await config($)}/projects/${s.cwd.replace(/[^a-zA-Z0-9]/g, '-')}/${s.cliSessionId}.jsonl`
    }
    known.set(id, card)
    return card
  } catch {
    return last // fiche en cours d'écriture: relue au prochain tour
  }
}

// Lit seulement ce qui a été ajouté depuis la dernière fois
async function follow($: any, id: string, file: string | undefined): Promise<Plan> {
  let t = tracks.get(id)
  if (file && t?.file !== file) {
    t = { file, at: -1, plan: [], seen: new Set() }
    tracks.set(id, t)
  }
  if (!t) return []
  try {
    const { size } = await $.fs.stat(t.file)
    if (size < t.at) t.at = -1
    const from = Math.max(t.at < 0 ? 0 : t.at, size - TAIL)
    if (size > from) {
      const text: string = await $.fs.read(t.file, { offset: from, length: size - from })
      const end = text.lastIndexOf('\n') + 1
      if (end > 0) {
        t.plan = applyLines(t.plan, text.slice(0, end), t.seen)
        t.at = size - new TextEncoder().encode(text.slice(end)).length
      }
    }
  } catch {
    // historique illisible: on garde les étapes connues
  }
  return t.plan
}

// Retrouve les sessions à qui celle-ci a déjà écrit. L'historique est relu en
// entier: `$.session.messages` s'arrête au dernier résumé de la conversation.
async function recall($: any): Promise<void> {
  if (!host) host = await whoami($)
  const file = host ? (await cardOf($, host)).file : undefined
  if (!file) return
  const { size } = await $.fs.stat(file)
  let rest = ''
  for (let at = Math.max(0, size - MAX_PARTS * TAIL); at < size; at += TAIL) {
    const lines = (rest + (await $.fs.read(file, { offset: at, length: Math.min(TAIL, size - at) }))).split('\n')
    rest = lines.pop() ?? ''
    for (const line of lines) {
      if (!line.includes('"tool_use"') || !line.includes('local_')) continue
      try {
        const row = JSON.parse(line)
        if (row?.isSidechain === true || !Array.isArray(row?.message?.content)) continue
        for (const b of row.message.content) if (b?.type === 'tool_use') adopt(b.name, b.input)
      } catch {
        // ligne coupée
      }
    }
  }
}

const isLive = (s: Listed) => s.state === 'working' || s.state === 'needs_input' || (s.state === undefined && s.isRunning === true)
const isLinked = (s: Listed) => s.startedBy === host || adopted.has(s.sessionId)

function markOf(s: Listed, plan: Plan): Mark {
  if (s.state === 'needs_input') return 'ask'
  if (isLive(s)) return 'working'
  if (s.state === 'failed') return 'stop'
  if (s.state === 'unread') return 'end'
  return plan.some(p => p.state !== 'completed') ? 'pause' : 'done'
}

// Faut-il montrer cette session? Tient `shown` à jour; vrai s'il a changé.
function sort(s: Listed, now: number): boolean {
  const how = shown.get(s.sessionId)
  let next: Shown | undefined = how
  if (isLive(s)) next = how === 'closed' ? 'closed' : 'open'
  else if (how === 'closed') next = 'away'
  else if (isLinked(s)) {
    // Une vieille session déjà finie ne ressort pas
    if (!how && now - Date.parse(s.lastActivityAt ?? '') <= DAY_MS) next = 'open'
  } else if (s.state !== 'unread' && s.state !== 'failed') next = undefined
  if (next === how) return false
  if (next) shown.set(s.sessionId, next)
  else shown.delete(s.sessionId)
  return true
}

async function look($: any): Promise<void> {
  if (!host) host = await whoami($)
  if (!host) return
  const now = await $.clock.now()
  const others = (await listed($)).filter(s => !s.isArchived && s.sessionId !== host)
  const seen: Row[] = []
  let isChanged = false
  await loadShown($)
  for (const s of others) {
    if (sort(s, now)) isChanged = true
    if (shown.get(s.sessionId) !== 'open') continue
    const card = await cardOf($, s.sessionId)
    const plan = await follow($, s.sessionId, card.file)
    seen.push({ id: s.sessionId, title: s.title ?? 'Session', model: card.model, mark: markOf(s, plan), isHere: false, ...split(plan) })
  }
  if (isChanged) await saveShown($)
  for (const id of tracks.keys()) {
    if (id === host || seen.some(r => r.id === id)) continue
    tracks.delete(id)
    known.delete(id)
  }
  seen.sort((a, b) => (a.id < b.id ? -1 : 1))
  const card = await cardOf($, host)
  const plan = await follow($, host, card.file)
  seen.unshift({ id: host, title: card.title ?? 'Session', model: card.model, mark: 'working', isHere: true, ...split(plan) })
  gap = isTurnOpen || seen.some(r => !r.isHere && (r.mark === 'working' || r.mark === 'ask')) ? EVERY.busy : EVERY.calm
  // On n'écrit que ce qui change: sinon le rond repartirait de zéro à chaque lecture
  // Une ligne fermée pendant la lecture ne doit pas revenir.
  const list = seen.filter(r => shown.get(r.id) !== 'closed')
  if (JSON.stringify(await read($, rows)) !== JSON.stringify(list)) await update($, rows, () => list)
}

function refresh($: any): void {
  if (isBusyReading) return
  isBusyReading = true
  waited = 0
  look($)
    .catch(() => {
      gap = RETRY
    })
    .finally(() => {
      isBusyReading = false
    })
}

const svg = (w: number, h: number, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`

// Logos d'état (série A, validée le 12/12): plein quand c'est à l'utilisateur
// d'agir, contour sinon. Centrés dans 14 px: mesuré sur capture, c'est le milieu
// du texte (le décalage de 3 px de la ligne de statut les mettait 2 px trop bas).
const ring = (color: string, opacity = 1, w = 1.6) =>
  `<circle cx="7" cy="7" r="5.6" fill="none" stroke="${color}" stroke-opacity="${opacity}" stroke-width="${w}"/>`
const disc = (color: string) => `<circle cx="7" cy="7" r="6.4" fill="${color}"/>`
const dot = (y: number) => `<circle cx="7" cy="${y}" r="0.95" fill="${INSIDE}"/>`
const line = (d: string, color: string, w: number, more = '') =>
  `<path d="${d}" fill="none" stroke="${color}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round">${more}</path>`
const CHECK = 'M4.3 7.2L6.2 9.1L9.8 5.1'
const QUESTION = 'M5.2 5.4A1.8 1.8 0 1 1 7.6 7.1Q7 7.4 7 8'
const TURN = '<animateTransform attributeName="transform" type="rotate" from="0 7 7" to="360 7 7" dur="1s" repeatCount="indefinite"/>'

const ICON: Record<Mark, string> = {
  working: svg(14, 14, ring(GREY, 0.28, 2.2) + line('M7 1.4A5.6 5.6 0 0 1 12.6 7', RUN, 2.2, TURN)),
  pause: svg(14, 14, ring(GREY, 0.9) + line('M7 4V7.2L9 8.4', GREY, 1.5)),
  ask: svg(14, 14, disc(ASK) + line(QUESTION, INSIDE, 1.6) + dot(10)),
  stop: svg(14, 14, disc(STOP) + line('M7 3.9V7.6', INSIDE, 1.8) + dot(10.1)),
  end: svg(14, 14, disc(DONE) + line(CHECK, INSIDE, 1.8)),
  done: svg(14, 14, ring(GREY, 0.6) + line(CHECK, GREY, 1.5)),
}
const ARROW = svg(16, 14, line('M2 7H13M10 4L13 7L10 10', GREY, 1.2))
const CROSS = svg(14, 17, `<path d="M3.5 6.5L10.5 13.5M10.5 6.5L3.5 13.5" fill="none" stroke="${LABEL}" stroke-width="1.4" stroke-linecap="round"/>`)
// Trait entre ce bandeau et la ligne de statut. L'app borne un dessin à la largeur
// disponible (max-width: 100%): 4096 px donnent donc toujours toute la place.
const FULL = 4096
const RULE = `<svg xmlns="http://www.w3.org/2000/svg" width="${FULL}" height="1" viewBox="0 0 ${FULL} 1" preserveAspectRatio="none"><rect width="${FULL}" height="1" fill="${BAR}"/></svg>`
const SEP = svg(5, 14, `<rect x="2" y="0" width="1" height="14" fill="${BAR}"/>`)

// Cran de l'étape en cours: la couleur de son logo
const NOTCH: Record<Mark, string> = { working: RUN, ask: ASK, stop: STOP, pause: TITLE, end: GREY, done: GREY }

// Au travail, le cran en cours respire, comme le rond qui tourne à côté
const PULSE = '<animate attributeName="fill-opacity" values="1;0.35;1" dur="1.6s" calcMode="spline" keyTimes="0;0.5;1" keySplines="0.4 0 0.6 1;0.4 0 0.6 1" repeatCount="indefinite"/>'

const stepsOf = (r: Row) => (r.now ? r.past + 1 + r.rest.length : 0)

// Barre des étapes: un cran par étape. Faites en gris clair, en cours dans la
// couleur de l'état, à venir en gris foncé.
function meter(r: Row): string {
  const n = Math.min(stepsOf(r), MAX_NOTCHES)
  const space = n > 14 ? 1 : 2
  const w = (METER_W - space * (n - 1)) / n
  let body = ''
  for (let i = 0; i < n; i++) {
    const fill = i < r.past ? GREY : i === r.past ? NOTCH[r.mark] : TODO
    body += `<rect x="${(i * (w + space)).toFixed(2)}" y="5" width="${w.toFixed(2)}" height="4" rx="${Math.min(1.5, w / 2).toFixed(2)}" fill="${fill}">${i === r.past && r.mark === 'working' ? PULSE : ''}</rect>`
  }
  return svg(METER_W, 14, body)
}

// Dit par les lecteurs d'écran seulement: à l'écran, le logo suffit
const ALT: Record<Mark, string> = { working: 'en cours', ask: 'attend ta réponse', stop: 'arrêtée', end: 'finie', done: 'finie', pause: 'en attente' }
const GLYPH: Record<Mark, string> = { working: '◐', ask: '◉', stop: '⊖', end: '✓', done: '✓', pause: '◔' }
const INK: Record<Mark, string | undefined> = { working: undefined, ask: ASK, stop: STOP, end: undefined, done: undefined, pause: undefined }

const RANK: Record<Mark, number> = { ask: 0, stop: 1, working: 2, end: 3, pause: 4, done: 5 }

const REST_W = 18 // place gardée aux étapes restantes, même après une longue étape en cours

const ME = 'suivi-sessions'
const STATUS = 'ligne-statut' // le mod voisin, dans le même dépôt
const nameOf = (plugin: string) => plugin.split('@')[0]
const loaded = { plugin: 'engine', key: 'plugins' } as const

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    recall($)
      .catch(() => undefined)
      .finally(() => refresh($))
    $.clock.every(TICK_MS, () => {
      waited += 1
      if (waited >= gap) refresh($)
    })
    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    const r = await next(e)
    if (adopt(e.tool, e)) {
      const to = String((e as any).to ?? (e as any).session_id)
      if (shown.get(to) !== 'open') {
        shown.set(to, 'open')
        saveShown($).catch(() => undefined)
      }
      refresh($)
    } else if (/^mcp__ccd_(session(_mgmt)?__(start|stop|archive)_session|turn__(update_plan|wrap_up))$/.test(e.tool)) refresh($)
    return r
  }).catch(($, e, next) => next(e))

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      isTurnOpen = true
      refresh($)
    }
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) {
      isTurnOpen = false
      // Fermée par la croix: elle revient au prochain travail
      if (host && shown.delete(host)) saveShown($).catch(() => undefined)
    }
    refresh($)
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const list = (await read($, rows)).filter(r => !r.isHere || e.props.isWorking)
    if (e.props.hasSurvey || list.length === 0) return next(e)
    // Trop de sessions: celle-ci, puis celles qui attendent, sont arrêtées ou travaillent d'abord
    const urgent = [...list].sort((a, b) => Number(b.isHere) - Number(a.isHere) || RANK[a.mark] - RANK[b.mark]).slice(0, MAX_ROWS)
    const visible = list.filter(r => urgent.includes(r))
    const { value: plugins } = await $.state.get(loaded)
    const isRuled = (plugins ?? []).some(p => nameOf(p.name) === STATUS && p.state === 'enabled')
    const ui: any = $.ui.resolve(e)
    const { Box, Text, Button } = ui
    // Le terminal ne dessine pas: des signes à la place
    const Svg = e.surface === 'terminal' ? undefined : ui.Svg
    // Seule l'application de bureau laisse un dessin réagir au pointeur
    const canRun = e.surface === 'desktop'
    const draw = (key: string, source: string, alt: string, w: number, glyph: string, color = LABEL) => (
      <Box key={key} flexShrink={0}>
        {Svg ? <Svg source={source} alt={alt} width={w} height={14} /> : <Text size="caption" color={color}>{glyph}</Text>}
      </Box>
    )
    // Première ligne: qui (titre, modèle, effort). Seconde: où elle en est.
    // L'étape en cours reste en place; les suivantes défilent dans ce qui reste de la ligne.
    const row = (r: Row) => {
      const isOver = r.mark === 'end' || r.mark === 'done'
      const total = stepsOf(r)
      const made = r.past + (isOver && !r.rest.length ? 1 : 0)
      return (
        <Box key={r.id} flexDirection="column" gap="sm" width="100%">
          <Box flexDirection="row" alignItems="center" gap={2} width="100%">
            <Box flexDirection="row" alignItems="center" gap={1} flexShrink={1} minWidth={0} overflow="hidden">
              <Box flexShrink={1} minWidth={0} overflow="hidden">
                <Text size="caption" maxLines={1} color={TITLE}>{r.title}</Text>
              </Box>
              {r.isHere ? (
                <Box flexShrink={0}>
                  <Text size="caption" maxLines={1} weight="medium">(ici)</Text>
                </Box>
              ) : null}
            </Box>
            {r.model ? draw('sep', SEP, '|', 5, '│', BAR) : null}
            {r.model ? (
              <Box flexShrink={0}>
                <Text size="caption" maxLines={1} color={LABEL}>{r.model}</Text>
              </Box>
            ) : null}
            <Box flexGrow={1} />
            <Box flexShrink={0}>
              <Button key={`fermer:${r.id}`} label={Svg ? 'Fermer' : '×'} plain onPress={() => close($, r.id)}>
                {Svg ? <Svg source={CROSS} alt="Fermer" width={14} height={17} /> : null}
              </Button>
            </Box>
          </Box>
          <Box flexDirection="row" alignItems="center" gap={1} width="100%" overflow="hidden">
            {total > 1 ? draw('meter', meter(r), `${made} étapes finies sur ${total}`, METER_W, '▰'.repeat(made) + '▱'.repeat(total - made)) : null}
            {draw('now', ICON[r.mark], ALT[r.mark], 14, GLYPH[r.mark])}
            {r.now ? (
              <Box flexShrink={1} minWidth={0} overflow="hidden">
                <Text size="caption" maxLines={1} weight="medium" color={INK[r.mark]}>{r.now}</Text>
              </Box>
            ) : null}
            {!isOver && r.rest.length > 0 ? (
              <Box key="rest" flexDirection="row" alignItems="center" gap={canRun ? 0 : 1} width={0} minWidth={REST_W} flexGrow={1} overflow="hidden">
                {draw('arrow', ARROW, 'puis', 16, '→')}
                <Box flexGrow={1} width={0} overflow="hidden">
                  {canRun ? (
                    <Svg source={strip(r.rest)} alt={`Ensuite : ${r.rest.join(', ')}`} width={FULL} height={STRIP_H} isInteractive />
                  ) : (
                    <Text size="caption" maxLines={1} color={LABEL}>{r.rest.map(s => `○ ${s}`).join(' → ')}</Text>
                  )}
                </Box>
              </Box>
            ) : null}
          </Box>
        </Box>
      )
    }

    // Entre deux sessions, un grand écart; autour du trait, un petit. Mesuré le
    // 12/12 sur capture (affichage à 125 %), avec « lg »: 28 px au-dessus du
    // trait, 26 en dessous (14 de marge + les 12 que l'app met entre deux mods).
    // Sur le bureau, « xs » vaut 8 px et un cran chiffré 10 px: -0,5 reprend
    // 5 des 12 px de l'app, pour un écart égal des deux côtés. Ailleurs, les
    // crans nommés valent 0 ligne en hauteur: rien à reprendre.
    // Entre deux sessions, « lg » (28 px sur le bureau) était un peu trop: 2 crans
    // font 20 px, assez pour les distinguer des 12 px qui séparent titre et étapes.
    const isDesk = e.surface === 'desktop'
    const isTight = isRuled && isDesk
    return (
      <Box flexDirection="column" width="100%" paddingX={2} marginBottom={isTight ? -0.5 : undefined} gap="xs">
        <Box flexDirection="column" width="100%" gap={isDesk ? 2 : 'lg'}>
          {visible.map(row)}
          {list.length > MAX_ROWS ? <Text size="caption" color={LABEL}>{`+ ${list.length - MAX_ROWS} ${list.length - MAX_ROWS > 1 ? 'autres' : 'autre'}`}</Text> : null}
        </Box>
        {isRuled ? (
          <Box width="100%" overflow="hidden">
            {Svg ? <Svg source={RULE} alt="" width={FULL} height={1} /> : <Text color={BAR} maxLines={1}>{'─'.repeat(Math.max(1, e.props.bodyColumns - 4))}</Text>}
          </Box>
        ) : null}
      </Box>
    )
  })

  // Ce bandeau d'abord, au-dessus de la ligne de statut et des autres mods
  on('ui.render', { component: 'AbovePromptList' }, async ($, e, next) => {
    const isMine = (r: { plugin: string }) => nameOf(r.plugin) === ME
    const order = [...e.props.rows.filter(isMine), ...e.props.rows.filter(r => !isMine(r))]
    return next({ ...e, props: { ...e.props, rows: order } })
  })
}
