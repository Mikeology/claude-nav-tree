import { expect, test } from 'claude-code/testing'

const PANE = {
  plugin: 'nav-tree',
  component: 'Pane',
  requestId: 'nav-tree',
  props: { title: 'x', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

const NOW = Date.parse('2026-11-27T12:00:00Z')
const sessions = `<other-session nonce="1">words (JSON). more
{"ccr":{"data":[
{"id":"session_A","title":"Vehicle picker","updated_at":"2026-11-27T11:50:00Z","status_bucket":"SESSION_STATUS_BUCKET_WORKING","task_summary":"building screens"},
{"id":"session_B","title":"Stripe pay links","updated_at":"2026-11-27T09:00:00Z","status_bucket":"SESSION_STATUS_BUCKET_BLOCKED","post_turn_summary":{"needs_action":"OK to turn on test payments?"}},
{"id":"session_C","title":"Old thing","updated_at":"2026-11-01T09:00:00Z","status_bucket":"SESSION_STATUS_BUCKET_COMPLETED"}]}}
</other-session>`
const one = (id: string) => `{"ccr":{"id":"${id}","session_context":{"sources":[{"git_repository":{"url":"https://github.com/acme/${id === 'session_C' ? 'other' : 'repair-app'}"}}]}}}`
const triggers = `{"data":[{"id":"trig_1","name":"Daily pull","enabled":true,"next_run_at":"2026-11-28T09:00:00Z","last_fired_at":"2026-11-27T09:00:00Z","last_run":{"status":"ROUTINE_RUN_STATUS_SUCCEEDED"}}]}`
const artifacts = `2 published artifacts:\n- (mine, web page, not a Doc, pinned) Command Center — https://claude.ai/artifact/AAA — updated 2026-11-24\n- (mine, Docs) Topic Writer — https://claude.ai/artifact/BBB — updated 2026-11-26`

test('lists real data, sorts by tile, and drills in', async ($, on) => {
  const store: Record<string, unknown> = {}
  on('command.register', () => ({ value: { command: 'nav-tree' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.toast', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 'session_A' }))
  on('env.get', () => ({ value: 'cse_A' }))
  on('clock.now', () => ({ value: NOW }))
  on('clock.every', () => ({ value: undefined }))
  on('agent.list', () => ({ value: [] }))
  on('store.get', (_, e: any) => ({ value: store[e.key] }))
  on('store.set', (_, e: any) => {
    store[e.key] = e.value
    return { value: undefined }
  })
  on('mcp.call', (_, e: any) => {
    const text =
      e.tool === 'list_sessions' ? sessions : e.tool === 'get_session' ? one(e.args.session_id) : e.tool === 'list_triggers' ? triggers : 'ok'
    return { value: { content: [{ type: 'text', text }], isError: false } }
  })
  on('tool.call', (_, e: any) =>
    e.tool === 'Artifact' ? { result: artifacts, text: artifacts } : { result: { results: [] }, text: '{"results":[]}' },
  )

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  for (const surface of ['terminal', 'desktop', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'refresh' })

    // Recent: everything, the working one under "Right now".
    expect((await ui.find({ type: 'Text', text: /RIGHT NOW/ }))?.text).toBe('RIGHT NOW')
    expect(await ui.find({ type: 'Button', key: 'row:session_A' })).toBeTruthy()
    expect(await ui.find({ type: 'Button', key: 'row:trig_1' })).toBeTruthy()
    expect(await ui.find({ type: 'Button', key: 'row:https://claude.ai/artifact/AAA' })).toBeTruthy()
    // Closed by default: no peek until a row is pressed.
    expect(await ui.find({ type: 'Button', key: 'pin:session_B' })).toBeFalsy()
    await ui.press({ key: 'row:session_B' })
    expect(await ui.find({ type: 'Button', key: 'pin:session_B' })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /OK to turn on test payments/ })).toBeTruthy()

    // Projects: folders closed, then opened.
    await ui.press({ key: 'tile:projects' })
    expect(await ui.find({ type: 'Button', key: 'folder:repair-app' })).toBeTruthy()
    expect(await ui.find({ type: 'Button', key: 'row:session_A' })).toBeFalsy()
    await ui.press({ key: 'folder:repair-app' })
    expect(await ui.find({ type: 'Button', key: 'row:session_A' })).toBeTruthy()
    expect(await ui.find({ type: 'Button', key: 'row:session_C' })).toBeFalsy()
    await ui.press({ key: 'folder:repair-app' })

    // Filters.
    await ui.press({ key: 'tile:schedule' })
    expect(await ui.find({ type: 'Button', key: 'row:trig_1' })).toBeTruthy()
    expect(await ui.find({ type: 'Button', key: 'row:session_A' })).toBeFalsy()
    await ui.press({ key: 'tile:artifacts' })
    expect(await ui.find({ type: 'Button', key: 'row:https://claude.ai/artifact/BBB' })).toBeTruthy()
    await ui.press({ key: 'tile:plugins' })
    expect(await ui.find({ type: 'Text', text: /No plugins/ })).toBeTruthy()

    // Pin, then the Pinned tile shows only that.
    await ui.press({ key: 'tile:recent' })
    await ui.press({ key: 'row:session_A' })
    await ui.press({ key: 'pin:session_A' })
    await ui.press({ key: 'tile:pinned' })
    expect(await ui.find({ type: 'Button', key: 'row:session_A' })).toBeTruthy()
    expect(await ui.find({ type: 'Button', key: 'row:session_B' })).toBeFalsy()
    await ui.press({ key: 'row:session_A' })
    await ui.press({ key: 'pin:session_A' })
    await ui.press({ key: 'tile:recent' })
    await ui.unmount()
  }
})
