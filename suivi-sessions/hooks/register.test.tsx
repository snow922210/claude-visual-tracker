import { expect, mock, test } from 'claude-code/testing'

import { modelLabel } from './model'
import { applyLines, applyPlan, split } from './plan'
import { strip, widthOf } from './strip'

const items = ['Lire', 'Reproduire', 'Corriger', 'Murs', 'Mesures', 'Planche'].map((content, i) => ({
  content,
  status: i === 0 ? 'in_progress' : 'pending',
}))

const call = (id: string, input: unknown) =>
  JSON.stringify({ message: { content: [{ type: 'tool_use', id, name: 'mcp__ccd_turn__update_plan', input }] } })

test('la liste suit avance, fini et départ', () => {
  let p = applyPlan([], { items })
  expect(split(p)).toEqual({ past: 0, now: 'Lire', rest: ['Reproduire', 'Corriger', 'Murs', 'Mesures', 'Planche'] })
  p = applyPlan(p, { advance: true })
  expect(split(p)).toEqual({ past: 1, now: 'Reproduire', rest: ['Corriger', 'Murs', 'Mesures', 'Planche'] })
  p = applyPlan(p, { done: [2, 3], start: 4 })
  expect(split(p)).toEqual({ past: 3, now: 'Murs', rest: ['Mesures', 'Planche'] })
  p = applyPlan(applyPlan(p, { advance: true }), { advance: true })
  expect(split(p)).toEqual({ past: 5, now: 'Planche', rest: [] })
  expect(split(applyPlan(p, { advance: true }))).toEqual({ past: 5, now: 'Planche', rest: [] })
})

test('la liste qui défile porte toutes les étapes, sans balise venue d un nom', () => {
  const s = strip(['Lire <b>', 'Murs & sols'])
  expect(s.split('Lire &lt;b&gt;').length - 1).toBe(2)
  expect(s.split('Murs &amp; sols').length - 1).toBe(2)
  expect(s.includes('.s:hover{animation-play-state:paused}')).toBe(true)
  expect(widthOf('é')).toBe(widthOf('e'))
})

test('une flèche entre deux étapes qui défilent, aucune là où la liste recommence', () => {
  const arrows = (s: string) => s.split('M2 8H13').length - 1
  // Deux exemplaires de la liste: l'original et la copie qui le suit
  expect(arrows(strip(['Lire', 'Murs', 'Planche']))).toBe(4)
  expect(arrows(strip(['Lire']))).toBe(0)
})

test('un appel écrit deux fois ne compte qu une fois, une ligne coupée est ignorée', () => {
  const text = [call('a', { items }), call('b', { advance: true }), call('b', { advance: true }), call('c', { advance: true }).slice(0, 60)].join('\n')
  expect(split(applyLines([], text, new Set())).now).toBe('Reproduire')
})

const HOST = 'local_aaaaaaaa'
const KID = 'local_bbbbbbbb'
const ENV: Record<string, string> = {
  USERPROFILE: 'C:/u',
}
const path = (e: any) => String(e.path).replace(/\\/g, '/')
const bandOf = (isWorking: boolean) => ({
  plugin: 'suivi-sessions',
  component: 'AbovePrompt',
  requestId: 'band',
  props: { hasSurvey: false, isCollapsed: false, isWorking, maxRows: 10, bodyColumns: 100, scroll: { offset: 0, bodyRows: 10 }, view: {} },
}) as const

