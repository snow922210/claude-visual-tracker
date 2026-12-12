const EFFORT: Record<string, string> = { low: 'Faible', medium: 'Moyen', high: 'Élevé', xhigh: 'Extra', max: 'Max' }

// « claude-sonnet-5-5 », « medium » → « Sonnet 5.5 · Moyen »
export function modelLabel(model: unknown, effort: unknown): string {
  const parts: string[] = []
  if (typeof model === 'string' && model) {
    const m = /^(?:claude-)?([a-z]+)(?:-(\d{1,2}))?(?:-(\d{1,2}))?(?=$|[-[@])/.exec(model)
    parts.push(m ? [m[1]![0]!.toUpperCase() + m[1]!.slice(1), [m[2], m[3]].filter(Boolean).join('.')].filter(Boolean).join(' ') : model)
  }
  if (typeof effort === 'string' && effort) parts.push(EFFORT[effort] ?? effort)
  return parts.join(' · ')
}
