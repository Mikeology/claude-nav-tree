import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { Data, Item, Kind, Status, UiState, View } from '../types'

const PANE = 'nav-tree'
const SERVER = 'claude-code-remote'
const REFRESH_MS = 120_000

const ui = atom(
  { plugin: 'nav-tree', key: 'ui' } as const,
  { view: 'recent', open: null, folders: [], query: '' } as UiState,
  { shape: 'ui-1' },
)
const data = atom(
  { plugin: 'nav-tree', key: 'data' } as const,
  { items: [], at: 0, notes: [], isLoading: false } as Data,
  { shape: 'data-1' },
)
const pins = atom({ plugin: 'nav-tree', key: 'pins' } as const, [] as string[], {
  shape: 'pins-1',
})

const TILES: readonly [View, string][] = [
  ['recent', 'Recent'],
  ['pinned', 'Pinned'],
  ['needs', 'Needs you'],
  ['projects', 'Projects'],
  ['schedule', 'Schedule'],
  ['artifacts', 'Artifacts'],
  ['plugins', 'Plugins'],
]
const KIND_COLOR: Record<Kind, string> = {
  CODE: '#0E7490',
  HELPER: '#475569',
  TIMER: '#B45309',
  ARTIFACT: '#7C3AED',
  PLUGIN: '#BE185D',
}
const KIND_TAG: Record<Kind, string> = {
  CODE: ' CODE ',
  HELPER: ' HELP ',
  TIMER: ' SCHEDULED ',
  ARTIFACT: ' PAGE ',
  PLUGIN: ' PLUG ',
}
const KIND_NAME: Record<Kind, string> = {
  CODE: 'Claude Code session',
  HELPER: 'Helper in this session',
  TIMER: 'Scheduled task',
  ARTIFACT: 'Artifact',
  PLUGIN: 'Plugin',
}
const STATUS_COLOR: Record<Status, string> = {
  needs: '#F97316',
  working: '#3B82F6',
  done: '#22C55E',
  scheduled: '#A78BFA',
  idle: '#6B7280',
  off: '#6B7280',
  failed: '#DC2626',
}
const STATUS_NAME: Record<Status, string> = {
  needs: 'needs you',
  working: 'working',
  done: 'done',
  scheduled: 'scheduled',
  idle: 'idle',
  off: 'turned off',
  failed: 'failed',
}
const STATUS_PILL: Record<Status, string> = {
  needs: ' NEEDS YOU ',
  working: ' WORKING ',
  done: ' DONE ',
  scheduled: '',
  idle: '',
  off: ' OFF ',
  failed: ' FAILED ',
}
const HEADING_COLOR: Record<string, string> = {
  'Right now': '#3B82F6',
  'Last 24 hours': '#F97316',
  'This week': '#22C55E',
  Older: '#9AA1AA',
}
/** Each tile's color: picked, then resting. */
const TILE_COLOR: Record<View, readonly [string, string]> = {
  recent: ['#2563EB', '#16306B'],
  pinned: ['#CA8A04', '#4D3606'],
  needs: ['#F97316', '#5C2E0E'],
  projects: ['#0E7490', '#0A3540'],
  schedule: ['#B45309', '#46240A'],
  artifacts: ['#7C3AED', '#33196B'],
  plugins: ['#BE185D', '#4A0C32'],
}
const CARD = '#26282C'
const CARD_OPEN = '#16325C'
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

