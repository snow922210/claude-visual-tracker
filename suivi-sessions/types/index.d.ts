// working: elle travaille; ask: elle attend une réponse; stop: arrêtée sur une
// erreur; end: finie, pas encore lue; done: finie et lue; pause: à l'arrêt avec
// des étapes restantes
export type Mark = 'working' | 'ask' | 'stop' | 'end' | 'done' | 'pause'

export type Row = {
  id: string
  title: string
  model: string // « Sonnet 5.5 · Moyen », '' si inconnu
  mark: Mark
  isHere: boolean // la session où l'on se trouve
  past: number // nombre d'étapes finies
  now: string // nom de l'étape en cours ('' si inconnu)
  next: string // nom de l'étape suivante ('' s'il n'y en a pas)
  after: number // nombre d'étapes après la suivante
}

declare module 'claude-code' {
  interface PluginState {
    'suivi-sessions': { rows: Shaped<Row[]> }
  }
}
