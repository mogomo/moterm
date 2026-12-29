/**
 * What went wrong, in the words it was first said in.
 *
 * Electron puts the name of the internal channel in front of an error from the
 * main process, which means nothing to anyone reading it on screen.
 */
export function errorText(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err)
  return message.replace(/^Error invoking remote method '[^']*': (Error: )?/, '')
}