type Json = Record<string, unknown>

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const obj = (v: unknown): Json => (v !== null && typeof v === 'object' ? (v as Json) : {})
const list = (v: unknown): Json[] => (Array.isArray(v) ? v.map(obj) : [])
const time = (v: unknown): number => {
  const ms = Date.parse(str(v))

  return Number.isFinite(ms) ? ms : 0
}
const cut = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, Math.max(1, max - 1))}…` : text

/** The JSON inside a tool's text answer, whatever words stand around it. */
function parse(text: string): Json {
  const from = text.indexOf('{')
  const to = text.lastIndexOf('}')
  if (from < 0 || to <= from) {
    return {}
  }
  try {
    return obj(JSON.parse(text.slice(from, to + 1)))
  } catch {
    return {}
  }
}

function when(now: number, at: number): string {
  if (!at) {
    return ''
  }
  const minutes = Math.round(Math.abs(now - at) / 60_000)
  const lead = at > now ? 'in ' : ''
  if (minutes < 1) {
    return 'now'
  }
  if (minutes < 60) {
    return `${lead}${minutes}m`
  }
  if (minutes < 60 * 24) {
    return `${lead}${Math.round(minutes / 60)}h`
  }
  if (minutes < 60 * 24 * 7) {
    return `${lead}${Math.round(minutes / 1440)}d`
  }
  const day = new Date(at)

  return `${MONTHS[day.getUTCMonth()]} ${day.getUTCDate()}`
}

function sessionStatus(bucket: string): Status {
  if (bucket.endsWith('WORKING')) return 'working'
  if (bucket.endsWith('BLOCKED') || bucket.endsWith('REVIEW_READY')) return 'needs'
  if (bucket.endsWith('COMPLETED')) return 'done'
  if (bucket.endsWith('FAILED')) return 'failed'

  return 'idle'
}


async function mcpText($: any, tool: string, args: Json): Promise<string> {
  const answer = await $.mcp.call(SERVER, tool, args)
  const text = list(answer.content)
    .map(block => str(block.text))
    .join('\n')
  if (answer.isError) {
    throw new Error(cut(text || 'the service answered with an error', 120))
  }

  return text
}

async function toolText($: any, input: Json): Promise<string> {
  const answer = await $.tool.call(input)
  if (typeof answer.deny === 'string') {
    throw new Error(cut(answer.deny, 120))
  }
  if (typeof answer.text === 'string' && answer.text) {
    return answer.text
  }

  return typeof answer.result === 'string' ? answer.result : JSON.stringify(answer.result ?? '')
}

async function loadSessions($: any, me: string, notes: string[]): Promise<Item[]> {
  const items: Item[] = []
  try {
    const top = parse(await mcpText($, 'list_sessions', { limit: 50 }))
    const rows = list(obj(top.ccr).data ?? top.data)
    const repos = obj(await $.store.get('repos')) as Record<string, string>
    let looked = 0
    for (const row of rows) {
      const id = str(row.id)
      if (!id) continue
      if (repos[id] === undefined && looked < 12) {
        looked += 1
        try {
          const one = parse(await mcpText($, 'get_session', { session_id: id }))
          const session = obj(one.ccr ?? one)
          const source = list(obj(session.session_context).sources)[0]
          const url = str(obj(obj(source).git_repository).url)
          repos[id] = url.split('/').filter(Boolean).pop() ?? ''
        } catch {
          repos[id] = ''
        }
      }
      const summary = obj(row.post_turn_summary)
      const status = sessionStatus(str(row.status_bucket))
      items.push({
        id,
        kind: 'CODE',
        title: str(row.title) || 'Untitled session',
        status,
        detail:
          str(summary.needs_action) ||
          str(summary.status_detail) ||
          str(summary.recent_action) ||
          str(row.task_summary),
        at: time(row.updated_at) || time(row.created_at),
        url: `https://claude.ai/code/${id}`,
        project: repos[id] || undefined,
        isMe: id === me || undefined,
      })
    }
    await $.store.set('repos', repos)
  } catch (error) {
    notes.push(`Sessions did not load: ${error instanceof Error ? error.message : 'unknown reason'}`)
  }

  return items
}

