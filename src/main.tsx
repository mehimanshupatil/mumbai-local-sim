import { createRoot } from 'react-dom/client'
import { App } from './App'
import { loading } from './loading/progress'
import './ui/theme.css'

// Count every download from the start, for the loading screen (#225).
loading.watchFetches()

createRoot(document.getElementById('root')!).render(<App />)
