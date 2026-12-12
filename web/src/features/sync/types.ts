// Shared pure types for Phase 8 cross-device My List sync (no DOM or Vite imports).
export type SyncStatus = 'local' | 'syncing' | 'synced' | 'offline' | 'error'

export type SyncSnapshot = {
  readonly status: SyncStatus
  readonly signedIn: boolean
  readonly waking: boolean
  readonly error: string | null
}

export const LOCAL_SYNC: SyncSnapshot = {
  status: 'local',
  signedIn: false,
  waking: false,
  error: null,
}
