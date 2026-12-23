import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import ScaleWrapper from './components/ScaleWrapper'
import './styles.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><ScaleWrapper><App /></ScaleWrapper></React.StrictMode>
)