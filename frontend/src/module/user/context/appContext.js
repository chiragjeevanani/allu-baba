import { hindi } from '@app/i18n/hindi'
import { strings as appStrings } from '@app/i18n/strings'
import { createContext, use } from 'react'
import { webStrings } from '../i18n/strings'

export const AppContext = createContext(null)
export const useApp = () => use(AppContext)

// Uses the app's own text, so the wording is always the same in both.
const strings = { ...appStrings, ...webStrings }

export function translate(language, overrides, key, values) {
  const entry = strings[key]
  const own = language === 'te' ? entry?.[1] : language === 'hi' ? hindi[key] : entry?.[0]
  const text = overrides?.[language]?.[key] ?? own ?? entry?.[0] ?? key
  return values ? text.replace(/\{(\w+)\}/g, (_, name) => values[name] ?? '') : text
}
