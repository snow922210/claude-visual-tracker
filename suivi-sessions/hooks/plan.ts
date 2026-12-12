// La liste d'étapes d'une session, reconstruite depuis ses appels à update_plan
export type Step = { text: string; state: 'pending' | 'in_progress' | 'completed' }
export type Plan = Step[]

export const PLAN_TOOL = 'mcp__ccd_turn__update_plan'
// La clôture d'un tour coche toute la liste, sauf si la session attend une réponse
export const WRAP_TOOL = 'mcp__ccd_turn__wrap_up'

type Input = { items?: unknown; advance?: unknown; done?: unknown; start?: unknown }

function isStep(x: unknown): x is { content: string; status: Step['state'] } {
  const s = x as { content?: unknown; status?: unknown } | null
  return !!s && typeof s.content === 'string' && (s.status === 'pending' || s.status === 'in_progress' || s.status === 'completed')
}

export function applyPlan(plan: Plan, input: Input): Plan {
  if (Array.isArray(input.items)) return input.items.filter(isStep).map(s => ({ text: s.content, state: s.status }))
  const steps = plan.map(s => ({ ...s }))
  const begin = (at: number) => {
    const s = steps[at]
    if (!s) return
    for (const o of steps) if (o.state === 'in_progress') o.state = 'completed'
    s.state = 'in_progress'
  }
  if (Array.isArray(input.done)) {
    for (const n of input.done) {
      const s = typeof n === 'number' ? steps[n - 1] : undefined
      if (s) s.state = 'completed'
    }
  }
  if (typeof input.start === 'number') begin(input.start - 1)
  if (input.advance === true) {
    for (const o of steps) if (o.state === 'in_progress') o.state = 'completed'
    const n = steps.findIndex(s => s.state === 'pending')
    if (n >= 0) begin(n)
  }
  return steps
}

// Un même appel peut être écrit deux fois dans l'historique: `seen` l'écarte
export function applyLines(plan: Plan, text: string, seen: Set<string>): Plan {
  let steps = plan
  for (const line of text.split('\n')) {
    if ((!line.includes(PLAN_TOOL) && !line.includes(WRAP_TOOL)) || !line.includes('"tool_use"')) continue
    let row: any
    try {
      row = JSON.parse(line)
    } catch {
      continue // ligne coupée
    }
    if (row?.isSidechain === true || !Array.isArray(row?.message?.content)) continue
    for (const b of row.message.content) {
      if (b?.type !== 'tool_use' || typeof b.id !== 'string' || seen.has(b.id)) continue
      if (b.name === PLAN_TOOL) steps = applyPlan(steps, b.input ?? {})
      else if (b.name === WRAP_TOOL) steps = b.input?.blocked === true ? steps : steps.map(s => ({ ...s, state: 'completed' as const }))
      else continue
      seen.add(b.id)
    }
  }
  return steps
}

export function split(plan: Plan): { past: number; now: string; next: string; after: number } {
  const past = plan.filter(s => s.state === 'completed').length
  // Liste finie: la dernière étape garde son nom à l'écran. Une session relancée
  // sans nouvelle liste, ou finie, ne perd pas ce qu'elle faisait.
  if (plan.length > 0 && past === plan.length) return { past: past - 1, now: plan[past - 1]?.text ?? '', next: '', after: 0 }
  const todo = plan.filter(s => s.state === 'pending').map(s => s.text)
  // Entre deux étapes, aucune n'est marquée en cours: la suivante en tient lieu
  const now = plan.find(s => s.state === 'in_progress')?.text ?? todo.shift() ?? ''
  return { past, now, next: todo[0] ?? '', after: Math.max(0, todo.length - 1) }
}
