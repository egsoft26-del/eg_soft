import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './styles.css'

// Render a fixed 1920x1080 design canvas and scale it uniformly.
// Center the canvas so aspect-ratio differences never leave all spare space at the bottom.
const REFERENCE_WIDTH = 1920
const REFERENCE_HEIGHT = 1080

function applyReferenceScale() {
  const scale = Math.min(
    window.innerWidth / REFERENCE_WIDTH,
    window.innerHeight / REFERENCE_HEIGHT
  )
  const scaledWidth = REFERENCE_WIDTH * scale
  const scaledHeight = REFERENCE_HEIGHT * scale
  const root = document.getElementById('root')
  if (!root) return

  root.style.width = `${REFERENCE_WIDTH}px`
  root.style.height = `${REFERENCE_HEIGHT}px`
  root.style.minWidth = `${REFERENCE_WIDTH}px`
  root.style.minHeight = `${REFERENCE_HEIGHT}px`
  root.style.position = 'fixed'
  root.style.left = `${Math.max(0, (window.innerWidth - scaledWidth) / 2)}px`
  root.style.top = `${Math.max(0, (window.innerHeight - scaledHeight) / 2)}px`
  root.style.transformOrigin = 'top left'
  root.style.transform = `scale(${scale})`
  root.style.overflow = 'hidden'
}

applyReferenceScale()
window.addEventListener('resize', applyReferenceScale)

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><App /></React.StrictMode>
)
