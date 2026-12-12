import { expect, mock, test } from 'claude-code/testing'

const BAND = {
  plugin: 'ligne-statut',
  component: 'AbovePrompt',
  requestId: 'band',
  surface: 'desktop',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 100, scroll: { offset: 0, bodyRows: 10 }, view: {} },
} as const

const pause = (ms: number) => new Promise<void>(r => setTimeout(r, ms))

test('la fenêtre lue trop tôt (1000k) est corrigée dès que le moteur donne la vraie (400k)', async ($, on) => {
  let real = 1_000_000
  let asks = 0
  let now = 1_000_000_000
  let later: (() => void) | undefined
  mock.store(on)
  on('session.id', () => ({ value: 's' }))
  on('env.get', () => ({ value: undefined }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: '' } }))
  on('ui.status', () => ({ value: undefined }))
  on('clock.now', () => ({ value: now }))
  on('clock.after', () => new Promise(r => (later = () => r({ value: undefined } as any))))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('session.usage', (_: any, e: any) => {
    if (e.breakdown) asks += 1
    return { value: { context: { tokens: 200_000, window: 1_000_000, breakdown: e.breakdown ? { rawMaxTokens: real } : undefined }, cost: { usd: 1, hasUnknownPrice: false }, rateLimits: [] } }
  })
  on('ui.render', ($: any, e: any) => {
    const { Text } = $.ui.resolve(e)
    return <Text>moteur</Text>
  })
  const line = async () => {
    const ui = await $.ui.mount(BAND)
    const text = (await ui.findAll({ type: 'Text' })).map((t: any) => t.text).join(' | ')
    await ui.unmount()
    return text
  }

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await pause(50)
  expect(await line()).toContain('1000k')

  real = 400_000
  now += 16_000
  later?.()
  await pause(50)
  const text = await line()
  expect(text).toContain('400k')
  expect(text).toContain('50%')

  // Une fois connue, elle n'est plus redemandée à chaque affichage
  const before = asks
  await line()
  await line()
  expect(asks).toBe(before)
})
