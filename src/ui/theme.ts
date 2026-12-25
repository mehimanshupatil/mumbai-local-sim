import { useEffect } from 'react'
import { useColorScheme } from '@mantine/hooks'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export type ThemeChoice = 'system' | 'light' | 'dark'

/** The reader's choice of theme, remembered between visits. */
export const useTheme = create<{ choice: ThemeChoice; setChoice: (c: ThemeChoice) => void }>()(
  persist((set) => ({ choice: 'system', setChoice: (choice) => set({ choice }) }), {
    name: 'mumbai-local:theme',
  }),
)

export const isDarkTheme = (choice: ThemeChoice, systemDark: boolean) =>
  choice === 'dark' || (choice === 'system' && systemDark)

/** Puts the chosen theme on <html> as the `dark` class theme.css switches on. */
export function useApplyTheme() {
  const choice = useTheme((s) => s.choice)
  const system = useColorScheme()
  const dark = isDarkTheme(choice, system === 'dark')
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
  }, [dark])
}