async function loadTimers($: any, notes: string[]): Promise<Item[]> {
  try {
    const rows = list(parse(await mcpText($, 'list_triggers', { limit: 50 })).data)

    return rows.map(row => {
      const isOn = row.enabled === true
      const ran = str(obj(row.last_run).status)
      const last = ran.endsWith('SUCCEEDED') ? 'last run OK' : ran.endsWith('FAILED') ? 'last run FAILED' : ''

      return {
        id: str(row.id),
        kind: 'TIMER',
        title: str(row.name) || 'Unnamed task',
        status: !isOn ? 'off' : last.endsWith('FAILED') ? 'failed' : 'scheduled',
        detail: last,
        at: time(row.last_fired_at) || time(row.created_at),
        next: isOn ? time(row.next_run_at) : 0,
      } satisfies Item
    })
  } catch (error) {
    notes.push(`Schedule did not load: ${error instanceof Error ? error.message : 'unknown reason'}`)

    return []
  }
}

async function loadArtifacts($: any, notes: string[]): Promise<Item[]> {
  try {
    const text = (await toolText($, { tool: 'Artifact', action: 'list', limit: 50 })).replace(/\\n/g, '\n')
    const items: Item[] = []
    for (const line of text.split('\n')) {
      const found = /-\s*\(([^)]*)\)\s*(.+?)\s+—\s+(https:\/\/\S+)\s+—\s+updated\s+(\d{4}-\d{2}-\d{2})/.exec(line)
      if (!found) continue
      const [, flags = '', title = '', url = '', date = ''] = found
      items.push({
        id: url,
        kind: 'ARTIFACT',
        title,
        status: 'idle',
        detail: flags.includes('Docs') && !flags.includes('not a Doc') ? 'document' : 'web page',
        at: time(`${date}T00:00:00Z`),
        url,
      })
    }

    return items
  } catch (error) {
    notes.push(`Artifacts did not load: ${error instanceof Error ? error.message : 'unknown reason'}`)

    return []
  }
}

async function loadPlugins($: any, notes: string[]): Promise<Item[]> {
  try {
    const rows = list(parse(await toolText($, { tool: 'ListPlugins' })).results)

    return rows.map((row, index) => ({
      id: `plugin:${str(row.id) || str(row.name) || index}`,
      kind: 'PLUGIN',
      title: str(row.name) || str(row.id) || 'Plugin',
      status: row.enabled === false ? 'off' : 'idle',
      detail: str(row.description),
      at: 0,
    }))
  } catch (error) {
    notes.push(`Plugins did not load: ${error instanceof Error ? error.message : 'unknown reason'}`)

    return []
  }
}

async function loadHelpers($: any): Promise<Item[]> {
  try {
    const agents = (await $.agent.list()) as { id: string; name?: string; description: string; status: string }[]
    const now = await $.clock.now()

    return agents.map(agent => ({
      id: `agent:${agent.id}`,
      kind: 'HELPER',
      title: agent.name || agent.description || 'Helper',
      status:
        agent.status === 'running' || agent.status === 'pending'
          ? 'working'
          : agent.status === 'waiting'
            ? 'needs'
            : agent.status === 'completed'
              ? 'done'
              : agent.status === 'idle'
                ? 'idle'
                : 'failed',
      detail: agent.name ? agent.description : '',
      at: now,
    }))
  } catch {
    return []
  }
}

