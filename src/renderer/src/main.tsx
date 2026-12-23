import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './styles.css'

// Keep the entire application at one proportional scale.
// 1920x1080 is the reference canvas; never resize individual panels independently.
const REFERENCE_WIDTH = 1920
const REFERENCE_HEIGHT = 1080

function applyReferenceScale() {
  const scale = Math.min(
    window.innerWidth / REFERENCE_WIDTH,
    window.innerHeight / REFERENCE_HEIGHT
  )
  document.documentElement.style.zoom = String(Math.max(0.1, scale))
}

applyReferenceScale()
window.addEventListener('resize', applyReferenceScale)

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><App /></React.StrictMode>
)
