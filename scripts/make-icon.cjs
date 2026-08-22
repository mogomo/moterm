'use strict'

/**
 * Renders the app icon with Electron itself, so no design tooling or extra
 * dependency is needed. Run via: npm run icon
 *
 * Produces build/icon.png (1024×1024), which electron-builder converts to
 * .icns / .ico for each platform.
 */
const { app, BrowserWindow } = require('electron')
const { mkdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

const SIZE = 1024

const HTML = `
<!doctype html>
<meta charset="utf-8" />
<style>
  html, body { margin: 0; width: ${SIZE}px; height: ${SIZE}px; background: transparent; }
  .tile {
    width: ${SIZE}px; height: ${SIZE}px;
    border-radius: ${SIZE * 0.222}px;
    background: linear-gradient(160deg, #2b3140 0%, #171a21 55%, #10131a 100%);
    display: flex; align-items: center; justify-content: center;
    position: relative; overflow: hidden;
    font-family: "SF Mono", Menlo, Monaco, monospace;
  }
  /* Soft sheen across the top-left, the way macOS icons catch light. */
  .tile::before {
    content: ''; position: absolute; inset: 0;
    background: radial-gradient(120% 90% at 18% 8%, rgba(255,255,255,0.16), rgba(255,255,255,0) 55%);
  }
  .glyph { display: flex; align-items: center; gap: ${SIZE * 0.05}px; z-index: 1; margin-bottom: ${SIZE * 0.05}px; }
  .chevron {
    color: #4c8dff;
    font-size: ${SIZE * 0.40}px;
    font-weight: 700;
    line-height: 1;
    text-shadow: 0 0 ${SIZE * 0.06}px rgba(76,141,255,0.55);
  }
  .caret {
    width: ${SIZE * 0.145}px; height: ${SIZE * 0.30}px;
    background: #ff9f0a;
    border-radius: ${SIZE * 0.012}px;
    box-shadow: 0 0 ${SIZE * 0.06}px rgba(255,159,10,0.5);
  }
  .wordmark {
    position: absolute; bottom: ${SIZE * 0.115}px; left: 0; right: 0;
    text-align: center; color: #aeb4bd;
    font-size: ${SIZE * 0.088}px; font-weight: 600; letter-spacing: ${SIZE * 0.022}px;
  }
</style>
<div class="tile">
  <div class="glyph"><span class="chevron">&gt;</span><span class="caret"></span></div>
  <div class="wordmark">MOTERM</div>
</div>
`

app.disableHardwareAcceleration()

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: SIZE,
    height: SIZE,
    show: false,
    transparent: true,
    frame: false,
    webPreferences: { offscreen: true }
  })

  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(HTML)}`)
  await new Promise((resolve) => setTimeout(resolve, 500))

  const image = await win.webContents.capturePage()
  const outDir = join(__dirname, '..', 'build')
  mkdirSync(outDir, { recursive: true })
  const out = join(outDir, 'icon.png')
  writeFileSync(out, image.toPNG())
  console.log(`wrote ${out} (${image.getSize().width}×${image.getSize().height})`)

  app.exit(0)
})