async function load($: any): Promise<void> {
  if ((await read($, data)).isLoading) {
    return
  }
  await update($, data, old => ({ ...old, isLoading: true }))
  const notes: string[] = []
  let items: Item[] = []
  try {
    const remote = str(await $.env.get('CLAUDE_CODE_REMOTE_SESSION_ID').catch(() => ''))
    const me = remote ? remote.replace(/^cse_/, 'session_') : str(await $.session.id().catch(() => ''))
    const groups = await Promise.all([
      loadSessions($, me, notes),
      loadHelpers($),
      loadTimers($, notes),
      loadArtifacts($, notes),
      loadPlugins($, notes),
    ])
    items = groups.flat().filter(item => item.id)
  } finally {
    const at = await $.clock.now()
    await update($, data, () => ({ items, at, notes, isLoading: false }))
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'nav-tree',
      description: 'Open the side panel that lists your sessions, timers, artifacts and plugins',
    })
    const saved = await $.store.get('pins')
    if (Array.isArray(saved)) {
      await update($, pins, () => saved.filter(one => typeof one === 'string'))
    }
    // A reload can leave the flag set by a load that never finished.
    await update($, data, old => ({ ...old, isLoading: false }))
    void $.ui.open({ id: PANE, title: 'What’s going on' })
    void load($).catch(() => undefined)
    $.clock.every(REFRESH_MS, () => void load($).catch(() => undefined))

    return next(e)
  })

  on('command.run', { command: 'nav-tree' }, async $ => {
    await $.ui.open({ id: PANE, title: 'What’s going on' })
    void load($).catch(() => undefined)

    return { text: 'Side panel opened.' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Input, Link } = $.ui.resolve(e)
    const state = await read($, ui)
    const loaded = await read($, data)
    const pinned = await read($, pins)
    const now = await $.clock.now()
    const columns = Math.max(36, Math.min(120, Number((e.props as { bodyColumns?: number }).bodyColumns) || 60))
    const titleMax = Math.max(16, columns - 22)
    const subMax = Math.max(16, columns - 20)

    const query = state.query.trim().toLowerCase()
    const matches = (item: Item): boolean =>
      !query || `${item.title} ${item.detail} ${item.project ?? ''} ${item.kind}`.toLowerCase().includes(query)
    const byNewest = (a: Item, b: Item): number => b.at - a.at
    const all = loaded.items.filter(matches)

    const setView = (view: View) => update($, ui, old => ({ ...old, view, open: null }))
    const toggle = (id: string) => update($, ui, old => ({ ...old, open: old.open === id ? null : id }))
    const toggleFolder = (name: string) =>
      update($, ui, old => ({
        ...old,
        folders: old.folders.includes(name) ? old.folders.filter(one => one !== name) : [...old.folders, name],
      }))
    const togglePin = async (id: string) => {
      const after = await update($, pins, old => (old.includes(id) ? old.filter(one => one !== id) : [...old, id]))
      await $.store.set('pins', Array.isArray(after) ? after : await read($, pins))
    }

    const peek = (item: Item) => (
      <Box
        key={`peek:${item.id}`}
        flexDirection="column"
        borderStyle="round"
        borderColor={STATUS_COLOR[item.status]}
        paddingX={1}
        backgroundColor={CARD_OPEN}
      >
        <Text bold>{item.title}</Text>
        <Text dimColor>
          {KIND_NAME[item.kind]} · {STATUS_NAME[item.status]}
          {item.at ? ` · ${when(now, item.at)}` : ''}
          {item.isMe ? ' · this one' : ''}
        </Text>
        {item.project ? <Text dimColor>Project: {item.project}</Text> : null}
        {item.next ? <Text>Next run: {when(now, item.next)}</Text> : null}
        {item.detail ? <Text>{cut(item.detail, 400)}</Text> : null}
        <Box flexDirection="row" columnGap={2}>
          {item.url ? <Link href={item.url} label="Open it" /> : null}
          <Button
            key={`pin:${item.id}`}
            label={pinned.includes(item.id) ? 'Unpin' : 'Pin'}
            onPress={() => togglePin(item.id)}
          />
        </Box>
        {item.kind === 'CODE' && !item.isMe ? (
          <Input
            key={`note:${item.id}`}
            placeholder="Send a note to this session…"
            submitLabel="Send"
            onSubmit={async text => {
              const note = text.trim()
              if (!note) return
              try {
                await mcpText($, 'send_message', { session_id: item.id, message: note })
                $.ui.toast(`Note sent to “${cut(item.title, 30)}”`)
              } catch (error) {
                $.ui.toast(`Note not sent: ${error instanceof Error ? error.message : 'unknown reason'}`)
              }
            }}
          />
        ) : null}
      </Box>
    )

    const stamp = (item: Item): string => {
      if (state.view === 'schedule' && item.next) return `next ${when(now, item.next)}`
      if (item.kind !== 'ARTIFACT') return when(now, item.at)
      const days = Math.floor((now - item.at) / 86_400_000)

      return days <= 0 ? 'today' : days < 7 ? `${days}d` : when(now, item.at)
    }
    const row = (item: Item, indent = 0) => {
      const isOpen = state.open === item.id
      const isPinned = pinned.includes(item.id)
      const sub = [item.isMe ? 'this session' : '', item.project ?? '', item.detail.replace(/\s+/g, ' ')]
        .filter(Boolean)
        .join(' · ')
      const pill = STATUS_PILL[item.status]

      return (
        <Box flexDirection="column" marginLeft={indent}>
          <Box
            flexDirection="row"
            alignItems="center"
            columnGap={1}
            paddingX={1}
            backgroundColor={isOpen ? CARD_OPEN : CARD}
          >
            <Text backgroundColor={KIND_COLOR[item.kind]} color="#FFFFFF" bold size="caption">
              {KIND_TAG[item.kind]}
            </Text>
            <Box flexDirection="column" flexGrow={1} flexShrink={1}>
              <Button
                key={`row:${item.id}`}
                plain
                label={`${isPinned ? '★ ' : ''}${cut(item.title, titleMax)}`}
                onPress={() => toggle(item.id)}
              />
              {sub ? (
                <Text dimColor size="caption" wrap="truncate-end" maxLines={1}>
                  {cut(sub, subMax)}
                </Text>
              ) : null}
            </Box>
            <Box flexDirection="column" alignItems="flex-end" flexShrink={0}>
              {pill ? (
                <Text backgroundColor={STATUS_COLOR[item.status]} color="#FFFFFF" bold size="caption">
                  {pill}
                </Text>
              ) : null}
              <Text dimColor size="caption">
                {stamp(item)}
              </Text>
            </Box>
          </Box>
          {isOpen ? peek(item) : null}
        </Box>
      )
    }

    const heading = (text: string) => (
      <Box marginTop={1}>
        <Text color={HEADING_COLOR[text] ?? '#9AA1AA'} bold size="caption">
          {text.toUpperCase()}
        </Text>
      </Box>
    )
    const MAX = 80
    const rows = (items: Item[], indent = 0) => [
      ...items.slice(0, MAX).map(item => row(item, indent)),
      items.length > MAX ? <Text dimColor>+{items.length - MAX} more. Type in the box to narrow it down.</Text> : null,
    ]
    const empty = (text: string) => <Text dimColor>{loaded.isLoading && !loaded.at ? 'Loading…' : text}</Text>

    let body: unknown[]
    if (state.view === 'recent') {
      const dated = all.filter(item => item.kind !== 'PLUGIN').sort(byNewest)
      const live = dated.filter(item => item.status === 'working')
      const rest = dated.filter(item => item.status !== 'working')
      const day = 86_400_000
      const groups: [string, Item[]][] = [
        ['Right now', live],
        ['Last 24 hours', rest.filter(item => now - item.at < day)],
        ['This week', rest.filter(item => now - item.at >= day && now - item.at < 7 * day)],
        ['Older', rest.filter(item => now - item.at >= 7 * day)],
      ]
      body = dated.length
        ? groups.filter(([, items]) => items.length).flatMap(([name, items]) => [heading(name), ...rows(items)])
        : [empty('Nothing here yet.')]
    } else if (state.view === 'pinned') {
      const items = all.filter(item => pinned.includes(item.id)).sort(byNewest)
      body = items.length ? rows(items) : [empty('Nothing pinned yet. Tap a line, then tap Pin.')]
    } else if (state.view === 'needs') {
      const order: Status[] = ['needs', 'failed', 'working', 'scheduled', 'done', 'idle', 'off']
      const items = all
        .filter(item => item.kind !== 'PLUGIN' && item.kind !== 'ARTIFACT')
        .sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || byNewest(a, b))
      body = items.length ? rows(items) : [empty('Nothing here yet.')]
    } else if (state.view === 'projects') {
      const sessions = all.filter(item => item.kind === 'CODE').sort(byNewest)
      const names = [...new Set(sessions.map(item => item.project ?? 'No project'))].sort((a, b) =>
        a === 'No project' ? 1 : b === 'No project' ? -1 : a.localeCompare(b),
      )
      body = names.length
        ? names.flatMap(name => {
            const inside = sessions.filter(item => (item.project ?? 'No project') === name)
            const isOpen = Boolean(query) || state.folders.includes(name)
            const hot = inside.some(item => item.status === 'needs')
              ? STATUS_COLOR.needs
              : inside.some(item => item.status === 'working')
                ? STATUS_COLOR.working
                : STATUS_COLOR.idle

            return [
              <Box flexDirection="row" alignItems="center" columnGap={1} paddingX={1} backgroundColor={CARD}>
                <Text backgroundColor={hot} color="#FFFFFF" bold size="caption">
                  {isOpen ? ' ▾ ' : ' ▸ '}
                </Text>
                <Button key={`folder:${name}`} plain label={name} onPress={() => toggleFolder(name)} />
                <Text dimColor size="caption">
                  {inside.length === 1 ? '1 session' : `${inside.length} sessions`}
                </Text>
              </Box>,
              ...(isOpen ? rows(inside, 2) : []),
            ]
          })
        : [empty('No sessions found.')]
    } else if (state.view === 'schedule') {
      const items = all
        .filter(item => item.kind === 'TIMER')
        .sort((a, b) => (a.next || Number.MAX_SAFE_INTEGER) - (b.next || Number.MAX_SAFE_INTEGER))
      body = items.length ? rows(items) : [empty('No scheduled tasks found.')]
    } else if (state.view === 'artifacts') {
      const items = all.filter(item => item.kind === 'ARTIFACT').sort(byNewest)
      body = items.length ? rows(items) : [empty('No artifacts found.')]
    } else {
      const items = all.filter(item => item.kind === 'PLUGIN')
      body = items.length ? rows(items) : [empty('No plugins are turned on for your account.')]
    }

    return (
      <Box flexDirection="column" paddingX={1} rowGap={0}>
        <Input
          key="search"
          placeholder="Jump to… (type a few letters)"
          value={state.query}
          onInput={text => void update($, ui, old => ({ ...old, query: text }))}
          onSubmit={text => void update($, ui, old => ({ ...old, query: text }))}
        />
        <Box flexDirection="row" flexWrap="wrap" columnGap={1} rowGap={1} marginBottom={1}>
          {TILES.map(([view, label]) => (
            <Box
              width="23%"
              flexDirection="row"
              justifyContent="center"
              backgroundColor={state.view === view ? TILE_COLOR[view][0] : TILE_COLOR[view][1]}
            >
              <Button key={`tile:${view}`} plain label={label} onPress={() => setView(view)} />
            </Box>
          ))}
        </Box>
        <Box flexDirection="column" rowGap={1}>
          {body as never}
        </Box>
        <Box flexDirection="row" columnGap={2} marginTop={1}>
          <Text dimColor>
            {loaded.isLoading ? 'Updating…' : loaded.at ? `Updated ${when(now, loaded.at)} ago`.replace('now ago', 'just now') : ''}
          </Text>
          <Button key="refresh" label="Refresh" onPress={() => load($)} />
        </Box>
        {loaded.notes.map(note => (
          <Text color="#F97316">{note}</Text>
        ))}
      </Box>
    )
  })
}
