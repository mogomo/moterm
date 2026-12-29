import { app, Menu, BrowserWindow, type MenuItemConstructorOptions } from 'electron'

const isMac = process.platform === 'darwin'

/** Ask the focused window to run a renderer-side command. */
function emit(command: string): void {
  BrowserWindow.getFocusedWindow()?.webContents.send('evt:menu-command', command)
}

export interface MenuState {
  /** Ticks the right radio item in View › Appearance. */
  appearance: 'system' | 'dark' | 'light'
}

export function buildAppMenu(state: MenuState = { appearance: 'system' }): void {
  const template: MenuItemConstructorOptions[] = []

  if (isMac) {
    template.push({
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { label: 'Preferences…', accelerator: 'Cmd+,', click: () => emit('prefs') },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' }
      ]
    })
  }

  template.push({
    label: 'File',
    submenu: [
      { label: 'New Session…', accelerator: 'CmdOrCtrl+N', click: () => emit('new-profile') },
      // A shell on this Mac needs no saved session, so it sits above the ones
      // that do — and it is the one tab that can always be opened.
      {
        label: 'New Local Terminal',
        accelerator: 'CmdOrCtrl+Alt+N',
        click: () => emit('new-local')
      },
      { label: 'New Group…', accelerator: 'CmdOrCtrl+Shift+N', click: () => emit('new-group') },
      { type: 'separator' },
      { label: 'Duplicate Tab', accelerator: 'CmdOrCtrl+D', click: () => emit('duplicate-tab') },
      { label: 'Close Tab', accelerator: 'CmdOrCtrl+W', click: () => emit('close-tab') },
      ...(isMac ? [] : [{ type: 'separator' } as MenuItemConstructorOptions, { role: 'quit' } as MenuItemConstructorOptions])
    ]
  })

  /*
   * Cut/Copy/Paste are commands rather than the built-in roles.
   *
   * The roles act on the *document* selection, and a terminal selection is not
   * one: xterm paints the highlight itself, so ⌘C over a terminal would copy
   * nothing. The renderer knows which surface the keyboard is on, so the
   * accelerators are handed to it and it does the right thing for a terminal, a
   * text field or ordinary page text alike.
   */
  template.push({
    label: 'Edit',
    submenu: [
      { role: 'undo' },
      { role: 'redo' },
      { type: 'separator' },
      { label: 'Cut', accelerator: 'CmdOrCtrl+X', click: () => emit('edit:cut') },
      { label: 'Copy', accelerator: 'CmdOrCtrl+C', click: () => emit('edit:copy') },
      { label: 'Paste', accelerator: 'CmdOrCtrl+V', click: () => emit('edit:paste') },
      { label: 'Select All', accelerator: 'CmdOrCtrl+A', click: () => emit('edit:select-all') },
      { type: 'separator' },
      { label: 'Find in Terminal…', accelerator: 'CmdOrCtrl+F', click: () => emit('find') },
      { type: 'separator' },
      { label: 'Demo Statements…', click: () => emit('demo-statements') }
    ]
  })

  template.push({
    label: 'Session',
    submenu: [
      { label: 'Reconnect', accelerator: 'CmdOrCtrl+R', click: () => emit('reconnect') },
      { label: 'Disconnect', accelerator: 'CmdOrCtrl+Shift+D', click: () => emit('disconnect') },
      { type: 'separator' },
      { label: 'Split Right', accelerator: 'CmdOrCtrl+Alt+Right', click: () => emit('split-right') },
      { label: 'Split Down', accelerator: 'CmdOrCtrl+Alt+Down', click: () => emit('split-down') },
      { type: 'separator' },
      {
        label: 'Multi-Exec',
        accelerator: 'CmdOrCtrl+Shift+B',
        click: () => emit('toggle-multiexec')
      },
      { type: 'separator' },
      { label: 'Toggle SFTP Panel', accelerator: 'CmdOrCtrl+Shift+F', click: () => emit('toggle-sftp') }
    ]
  })

  template.push({
    label: 'View',
    submenu: [
      { label: 'Toggle Sidebar', accelerator: 'CmdOrCtrl+B', click: () => emit('toggle-sidebar') },
      {
        // Shows every open tab at once as a wall of live terminals, which is
        // what makes a Multi-Exec broadcast watchable while it happens.
        label: 'Show All Terminals',
        accelerator: 'CmdOrCtrl+Shift+A',
        click: () => emit('toggle-overview')
      },
      { type: 'separator' },
      {
        label: 'Appearance',
        submenu: [
          {
            label: 'Follow System',
            type: 'radio',
            checked: state.appearance === 'system',
            click: () => emit('appearance:system')
          },
          {
            label: 'Dark',
            type: 'radio',
            checked: state.appearance === 'dark',
            accelerator: 'CmdOrCtrl+Alt+D',
            click: () => emit('appearance:dark')
          },
          {
            label: 'Light',
            type: 'radio',
            checked: state.appearance === 'light',
            accelerator: 'CmdOrCtrl+Alt+L',
            click: () => emit('appearance:light')
          }
        ]
      },
      { type: 'separator' },
      // Terminal text size. A terminal user expects Cmd +/- to resize the text
      // rather than zoom the whole interface, so these replace the zoom roles.
      {
        label: 'Bigger Text',
        accelerator: 'CmdOrCtrl+Plus',
        click: () => emit('font-bigger')
      },
      {
        // Cmd+= is what the unshifted key actually sends; both are bound so the
        // shortcut works whether or not Shift is held.
        label: 'Bigger Text',
        accelerator: 'CmdOrCtrl+=',
        visible: false,
        acceleratorWorksWhenHidden: true,
        click: () => emit('font-bigger')
      },
      {
        label: 'Smaller Text',
        accelerator: 'CmdOrCtrl+-',
        click: () => emit('font-smaller')
      },
      {
        label: 'Actual Size',
        accelerator: 'CmdOrCtrl+0',
        click: () => emit('font-reset')
      },
      { type: 'separator' },
      { role: 'togglefullscreen' },
      { role: 'toggleDevTools' }
    ]
  })

  template.push({
    label: 'Window',
    submenu: isMac
      ? [
          { role: 'minimize' },
          { role: 'zoom' },
          { type: 'separator' },
          { role: 'front' },
          { type: 'separator' },
          { role: 'window' }
        ]
      : [{ role: 'minimize' }, { role: 'zoom' }, { role: 'close' }]
  })

  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
