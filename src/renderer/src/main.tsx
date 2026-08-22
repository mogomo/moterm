import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App.js'
import './styles.css'

// On macOS the window has no title bar of its own, so the tab strip has to
// leave room for the traffic lights when the sidebar is hidden.
document.documentElement.dataset['platform'] = navigator.userAgent.includes('Macintosh')
  ? 'mac'
  : 'other'

const container = document.getElementById('root')
if (!container) throw new Error('root element missing')

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>
)
