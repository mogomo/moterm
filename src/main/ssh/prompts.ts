import { randomUUID } from 'node:crypto'
import { IpcChannel } from '../../shared/ipc.js'
import type { AuthAnswer } from '../../shared/ipc.js'
import type { AuthPrompt, AuthPromptField, HostKeyPrompt } from '../../shared/types.js'

type Resolver<T> = (value: T) => void

export interface AuthResponse {
  answers: string[]
  save: boolean
}

/**
 * Bridges the SSH layer's blocking questions (accept this host key? what is the
 * password?) to the renderer's dialogs. Each question gets an id; the renderer
 * answers on that id and the awaiting promise resolves.
 */
export class PromptBroker {
  private readonly hostKey = new Map<string, Resolver<boolean>>()
  private readonly auth = new Map<string, Resolver<AuthResponse>>()

  constructor(private readonly send: (channel: string, payload: unknown) => void) {}

  askHostKey(prompt: Omit<HostKeyPrompt, 'requestId'>): Promise<boolean> {
    const requestId = randomUUID()
    return new Promise<boolean>((resolve) => {
      this.hostKey.set(requestId, resolve)
      this.send(IpcChannel.EvtHostKeyPrompt, { ...prompt, requestId } satisfies HostKeyPrompt)
    })
  }

  resolveHostKey(requestId: string, accept: boolean): void {
    const resolve = this.hostKey.get(requestId)
    if (!resolve) return
    this.hostKey.delete(requestId)
    resolve(accept)
  }

  askAuth(options: {
    profileId: string
    title: string
    instructions?: string
    fields: AuthPromptField[]
    offerToSave: boolean
  }): Promise<AuthResponse> {
    const requestId = randomUUID()
    return new Promise<AuthResponse>((resolve) => {
      this.auth.set(requestId, resolve)
      this.send(IpcChannel.EvtAuthPrompt, { ...options, requestId } satisfies AuthPrompt)
    })
  }

  resolveAuth(answer: AuthAnswer): void {
    const resolve = this.auth.get(answer.requestId)
    if (!resolve) return
    this.auth.delete(answer.requestId)
    resolve({ answers: answer.answers, save: answer.save })
  }

  /** Cancel everything outstanding — used when a connection is torn down. */
  cancelAll(): void {
    for (const resolve of this.hostKey.values()) resolve(false)
    for (const resolve of this.auth.values()) resolve({ answers: [], save: false })
    this.hostKey.clear()
    this.auth.clear()
  }
}
