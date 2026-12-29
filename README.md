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

A **Password** session signs in the way the `ssh` command does. If the server accepts SSH
keys, the ones `ssh` would use are tried first: `~/.ssh/config`, the usual key files and the
SSH agent all count. A password is asked for only if the server accepts one. While a session
is connected, its card in the sidebar says how it signed in.

Right-click a group to **pin it to the top** of the sidebar, unpin it, or **delete** it. An
empty group is deleted at once. For one with sessions in it MOTERM asks first, because the
sessions and their saved passwords go with it.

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

The path at the top is also where you type one. Click it, type, press Return and the panel
goes there. What you type is handed to the machine untouched — `~`, `..` and a relative
path all mean something precise there, and the machine resolves them and answers with the
absolute form, which is what the bar then shows. Escape, or clicking away, leaves the
panel where it was: Return is the only thing that moves it.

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
| the file panel | a terminal on another machine | downloaded once, uploaded once — never twice |
| Finder | any terminal | copied straight in locally; uploaded and moved into place on a server |

A drop on a terminal finishes as a real `cp` or `mv` typed into that shell, because the
shell is the only thing that knows which folder it is in. The command stays in the
scrollback, so nothing moves without a line saying so.

**Every pane is a target, and says which one it is.** While a drag is in flight each
terminal on screen puts up an overlay naming the session, the machine it is on and the
folder that shell is in. The pane under the pointer is lit; the others are dimmed but
still readable, so you are choosing between named places rather than between rectangles.
A pane that cannot take the drop — a connection that has dropped, a shell that has exited
— says so instead of going quiet. The overlays go the moment the drag ends, is dropped,
or is cancelled with Escape.

Where a shell is, MOTERM only ever *reports*; it never guesses. A terminal on this Mac is
a process macOS will answer questions about, so its folder is named exactly. A terminal on
a server can only be taken at its word — through the `OSC 7` / `OSC 133` sequences shells
send when they are set up for it — and where nothing has been said, the overlay says
**folder not reported** rather than borrowing the file panel's folder, which is a
different thing entirely.

It costs nothing. "That terminal's folder" is written as `.` and resolved by the shell, so
it needs nothing to be known and stays right even if the shell moves between the drop and
the command landing; the folder it names is extra detail, not a precondition. And a
destination that has to be exact can always be typed or browsed to instead.

**Nothing runs until you agree.** A drop opens a panel that says four things and stops:
what is being sent, where from, which terminal it is going to, and which folder it lands
in. **Cancel** leaves the world exactly as it was: nothing has been staged, uploaded or
typed by the time the panel is up. Several files dropped together are one panel and one
action.

The folder is a choice of three:

| | |
|---|---|
| **Same path as the source** | the folder the files are in now, on the far machine — what a copy between two servers at the same path means. Greyed, with the reason, when that is the folder they are already in |
| **That terminal's folder** | wherever that shell is working. This is the one selected to begin with, and it is what a drop on a terminal has always meant, so choosing nothing changes nothing |
| **Choose a folder…** | browses the target machine over the same connection — folders only, with an Up button and a path you can type |

**Change target…** aims the same files at a different terminal without starting the drag
again, and **Move** is offered when both ends are on one machine.

### Copies run in the background

Agreeing to a copy hands it over; it is not something to sit and watch. The panel closes
at once and the copy joins a queue at the foot of the file panel, so the window is yours
again immediately — including for the next drop, which opens the panel again while the
first copy is still running.

Copies run **one at a time and in order**. A link is one link: two copies sharing it
finish no sooner together than one after another, and each halves the speed the other
reports. A running copy shows how far it has got and **how fast it is going right now** —
measured over the last few seconds, not averaged since it started, so a link that has
slowed says so.

Anything in the queue can be stopped. One that has not started never does. One that is
running stops at the next point where stopping is clean, **and takes back what it had
already sent**: files on their way to a server land in a staging folder and only move into
place at the very last moment, so cancelling removes that folder and the copy leaves
nothing behind on either machine. The one file actually on the wire finishes its bytes —
ssh2's fast transfer paths cannot be interrupted part-way, and the alternative is an order
of magnitude slower — and then goes with the rest.

If the target shell is busy running something, the panel says so and waits for it to come
back to a prompt rather than typing into whatever is reading input. Turn the panel off
with **Don't ask again**, or in Preferences → *Confirm file drops on terminals*; it is on
by default and the choice survives a restart.

### Send to…

Right-click a file in the panel and there is **Send "name" to ▸** — a submenu built fresh
every time it opens, listing every terminal grouped by the machine it is on (with the
folder it is sitting in, where the shell has said), then **This Mac**, then the saved
sessions that are not connected.
Choosing one of those connects first and sends nothing at all if the connection fails or
the password prompt is cancelled. Terminals that cannot take the files are listed greyed
with the reason rather than hidden; terminals that no longer exist are not listed at all.
Select several files and it becomes **Send 3 files to ▸** — still one action, and still
through the same confirmation.

