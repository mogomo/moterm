import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { homedir, userInfo } from 'node:os'
import { basename } from 'node:path'
import { promisify } from 'node:util'
import {
  BaseAgent,
  createAgent,
  utils as sshUtils,
  type IdentityCallback,
  type ParsedKey,
  type SignCallback,
  type SigningRequestOptions
} from 'ssh2'
import type { ServerProfile } from '../../shared/types.js'
import { expandHome } from './auth.js'

/** One SSH key to offer a server, held in a file or by the SSH agent. */
export interface Identity {
  /** What to call it when telling the user which key opened the door. */
  label: string
  method: { type: 'publickey'; key: ParsedKey } | { type: 'agent'; agent: BaseAgent }
}

/**
 * How many keys to offer. Servers hang up after six refusals unless told
 * otherwise, and a password still has to fit in after the keys.
 */
const MAX_IDENTITIES = 5
const PATIENCE = 3000

/** What `ssh` uses when nobody has configured anything. */
const USUAL_FILES = ['~/.ssh/id_rsa', '~/.ssh/id_ecdsa', '~/.ssh/id_ed25519']

export interface IdentitySettings {
  files: string[]
  /** Only the keys in `files`, even if the agent has others. */
  only: boolean
  agentSocket: string | undefined
}

/** Read the settings that matter here from what `ssh -G` prints. */
export function parseIdentitySettings(
  output: string,
  tokens: Record<string, string>,
  environmentSocket: string | undefined
): IdentitySettings {
  const settings: IdentitySettings = { files: [], only: false, agentSocket: environmentSocket }
  const path = (value: string): string =>
    expandHome(value.replace(/^"(.*)"$/, '$1').replace(/%(.)/g, (all, t: string) => tokens[t] ?? all))

  for (const line of output.split('\n')) {
    const [, name, value] = /^(\S+)\s+(.+?)\s*$/.exec(line) ?? []
    if (!name || !value) continue
    if (name === 'identityfile' && value !== 'none') settings.files.push(path(value))
    if (name === 'identitiesonly') settings.only = value === 'yes'
    if (name === 'identityagent' && value !== 'SSH_AUTH_SOCK') {
      settings.agentSocket = value === 'none' ? undefined : path(value)
    }
  }
  return settings
}

/** Ask `ssh` itself, so ~/.ssh/config counts here exactly as it does there. */
async function identitySettings(profile: ServerProfile): Promise<IdentitySettings> {
  const socket = process.env['SSH_AUTH_SOCK']
  const tokens = {
    '%': '%',
    d: homedir(),
    h: profile.host,
    r: profile.username,
    u: userInfo().username
  }
  try {
    const { stdout } = await promisify(execFile)(
      'ssh',
      ['-G', '-l', profile.username, '-p', String(profile.port), '--', profile.host],
      { timeout: PATIENCE }
    )
    return parseIdentitySettings(stdout, tokens, socket)
  } catch {
    return { files: USUAL_FILES.map(expandHome), only: false, agentSocket: socket }
  }
}

/** An agent as if it held a single key, so keys can be offered one at a time. */
class OneKeyAgent extends BaseAgent<ParsedKey> {
  constructor(
    private readonly agent: BaseAgent,
    private readonly key: ParsedKey
  ) {
    super()
  }

  getIdentities(cb: IdentityCallback<ParsedKey>): void {
    cb(undefined, [this.key])
  }

  sign(
    key: ParsedKey,
    data: Buffer,
    options: SigningRequestOptions | SignCallback,
    cb?: SignCallback
  ): void {
    if (typeof options === 'function') this.agent.sign(key, data, options)
    else this.agent.sign(key, data, options, cb)
  }
}

function parsed(key: Buffer | string | ParsedKey): ParsedKey | null {
  const result: unknown = sshUtils.parseKey(key)
  // A file can hold several keys; the first is the one ssh would use.
  const first: unknown = Array.isArray(result) ? result[0] : result
  return first instanceof Error || !first ? null : (first as ParsedKey)
}

type AgentKey = NonNullable<Parameters<IdentityCallback>[1]>[number]

/** Some agents wrap each key together with a comment. */
function publicKeyOf(key: AgentKey): Buffer | string | ParsedKey {
  if (typeof key !== 'object' || !('pubKey' in key)) return key
  const { pubKey } = key
  return typeof pubKey === 'object' && 'pubKey' in pubKey ? pubKey.pubKey : pubKey
}

/** The keys an agent holds. An agent that is not there, or not answering, has none. */
async function agentKeys(agent: BaseAgent): Promise<ParsedKey[]> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve([]), PATIENCE)
    agent.getIdentities((err, keys) => {
      clearTimeout(timer)
      resolve(err || !keys ? [] : keys.map((key) => parsed(publicKeyOf(key))).filter((key) => key !== null))
    })
  })
}

export const AGENT_LABEL = 'a key from the SSH agent'

export function keyLabel(file: string): string {
  return `SSH key ${basename(file)}`
}

const idOf = (key: ParsedKey): string => key.getPublicSSH().toString('base64')

/**
 * The keys to offer, given where to look: configured files first, then whatever
 * else the agent holds.
 *
 * A key file with a passphrase is offered only if the agent has it open. Asking
 * for the passphrase of a key nobody chose would be a baffling question.
 */
export async function collectIdentities(settings: IdentitySettings): Promise<Identity[]> {
  const { files, only, agentSocket } = settings
  const agent = agentSocket ? createAgent(agentSocket) : null
  const held = new Map<string, ParsedKey>()
  if (agent) for (const key of await agentKeys(agent)) held.set(idOf(key), key)

  const found = new Map<string, Identity>()
  for (const file of files) {
    const read = (path: string): Promise<ParsedKey | null> =>
      readFile(path).then(parsed, () => null)
    const key = await read(file)
    if (key?.isPrivateKey()) {
      if (!found.has(idOf(key))) {
        found.set(idOf(key), { label: keyLabel(file), method: { type: 'publickey', key } })
      }
      continue
    }
    const id = [key, await read(`${file}.pub`)].map((k) => k && idOf(k)).find((k) => k && held.has(k))
    if (agent && id && !found.has(id)) {
      found.set(id, {
        label: keyLabel(file),
        method: { type: 'agent', agent: new OneKeyAgent(agent, held.get(id)!) }
      })
    }
  }
  if (agent && !only) {
    for (const [id, key] of held) {
      if (found.has(id)) continue
      const method = { type: 'agent', agent: new OneKeyAgent(agent, key) } as const
      found.set(id, { label: AGENT_LABEL, method })
    }
  }
  return [...found.values()].slice(0, MAX_IDENTITIES)
}

/** The keys the `ssh` command would offer this server without being asked. */
export async function usualIdentities(profile: ServerProfile): Promise<Identity[]> {
  return collectIdentities(await identitySettings(profile))
}
