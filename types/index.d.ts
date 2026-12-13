export type Limit = { kind: string; percentUsed: number; resetsAt?: string }

export type Reading = {
  context: { percent?: number; tokens?: number; window: number }
  limits: Limit[]
}

declare module 'claude-code' {
  interface PluginState {
    'usage-band': { reading: Reading | null }
  }
}
