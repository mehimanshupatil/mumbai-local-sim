import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { AssetsPage } from './AssetsPage'
import './assets.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AssetsPage />
  </StrictMode>,
)
