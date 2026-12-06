import { create } from 'zustand'
import { uid } from './lib/util'

export interface Toast {
  id: string
  tone: 'success' | 'error' | 'info'
  message: string
}

/** Pure UI state. Server data lives in TanStack Query (src/features), canvas drafts in features/canvas. */
interface UiState {
  toasts: Toast[]
  /** `${pid}:${provider}` while a pull is running */
  syncing: Record<string, boolean>
  /** what a running pull is doing right now, e.g. "Syncing #backend (1/3)…" */
  syncStatus: Record<string, string>
  /** why the last pull failed; needsReauth means the user must connect again */
  syncError: Record<string, { message: string; needsReauth: boolean }>
  /** the Core backend could not be reached on the last request */
  offline: boolean
  setOffline: (v: boolean) => void
  toast: (message: string, tone?: Toast['tone']) => void
  dismissToast: (id: string) => void
  setSyncing: (key: string, on: boolean) => void
  setSyncStatus: (key: string, text: string | null) => void
  setSyncError: (key: string, error: { message: string; needsReauth: boolean } | null) => void
}

export const useUi = create<UiState>()((set, get) => ({
  toasts: [],
  syncing: {},
  syncStatus: {},
  syncError: {},
  offline: false,
  setOffline: (offline) => set((s) => (s.offline === offline ? s : { offline })),
  toast: (message, tone = 'success') => {
    const id = uid('t')
    set((s) => ({ toasts: [...s.toasts, { id, tone, message }] }))
    setTimeout(() => get().dismissToast(id), 4200)
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  setSyncing: (key, on) => set((s) => ({ syncing: { ...s.syncing, [key]: on } })),
  setSyncStatus: (key, text) =>
    set((s) => {
      const { [key]: _old, ...rest } = s.syncStatus
      return { syncStatus: text ? { ...rest, [key]: text } : rest }
    }),
  setSyncError: (key, error) =>
    set((s) => {
      const { [key]: _old, ...rest } = s.syncError
      return { syncError: error ? { ...rest, [key]: error } : rest }
    }),
}))

export const toast = (message: string, tone?: Toast['tone']) => useUi.getState().toast(message, tone)
