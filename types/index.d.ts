export type Kind = 'CODE' | 'HELPER' | 'TIMER' | 'ARTIFACT' | 'PLUGIN'
export type Status = 'needs' | 'working' | 'done' | 'scheduled' | 'idle' | 'off' | 'failed'
export type View = 'recent' | 'pinned' | 'needs' | 'projects' | 'schedule' | 'artifacts' | 'plugins'

export type Item = {
  id: string
  kind: Kind
  title: string
  status: Status
  detail: string
  /** When it was last touched, ms since the epoch; 0 when unknown. */
  at: number
  /** A timer's next run, ms since the epoch. */
  next?: number
  url?: string
  project?: string
  isMe?: boolean
}

export type UiState = { view: View; open: string | null; folders: string[]; query: string }
export type Data = { items: Item[]; at: number; notes: string[]; isLoading: boolean }

declare module 'claude-code' {
  interface PluginState {
    'nav-tree': {
      ui: Shaped<UiState>
      data: Shaped<Data>
      pins: Shaped<string[]>
    }
  }
}
