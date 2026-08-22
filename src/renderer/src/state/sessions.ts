import { create } from 'zustand'
import type {
  AuthPrompt,
  ConnectionState,
  HostKeyPrompt,
  ServerProfile,
  SessionState
} from '../../../shared/types.js'
import type { Notice } from '../../../shared/ipc.js'
import { forgetSession, pushSessionData } from '../lib/terminal-bus.js'
import { forgetSftpCache } from './sftp.js'

interface SessionsState {
  sessions: SessionState[]
  connections: Record<string, ConnectionState>
  activeId: string | null
  /** Profile ids with a connection attempt in flight, for sidebar feedback. */
  connecting: string[]
  hostKeyPrompt: HostKeyPrompt | null
  authPrompt: AuthPrompt | null
  notice: Notice | null

  init: () => void
  open: (profile: ServerProfile) => Promise<void>
  /** A shell on this Mac, in the user's home folder. */
  openLocal: () => Promise<void>
  /**
   * Another shell on the same server, reusing its authenticated connection.
   * Returns the new session id, which a split needs in order to place it.
   */
  duplicate: (sessionId: string) => Promise<string | null>
  activate: (sessionId: string) => void
  close: (sessionId: string) => Promise<void>
  answerHostKey: (accept: boolean) => Promise<void>
  answerAuth: (answers: string[], save: boolean) => Promise<void>
  dismissNotice: () => void
}

export const useSessions = create<SessionsState>((set, get) => ({
  sessions: [],
  connections: {},
  activeId: null,
  connecting: [],
  hostKeyPrompt: null,
  authPrompt: null,
  notice: null,

  init: () => {
    window.moterm.on.sessionData((evt) => pushSessionData(evt.sessionId, evt.data))

    window.moterm.on.session((state) => {
      set((prev) => {
        const known = prev.sessions.some((s) => s.id === state.id)
        if (state.status === 'closed') {
          forgetSession(state.id)
          const remaining = prev.sessions.filter((s) => s.id !== state.id)
          return {
            sessions: remaining,
            activeId:
              prev.activeId === state.id ? (remaining[remaining.length - 1]?.id ?? null) : prev.activeId
          }
        }
        return {
          sessions: known
            ? prev.sessions.map((s) => (s.id === state.id ? state : s))
            : [...prev.sessions, state],
          activeId: prev.activeId ?? state.id
        }
      })
    })

    window.moterm.on.connection((state) => {
      // Folder listings are only worth keeping while the server they came from
      // is still on the other end of a live connection.
      if (state.status === 'closed' || state.status === 'error') forgetSftpCache(state.id)

      set((prev) => ({
        connections: { ...prev.connections, [state.id]: state },
        connecting: prev.connecting.filter((id) =>
          state.status === 'connecting' || state.status === 'authenticating'
            ? true
            : id !== state.profileId
        )
      }))
    })

    window.moterm.on.hostKeyPrompt((prompt) => set({ hostKeyPrompt: prompt }))
    window.moterm.on.authPrompt((prompt) => set({ authPrompt: prompt }))
    window.moterm.on.notice((notice) => set({ notice }))
  },

  open: async (profile) => {
    set((prev) => ({ connecting: [...new Set([...prev.connecting, profile.id])] }))
    try {
      const { sessionId } = await window.moterm.ssh.connect(profile.id)
      set({ activeId: sessionId })
    } catch (err) {
      set({
        notice: {
          level: 'error',
          message: `Could not connect to ${profile.name}`,
          detail: err instanceof Error ? err.message : String(err)
        }
      })
    } finally {
      set((prev) => ({ connecting: prev.connecting.filter((id) => id !== profile.id) }))
    }
  },

  openLocal: async () => {
    try {
      const sessionId = await window.moterm.ssh.openLocal()
      set({ activeId: sessionId })
    } catch (err) {
      set({
        notice: {
          level: 'error',
          message: 'Could not open a terminal on this Mac',
          detail: err instanceof Error ? err.message : String(err)
        }
      })
    }
  },

  duplicate: async (sessionId) => {
    const session = get().sessions.find((s) => s.id === sessionId)
    if (!session) return null
    try {
      const newId = await window.moterm.ssh.openSession(session.connectionId)
      set({ activeId: newId })
      return newId
    } catch (err) {
      set({
        notice: {
          level: 'error',
          message: 'Could not open another shell on this connection',
          detail: err instanceof Error ? err.message : String(err)
        }
      })
      return null
    }
  },

  activate: (sessionId) => set({ activeId: sessionId }),

  close: async (sessionId) => {
    await window.moterm.ssh.closeSession(sessionId)
    forgetSession(sessionId)
    set((prev) => {
      const remaining = prev.sessions.filter((s) => s.id !== sessionId)
      return {
        sessions: remaining,
        activeId:
          prev.activeId === sessionId ? (remaining[remaining.length - 1]?.id ?? null) : prev.activeId
      }
    })
  },

  answerHostKey: async (accept) => {
    const prompt = get().hostKeyPrompt
    if (!prompt) return
    set({ hostKeyPrompt: null })
    await window.moterm.ssh.answerHostKey(prompt.requestId, accept)
  },

  answerAuth: async (answers, save) => {
    const prompt = get().authPrompt
    if (!prompt) return
    set({ authPrompt: null })
    await window.moterm.ssh.answerAuth({ requestId: prompt.requestId, answers, save })
  },

  dismissNotice: () => set({ notice: null })
}))
