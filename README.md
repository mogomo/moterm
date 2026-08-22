# MOTERM

**A macOS SSH client with tabbed sessions, Multi-Exec broadcast, an integrated SFTP
browser, and local terminals.**

MOTERM keeps your servers, your files and your shell in one window. Connect once, and
every tab, split pane and file transfer rides that same authenticated connection — no
second login, no separate SFTP app, and nothing to install first: no Python, no
Homebrew, no separate runtime.

*macOS 11 or later · Apple Silicon and Intel · MIT licensed*

---

## Contents

- [What it does](#what-it-does)
- [Download and install](#download-and-install)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Build from source](#build-from-source)
- [How it works](#how-it-works)
- [Security](#security)
- [Testing](#testing)
- [Known limitations](#known-limitations)
- [License](#license)

---
<img width="924" height="520" alt="image" src="https://github.com/user-attachments/assets/1d192f96-9a90-4cbf-8ada-820bb0afd2b3" />

<img width="963" height="542" alt="image" src="https://github.com/user-attachments/assets/8f4e37e3-8bb0-436d-b3a9-d269c0b8853c" />

---

## What it does

### Saved sessions

Servers live in a sidebar, optionally grouped. Double-click to connect. Passwords and key
passphrases go into the **macOS Keychain**; the profile file on disk holds no secret of
any kind. Password, private key and SSH agent authentication are all supported, as is
keyboard-interactive — so servers that ask for a one-time code work too.

### Many terminals, one connection

Every tab is another shell on the *same* authenticated connection, so a second tab on a
server opens instantly and asks for nothing. Tabs can also be **split** — side by side or
stacked — and **Show All Terminals** lays every tab out at once as a wall of live shells.
Nothing is unmounted when the layout changes, so no terminal loses its scrollback.

### Multi-Exec

Select several servers, type once, and the same keystrokes reach all of them while each
keeps its own output — useful for rolling one command across a fleet. Armed state is
deliberately loud: an amber frame, a live target count, per-tab badges, and Escape always
disarms. Any terminal can opt out with a checkbox in its footer, and is then untouchable
until you clear it.

### Integrated SFTP

A file browser beside the terminal, on the same connection — no second login. Navigate,
sort, create folders, rename, delete, upload and download with progress. Click a column
heading to sort on it, click again to reverse. **cd to…** types a real `cd` into that
server's terminal, so the shell follows the browser.

### This Mac

The first entry in the sidebar is the machine MOTERM is already running on. No session to
save, nothing to connect to: you get your login shell in your home folder, on a real
pseudo-terminal — the same `PATH`, aliases and prompt Terminal.app would give you, so
`vim`, `top` and `less` behave and resizing the pane resizes the shell.

It is a session like any other: it gets a tab, it can be split, it can be a Multi-Exec
target, and the file panel follows it — so with a local tab in front, that panel is
browsing *your Mac*.

### Drag and drop

| from | to | what happens |
|---|---|---|
| the file panel | Finder | downloaded to a temporary folder, then handed over as a real drag |
| Finder | the file panel | uploaded into the folder on screen |
| the file panel | a terminal on the same machine | copied **there** — nothing crosses the network at all |
| the file panel | a terminal on another machine | downloaded once, then put into that terminal's folder |
| Finder | any terminal | copied straight in locally; uploaded and moved into place on a server |

A drop on a terminal finishes as a real `cp` or `mv` typed into that shell, because the
shell is the only thing that knows which folder it is in. The command stays in the
scrollback, so nothing moves without a line saying so.

### Comfortable to live in

Selecting text copies it, anywhere — terminals included — straight to the system
pasteboard. Middle-click pastes. Right-click offers Cut / Copy / Paste / Select All, plus
whatever is under the pointer worth copying by name. Dark and light themes follow macOS
or can be pinned. Text size is adjustable app-wide, and ⌃-scroll resizes one terminal on
its own. Both side panels are draggable and remember where you left them.

---

## Download and install

MOTERM is not yet signed with an Apple Developer ID, so macOS will refuse to open it the
first time. **This is expected and does not mean anything is wrong with the app** —
Gatekeeper cannot tell "built without a paid Apple developer account" apart from "unknown
and possibly harmful", so it treats both the same. You clear this **once**.

> Please don't disable Gatekeeper system-wide to get around it. There's no need, and it
> lowers the defences for every other app on your Mac.

### 1. Download

Grab the latest `.dmg` from the
[**Releases**](https://github.com/mogomo/moterm/releases/latest) page. One universal
build covers both Apple Silicon and Intel.

### 2. Check what you downloaded (optional)

Because the app is unsigned, macOS can't confirm the file is the one that was built
here — but you can:

```sh
shasum -a 256 ~/Downloads/MOTERM-0.3.0-universal.dmg
```

| File | SHA-256 |
|---|---|
| `MOTERM-0.3.0-universal.dmg` | `dcb5ac4ab21358e737e68f31a2b5033ae1224b48aea90c9e35ada871798f425e` |
| `MOTERM-0.3.0-universal-mac.zip` | `8022b5a5c159b4bff058a08e367cd1f82b0ea2ad429a8f2f20d3748e71465469` |

If it doesn't match character for character, don't open it — download it again. Every
release publishes its own checksums.

### 3. Install

Open the `.dmg` and drag **MOTERM** into your **Applications** folder.

### 4. First launch

**macOS 15 (Sequoia) and later**

1. Double-click **MOTERM**. A dialog says macOS could not verify it — click **Done**.
2. Open **System Settings › Privacy & Security** and scroll to **Security**. You'll see
   *"MOTERM" was blocked to protect your Mac.* Click **Open Anyway**.
3. Authenticate with Touch ID or your password, then click **Open**.

> On macOS 15 and later the old Control-click → **Open** trick no longer works.
> **Open Anyway** in System Settings is the only route.

**macOS 14 (Sonoma) and earlier**

1. **Control-click** (or right-click) the app icon and choose **Open** — don't just
   double-click it.
2. Click **Open** in the dialog that appears.

That's it. From then on MOTERM launches with an ordinary double-click.

### "MOTERM is damaged and can't be opened"

A misleading message — the app is almost certainly fine. macOS flags anything downloaded
from the internet as quarantined, and for unsigned apps it sometimes reports that as
damage. It usually happens when the app was unzipped from the `.zip` rather than mounted
from the `.dmg`. Clear the flag:

```sh
xattr -dr com.apple.quarantine /Applications/MOTERM.app
```

If it still won't open, the download may be incomplete — check the checksum above.

---

## Keyboard shortcuts

| | |
|---|---|
| ⌘N | new saved session |
| ⌘⌥N | new local terminal |
| ⇧⌘N | new group |
| ⌘D | duplicate tab (another shell on the same connection) |
| ⌘⌥→ / ⌘⌥↓ | split the pane right / down |
| ⌘W | close the pane in front |
| ⌘B | show or hide the sessions panel |
| ⇧⌘F | show or hide the file panel |
| ⇧⌘A | show every terminal at once |
| ⌘+ / ⌘− / ⌘0 | bigger / smaller / actual text size |
| ⌃-scroll | resize just the terminal under the pointer |
| ⌘⌥D / ⌘⌥L | dark / light appearance |
| ⌘, | preferences |
| Esc | disarm Multi-Exec |

---

## Build from source

```sh
git clone https://github.com/mogomo/moterm.git
cd moterm
npm install
node node_modules/electron/install.js   # npm 11 blocks dependency install scripts
npm run setup                           # see the note below
npm run dev
```

`npm run setup` makes node-pty's `spawn-helper` executable. node-pty ships prebuilt,
ABI-stable binaries for both Mac architectures — nothing is compiled, which is what keeps
packaging toolchain-free — but the helper arrives without its executable bit, and the
post-install script that would set it is blocked by the same npm policy. Skip this step
and local terminals fail with `posix_spawnp failed`.

| script | what it does |
|---|---|
| `npm run dev` | hot-reloading development build |
| `npm run typecheck` | main, preload and renderer |
| `npm test` | unit tests, plus live tests if a host is configured |
| `npm run build` | typecheck and compile |
| `npm run pack:mac` | universal `.dmg` and `.zip` into `release/` |

Running the built app from a VS Code terminal needs `./scripts/run-app.sh`, which strips
the `ELECTRON_RUN_AS_NODE` variable VS Code exports — without it the Electron binary
starts as plain Node and fails.

---

## How it works

Everything privileged — SSH, SFTP, key material, passwords — runs in the **main
process**. The renderer is sandboxed (`contextIsolation`, `nodeIntegration: false`,
`sandbox: true`) and reaches it only through a typed `contextBridge` API.

```
src/main/            Node side
  ssh/               one ssh2 client per server; shells and SFTP share it
  terminal/          one tab, over an SSH channel or a local pty
  local/             a login shell on this Mac, and this Mac's files
  sftp/              directory listings, transfers with progress
  multiexec/         keystroke fan-out
  store/             profiles, prefs, Keychain-backed credential vault
src/preload/         the contextBridge surface
src/renderer/        React + xterm.js
src/shared/          the main ↔ renderer contract
```

Built with Electron and TypeScript, so Windows and Linux targets are a build-config
change rather than a rewrite.

---

## Security

- **Host keys** are checked against your real `~/.ssh/known_hosts`, so MOTERM and the
  `ssh` command agree on what's trusted. An unknown host asks first, showing its SHA-256
  fingerprint; a *changed* key is flagged far more loudly.
- **Secrets never reach the renderer.** Passwords and passphrases live in the macOS
  Keychain via Electron's `safeStorage`; the UI refers to profiles by id only.
- **Remote filenames are treated as untrusted input** — a name carrying a path separator
  or `..` is dropped rather than repaired, so a hostile server can't write outside the
  folder you picked when downloading.
- **The renderer can't navigate away.** External links open in your browser, never
  in-window.

---

## Testing

```sh
npm test
```

131 tests. 115 run anywhere; 16 are live integration tests that need a real SSH host and
**skip automatically** when none is configured.

To run those as well, create `test-host.env` in the repo root — it is git-ignored, and
should be `chmod 600`:

```
Host: your-server.example.com
User: someuser
Password: your-password
Port: 22
```

Live tests cover password authentication, PTY sizing, several concurrent shells on one
connection, Multi-Exec reaching every target, and SFTP round-trips verified
byte-for-byte.

---

## Known limitations

- Not signed or notarized yet, so first launch needs the steps above. A Developer ID is
  planned; once it exists, MOTERM opens with an ordinary double-click.
- A transfer already in flight runs to completion — only queued transfers can be
  cancelled, and the UI offers Cancel accordingly.
- Dragging a remote file out to Finder downloads it first, so a large file takes a moment
  before Finder will accept it. A drop on a terminal never waits for that.
- A file dropped on a terminal is placed by a command typed into that shell, so the shell
  needs to be at a prompt to receive it.
- A split runs a second shell beside the first; it is not two views of one shell, which a
  single remote PTY cannot serve at two sizes.
- macOS only for now.

---
## Disclaimer

This software is provided **“as is”**, without warranty of any kind, express or implied. Use of this software is entirely at your own risk. The author and contributors shall not be held responsible or liable for any damages, losses, failures, data loss, or other consequences arising from the use, misuse, or inability to use this software, to the fullest extent permitted by applicable law.

---

## License

[MIT](LICENSE) © Moshe G.
