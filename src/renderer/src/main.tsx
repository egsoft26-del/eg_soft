import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './styles.css'

// Keep the approved 1920x1080 layout as one canvas and stretch it
// to fill the complete available window at every screen size.
const REFERENCE_WIDTH = 1920
const REFERENCE_HEIGHT = 1080

function applyReferenceScale() {
  const root = document.getElementById('root')
  if (!root) return

  const scaleX = window.innerWidth / REFERENCE_WIDTH
  const scaleY = window.innerHeight / REFERENCE_HEIGHT

  root.style.width = `${REFERENCE_WIDTH}px`
  root.style.height = `${REFERENCE_HEIGHT}px`
  root.style.minWidth = `${REFERENCE_WIDTH}px`
  root.style.minHeight = `${REFERENCE_HEIGHT}px`
  root.style.position = 'fixed'
  root.style.left = '0'
  root.style.top = '0'
  root.style.transformOrigin = 'top left'
  root.style.transform = `scale(${scaleX}, ${scaleY})`
  root.style.overflow = 'hidden'
}

applyReferenceScale()
window.addEventListener('resize', applyReferenceScale)

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><App /></React.StrictMode>
)