function engine(on: any, kids: unknown[], lines: string, own = '', kept: Record<string, unknown> = {}) {
  mock.store(on, kept)
  const size = (s: string) => new TextEncoder().encode(s).length
  on('env.get', (_: any, e: any) => ({ value: e.name === 'CLAUDE_CODE_HOST_SESSION_ID' ? HOST : ENV[e.name] }))
  on('clock.now', () => ({ value: Date.parse('2026-12-12T08:00:00Z') }))
  on('clock.every', () => new Promise(() => undefined))
  on('mcp.call', () => ({ value: { isError: false, content: [{ type: 'text', text: JSON.stringify(kids) }] } }))
  const TREE: Record<string, string[]> = {
    'C:/u/AppData/Local/Claude-Data': ['app'],
    'C:/u/AppData/Local/Claude-Data/app/claude-code-sessions': ['autre', 'compte'],
    'C:/u/AppData/Local/Claude-Data/app/claude-code-sessions/autre': ['org'],
    'C:/u/AppData/Local/Claude-Data/app/claude-code-sessions/compte': ['org'],
  }
  on('fs.list', (_: any, e: any) => ({ value: (TREE[path(e)] ?? []).map(name => ({ name, kind: 'dir', size: 0, mtimeMs: 0 })) }))
  on('fs.stat', (_: any, e: any) => path(e).includes('/autre/') ? { deny: 'absent' } : ({ value: { kind: 'file', size: size(path(e).endsWith('moi.jsonl') ? own : lines), mtimeMs: 0, version: '1' } }))
  on('fs.read', (_: any, e: any) => ({
    value: path(e).endsWith(`C:/u/AppData/Local/Claude-Data/app/claude-code-sessions/compte/org/${KID}.json`)
      ? JSON.stringify({ cliSessionId: 's', cwd: 'C:\\a_b\\.c', model: 'claude-sonnet-5-5', effort: 'medium' })
      : path(e).endsWith(`${HOST}.json`)
        ? JSON.stringify({ cliSessionId: 'moi', cwd: 'C:\\a', title: 'Ma session', model: 'claude-opus-5-5', effort: 'xhigh' })
        : path(e).endsWith('C:/u/.claude/projects/C--a/moi.jsonl') ? own
          : path(e).endsWith('C:/u/.claude/projects/C--a-b--c/s.jsonl') ? lines : '',
  }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('ui.render', ($: any, e: any) => {
    const { Text } = $.ui.resolve(e)
    return <Text>moteur</Text>
  })
}

const kid = (more: object) => ({ sessionId: KID, title: 'Style D', state: 'working', isArchived: false, startedBy: HOST, lastActivityAt: '2026-12-12T07:59:00Z', ...more })

const settle = () => new Promise<void>(r => setTimeout(r, 50))
// Les textes de la ligne. L'état ne se lit que sur le logo: les tests le
// vérifient au terminal, où chaque logo est un signe.
// « moteur »: ce que Claude Code dessine à côté de la ligne du mod
async function said(ui: any): Promise<string> {
  const out: string[] = (await ui.findAll({ type: 'Text' })).map((x: any) => x.text)
  return out.length > 1 && out.at(-1) === 'moteur' ? out.slice(0, -1).join(' | ') : out.join(' | ')
}

async function open($: any, surface: string, isWorking = false): Promise<any> {
  await $.session.start({ cwd: '/', surface, isInteractive: true })
  await settle()
  return $.ui.mount({ ...bandOf(isWorking), surface })
}

async function words($: any, surface: string, isWorking = false): Promise<string> {
  const ui = await open($, surface, isWorking)
  const text = await said(ui)
  await ui.unmount()
  return text
}

test('une session qui travaille montre l étape en cours', async ($, on) => {
  engine(on, [kid({})], `${call('a', { items })}\n${call('b', { done: [1, 2], start: 3 })}\n`)
  expect(await words($, 'desktop')).toBe('Style D | Sonnet 5.5 · Moyen | Corriger')
})

test('le terminal, sans dessin, écrit des signes', async ($, on) => {
  engine(on, [kid({})], `${call('a', { items })}\n${call('b', { done: [1, 2], start: 3 })}\n`)
  expect(await words($, 'terminal')).toBe('Style D | │ | Sonnet 5.5 · Moyen | ▰▰▱▱▱▱ | ◐ | Corriger | → | ○ Murs → ○ Mesures → ○ Planche')
})

const OTHER = 'local_dddddddd'
const other = (more: object) => kid({ sessionId: OTHER, startedBy: 'local_x', title: 'Autre', ...more })

test('toute session en cours s affiche, même lancée d ailleurs', async ($, on) => {
  engine(on, [other({})], '')
  expect(await words($, 'desktop')).toBe('Autre')
})

test('cette session s affiche en premier, avec (ici), pendant qu elle travaille', async ($, on) => {
  engine(on, [other({})], '', `${call('a', { items })}\n`)
  expect(await words($, 'terminal', true)).toBe('Ma session | (ici) | │ | Opus 5.5 · Extra | ▱▱▱▱▱▱ | ◐ | Lire | → | ○ Reproduire → ○ Corriger → ○ Murs → ○ Mesures → ○ Planche | Autre | ◐')
  expect(await words($, 'desktop', false)).toBe('Autre')
})

test('cette session s affiche même seule, et (ici) est en gras comme l étape en cours', async ($, on) => {
  engine(on, [], '', `${call('a', { items })}\n`)
  const ui = await open($, 'desktop', true)
  expect(await said(ui)).toBe('Ma session | (ici) | Opus 5.5 · Extra | Lire')
  const look = (await ui.findAll({ type: 'Text' })).filter((x: any) => x.text === '(ici)' || x.text === 'Lire').map((x: any) => [x.props.weight, x.props.color])
  expect(look).toEqual([['medium', undefined], ['medium', undefined]])
  await ui.unmount()
  expect(await words($, 'desktop', false)).toBe('moteur')
})

test('cette session fermée par la croix revient à son prochain travail', async ($, on) => {
  engine(on, [], '')
  on('turn.complete', () => ({ text: '' }))
  const ui = await open($, 'desktop', true)
  await ui.press({ key: `fermer:${HOST}` })
  await settle()
  expect(await said(ui)).toBe('moteur')
  await $.turn.complete({ turnId: 't', reason: 'answer', text: '' })
  await settle()
  expect(await said(ui)).toContain('(ici)')
  await ui.unmount()
})

test('un trait sépare le bandeau de la ligne de statut, si elle est installée', async ($, on) => {
  engine(on, [other({})], '')
  let plugins: unknown[] = [{ name: 'ligne-statut@x', scope: 'user', state: 'enabled' }]
  on('state.get', { plugin: 'engine', key: 'plugins' }, () => ({ value: { value: plugins, version: 1 } }))
  const rules = async () => {
    const ui = await open($, 'desktop')
    const found = (await ui.findAll({ type: 'Svg' })).filter((x: any) => x.props.height === 1)
    await ui.unmount()
    return found.map((x: any) => x.props.width)
  }
  expect(await rules()).toEqual([4096])
  expect(await words($, 'terminal')).toBe(`Autre | ◐ | ${'─'.repeat(96)}`)
  plugins = [{ name: 'ligne-statut@x', scope: 'user', state: 'disabled' }]
  expect(await rules()).toEqual([])
})

test('autour du trait, un petit écart égal des deux côtés, sur le bureau seulement', async ($, on) => {
  engine(on, [other({})], '')
  let plugins: unknown[] = [{ name: 'ligne-statut@x', scope: 'user', state: 'enabled' }]
  on('state.get', { plugin: 'engine', key: 'plugins' }, () => ({ value: { value: plugins, version: 1 } }))
  const pulls = async (surface: string) => {
    const ui = await open($, surface)
    const found = (await ui.findAll({ type: 'Box' })).filter((x: any) => x.props.marginBottom !== undefined)
    const gaps = (await ui.findAll({ type: 'Box' })).filter((x: any) => x.props.paddingX === 2).map((x: any) => x.props.gap)
    await ui.unmount()
    return [found.map((x: any) => x.props.marginBottom), gaps]
  }
  expect(await pulls('desktop')).toEqual([[-0.5], ['xs']])
  expect(await pulls('terminal')).toEqual([[], ['xs']])
  plugins = []
  expect(await pulls('desktop')).toEqual([[], ['xs']])
})

test('entre deux sessions, 20 px sur le bureau, une ligne au terminal', async ($, on) => {
  engine(on, [other({}), kid({})], '')
  const between = async (surface: string) => {
    const ui = await open($, surface)
    const gaps = (await ui.findAll({ type: 'Box' })).filter((x: any) => x.props.flexDirection === 'column' && x.props.paddingX === undefined && x.props.width === '100%' && x.props.gap !== 'sm').map((x: any) => x.props.gap)
    await ui.unmount()
    return gaps
  }
  expect(await between('desktop')).toEqual([2])
  expect(await between('terminal')).toEqual(['lg'])
})

test('le bandeau passe au-dessus des autres mods', async ($: any) => {
  const row = (plugin: string) => ({ plugin, tree: { type: 'Box', props: {}, children: [{ type: 'Text', props: {}, children: [plugin] }] } })
  const ui = await $.ui.mount({ ...bandOf(false), component: 'AbovePromptList', surface: 'desktop', props: { ...bandOf(false).props, rows: ['ligne-statut', 'autre', 'suivi-sessions'].map(row) } })
  expect((await ui.findAll({ type: 'Text' })).map((x: any) => x.text)).toEqual(['suivi-sessions', 'ligne-statut', 'autre'])
  await ui.unmount()
})

test('trop de sessions: celle-ci reste visible', async ($, on) => {
  engine(on, ['1', '2', '3', '4'].map(n => other({ sessionId: `local_${n}`, title: `S${n}`, state: 'needs_input' })), '')
  expect(await words($, 'desktop', true)).toBe('Ma session | (ici) | Opus 5.5 · Extra | S1 | S2 | S3 | + 1 autre')
})

test('une session d ailleurs à l arrêt, ou archivée, ne s affiche pas', async ($, on) => {
  engine(on, [other({ state: 'idle' }), other({ sessionId: 'local_eeeeeeee', state: 'unread' }), other({ sessionId: 'local_ffffffff', isArchived: true })], '')
  expect(await words($, 'desktop')).toBe('moteur')
})

test('une session d ailleurs reste jusqu à ce que son résultat soit lu', async ($, on) => {
  const kids = [other({})]
  engine(on, kids, '')
  expect(await words($, 'terminal')).toBe('Autre | ◐')
  kids[0] = other({ state: 'unread' })
  expect(await words($, 'terminal')).toBe('Autre | ✓')
  kids[0] = other({ state: 'idle' })
  expect(await words($, 'terminal')).toBe('moteur')
})

test('une session d ailleurs fermée par la croix revient à son prochain travail', async ($, on) => {
  const kids = [other({})]
  engine(on, kids, '', '', { [`vues:${HOST}`]: [[OTHER, 'closed']] })
  expect(await words($, 'desktop')).toBe('moteur')
  kids[0] = other({ state: 'idle' })
  expect(await words($, 'desktop')).toBe('moteur')
  kids[0] = other({})
  expect(await words($, 'desktop')).toBe('Autre')
})

test('une session lancée d ici et fermée par la croix ne revient que si elle retravaille', async ($, on) => {
  const kids = [kid({ state: 'idle' })]
  engine(on, kids, '', '', { [`vues:${HOST}`]: [[KID, 'closed']] })
  expect(await words($, 'desktop')).toBe('moteur')
  expect(await words($, 'desktop')).toBe('moteur')
  kids[0] = kid({})
  expect(await words($, 'desktop')).toContain('Style D')
})

test('trop de sessions: celle qui attend une réponse reste visible', async ($, on) => {
  const many = ['1', '2', '3', '4', '5'].map(n => other({ sessionId: `local_${n}`, title: `S${n}`, state: n === '5' ? 'needs_input' : 'working' }))
  engine(on, many, '')
  expect(await words($, 'desktop')).toBe('S1 | S2 | S3 | S5 | + 1 autre')
})

test('une session finie ou arrêtée le dit', async ($, on) => {
  engine(on, [kid({ state: 'unread' }), kid({ sessionId: 'local_cccccccc', state: 'failed', title: 'Bras' })], '')
  expect(await words($, 'desktop')).toBe('Style D | Sonnet 5.5 · Moyen | Bras')
  expect(await words($, 'terminal')).toBe('Style D | │ | Sonnet 5.5 · Moyen | ✓ | Bras | ⊖')
})

test('une session à qui la principale a écrit est suivie, même lancée par une autre', async ($, on) => {
  const own = JSON.stringify({ message: { content: [{ type: 'tool_use', id: 'x', name: 'SendMessage', input: { to: KID, message: 'go' } }] } })
  engine(on, [kid({ startedBy: 'local_x' })], `${call('a', { items })}\n`, `${own}\n`)
  expect(await words($, 'desktop')).toBe('Style D | Sonnet 5.5 · Moyen | Lire')
})

test('une session à l arrêt avec des étapes restantes est en attente', async ($, on) => {
  engine(on, [kid({ state: 'idle' })], `${call('a', { items })}\n`)
  expect(await words($, 'terminal')).toBe('Style D | │ | Sonnet 5.5 · Moyen | ▱▱▱▱▱▱ | ◔ | Lire | → | ○ Reproduire → ○ Corriger → ○ Murs → ○ Mesures → ○ Planche')
})

test('une session close qui a fini sa liste est dite finie', async ($, on) => {
  const wrap = JSON.stringify({ message: { content: [{ type: 'tool_use', id: 'w', name: 'mcp__ccd_turn__wrap_up', input: { recap: 'ok' } }] } })
  engine(on, [kid({ state: 'idle' })], `${call('a', { items })}\n${wrap}\n`)
  expect(await words($, 'terminal')).toBe('Style D | │ | Sonnet 5.5 · Moyen | ▰▰▰▰▰▰ | ✓ | Planche')
})

test('une session finie reste affichée, une vieille ne ressort pas', async ($, on) => {
  const old = kid({ sessionId: 'local_cccccccc', title: 'Vieille', state: 'idle', lastActivityAt: '2026-12-10T07:59:00Z' })
  engine(on, [kid({ state: 'idle' }), old], '')
  expect(await words($, 'desktop')).toBe('Style D | Sonnet 5.5 · Moyen')
  expect(await words($, 'desktop')).not.toContain('Vieille')
})

test('une session déjà affichée reste, même finie depuis longtemps', async ($, on) => {
  const old = kid({ state: 'idle', lastActivityAt: '2026-12-01T07:59:00Z' })
  engine(on, [old], '', '', { [`vues:${HOST}`]: [[KID, 'open']] })
  expect(await words($, 'desktop')).toContain('Style D')
})

test('une ligne fermée avant un redémarrage reste fermée', async ($, on) => {
  engine(on, [kid({})], '', '', { [`vues:${HOST}`]: [[KID, 'closed']] })
  expect(await words($, 'desktop')).toBe('moteur')
})

test('la croix ferme la ligne, et elle reste fermée', async ($, on) => {
  engine(on, [kid({})], `${call('a', { items })}\n`)
  const ui = await open($, 'desktop')
  expect(await said(ui)).toContain('Style D')
  await ui.press({ key: `fermer:${KID}` })
  await settle()
  expect(await said(ui)).toBe('moteur')
  await ui.unmount()
  expect(await words($, 'desktop')).toBe('moteur')
})

test('une session relancée après sa liste finie garde le nom de sa dernière étape', async ($, on) => {
  const wrap = JSON.stringify({ message: { content: [{ type: 'tool_use', id: 'w', name: 'mcp__ccd_turn__wrap_up', input: { recap: 'ok' } }] } })
  engine(on, [kid({ state: 'working' })], `${call('a', { items })}\n${wrap}\n`)
  expect(await words($, 'terminal')).toBe('Style D | │ | Sonnet 5.5 · Moyen | ▰▰▰▰▰▱ | ◐ | Planche')
})

test('le modèle et l effort s écrivent comme dans l app', () => {
  expect(modelLabel('claude-opus-5-5', 'xhigh')).toBe('Opus 5.5 · Extra')
  expect(modelLabel('claude-fable-5', 'high')).toBe('Fable 5 · Élevé')
  expect(modelLabel('claude-haiku-4-5-20251001', undefined)).toBe('Haiku 4.5')
  expect(modelLabel('claude-opus-5-5[1m]', 'max')).toBe('Opus 5.5 · Max')
  expect(modelLabel('sonnet', 'nouveau')).toBe('Sonnet · nouveau')
  expect(modelLabel(undefined, undefined)).toBe('')
})

test('le cran en cours ne pulse que si la session travaille', async ($, on) => {
  const kids = [kid({})]
  engine(on, kids, `${call('a', { items })}\n`)
  const bar = async () => {
    const ui = await open($, 'desktop')
    const all = await ui.findAll({ type: 'Svg' })
    const found = all.map((x: any) => String(x.props.source)).find((s: string) => s.includes('width="72"')) ?? ''
    await ui.unmount()
    return found
  }
  const busy = await bar()
  expect(busy.split('<rect').length - 1).toBe(6)
  expect(busy).toContain('<animate ')
  kids[0] = kid({ state: 'idle' })
  expect(await bar()).not.toContain('<animate ')
})
