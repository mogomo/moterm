import { useMemo } from 'react'
import { useProfiles } from '../state/profiles.js'
import { useSessions } from '../state/sessions.js'
import { useShellState } from '../state/shell-state.js'
import { targetFor, type SendTarget, type TargetSnapshot } from './send-targets.js'

/**
 * The live answer to "where would a file sent here land", for a component.
 *
 * The same `targetFor` the menu and the confirmation panel use, wired to the
 * stores so a pane's overlay follows a connection dropping or a shell moving to
 * another folder without anything having to re-open.
 */
export function useTargetSnapshot(): TargetSnapshot {
  const sessions = useSessions((state) => state.sessions)
  const connections = useSessions((state) => state.connections)
  const profiles = useProfiles((state) => state.profiles)
  const shells = useShellState((state) => state.shells)

  return useMemo(
    () => ({ sessions, connections, profiles, shells }),
    [sessions, connections, profiles, shells]
  )
}

export function useSendTarget(sessionId: string): SendTarget | null {
  const snapshot = useTargetSnapshot()
  return useMemo(() => targetFor(snapshot, sessionId), [snapshot, sessionId])
}
