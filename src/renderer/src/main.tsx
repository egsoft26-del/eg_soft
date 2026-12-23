import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './styles.css'

// Keep the approved V2 layout at the native Electron viewport size.
// Do not apply a second scale: Windows display DPI scaling is already handled
// by Chromium and an extra transform makes the whole interface look smaller.
const root = document.getElementById('root')!
root.style.width = '100%'
root.style.minHeight = '100%'
root.style.position = 'static'
root.style.transform = 'none'
root.style.overflow = 'visible'

ReactDOM.createRoot(root).render(
  <React.StrictMode><App /></React.StrictMode>
)
