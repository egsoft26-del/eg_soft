import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './styles.css'

// Use the Electron window's native CSS viewport.
// Applying an additional transform here double-scales the interface on
// Windows displays that use DPI scaling (for example, 125% at 1920x1080).
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><App /></React.StrictMode>
)
