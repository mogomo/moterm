/// <reference types="vite/client" />

import type { MotermApi, Unsubscribe } from '../../shared/ipc.js'

declare global {
  interface Window {
    moterm: MotermApi
    motermMenu: {
      onCommand(cb: (command: string) => void): Unsubscribe
    }
    motermFiles: {
      pathFor(file: File): string
    }
  }
}

export {}