Names and paths that came from a server are treated as untrusted wherever they are shown:
one that carries a path separator, a `..`, or an escape sequence is refused rather than
tidied up, so nothing a hostile server sends can rewrite the line that says where your
file is about to go.

### Demo statements

For recording a demo: MOTERM types a prepared list of statements into a terminal, one
character at a time, as if you were typing them.

**Edit › Demo Statements…** opens the list, one statement on each line; blank lines and lines
starting with `#` are skipped. **Run all** types the first statement and waits. Press Enter
to run it, and the next one is typed when the prompt is back — a shell prompt or a SQL
client's, so a slow query or a password question is never typed into. **Run 1st** does the
same for the first statement only. MOTERM never presses Enter for you.

The panel also sets how the statements are typed: the **typing speed**, 5 characters per
second unless you choose another, up to all at once; their **color**, the terminal's own by default; and
**regular or bold**. Only the statements are styled, never the prompt or the output, and
the choices are remembered.

**Run all and save as MP4…** does the same and records it. Choose a folder, a file name
(`20261229_demo_01.mp4`, with the number starting at 01 each time MOTERM starts) and a time
limit, 60 seconds unless you type another. Only the terminal pane is recorded, without sound
and without needing the Screen Recording permission. Recording ends when the last statement
has finished, when you stop the demo, or at the time limit, whichever comes first; the video
is saved in each case. An existing file is never overwritten.

Right-click a terminal for **Start Demo**, which uses the saved list, and **Stop Demo**.
Ctrl-C also stops it. If a very unusual prompt is not recognised, press Enter once more and
the demo carries on.

The list is a plain text file, so any editor will do:

```sh
vi ~/Library/Application\ Support/moterm/demo-statements.txt
```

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
shasum -a 256 ~/Downloads/MOTERM-0.7.1-universal.dmg
```

| File | SHA-256 |
|---|---|
| `MOTERM-0.7.1-universal.dmg` | `f7ffb499ca5aafebe462a18fe79f0c54bc499347422cd8eebc0c0cdde1a3a2be` |
| `MOTERM-0.7.1-universal-mac.zip` | `e3facf308c8cceed1df7bd4dde4966a1d5b70c9713836a4a9c5c94a7c86d7084` |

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
  store/             profiles, prefs, demo statements, Keychain-backed credential vault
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
  folder you picked when downloading. The same rule now covers everything a server's
  strings are *shown* in: the drop overlay, the confirmation panel and the Send to… menu
  all refuse a name or a reported directory that carries a separator, a `..` or an escape
  sequence, so nothing a server sends can rewrite the line saying where a file is going.
- **The renderer can't navigate away.** External links open in your browser, never
  in-window.

---

## Testing

```sh
npm test
```

358 tests. 336 run anywhere; 22 are live integration tests that need a real SSH host and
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
- A single file already on the wire runs to completion: ssh2's fast transfer paths have no
  way to be stopped part-way, and the slow path that could is an order of magnitude worse.
  Cancelling a **copy** is still clean — everything not yet started is dropped, and what
  had already arrived goes with the staging folder — but the bytes of that one file are
  spent.
- Dragging a remote file out to Finder downloads it first, so a large file takes a moment
  before Finder will accept it. A drop on a terminal never waits for that.
- A file dropped on a terminal is placed by a command typed into that shell, so the shell
  needs to be at a prompt to receive it. Shells that report their state (`OSC 133`) are
  waited for; shells that report nothing are taken as ready, because there is nothing to
  read otherwise.
- **Move** across machines is deliberately not offered. It would mean deleting the
  originals on the far side once the copy landed, and a drag is not how anyone should be
  asked to agree to that — the panel says so and offers Copy instead.
- The command a delivery ends as assumes a **POSIX shell** on the receiving side, which
  covers macOS and every Linux and BSD MOTERM connects to today. A Windows target would
  need a spelling of its own; the destination and the transfer are already separate from
  the command, so that is one function rather than a redesign.
- A terminal on a server names its folder only if its shell sends `OSC 7` or iTerm's
  `OSC 1337`; otherwise it is shown as not reported. Nothing depends on knowing it.
- A split runs a second shell beside the first; it is not two views of one shell, which a
  single remote PTY cannot serve at two sizes.
- macOS only for now.

---

## Disclaimer

This software is provided **"as is"**, without warranty of any kind, express or implied. Use it at your own risk.

The author(s) shall not be held responsible or liable for any damages, losses, or other consequences arising from the use, misuse, or inability to use this software, to the maximum extent permitted by applicable law.


---

## License

[MIT](LICENSE) © Moshe G.
