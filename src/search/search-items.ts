/**
 * What the search finds for a query: stations by English or Marathi name,
 * and running trains by number. Pure, so the matching and its order are
 * tested apart from the dialog that shows them.
 */
import type { ServiceType } from '../sim/types'

export interface SearchStation {
  id: string
  name: string
  nameMr: string
  fastHalt: boolean
}

export interface SearchTrain {
  id: string
  serviceType: ServiceType
  terminusName: string
  /** The station the train is at or nearest to now. */
  nearName: string
}

export type SearchItem =
  | { kind: 'station'; station: SearchStation }
  | { kind: 'train'; train: SearchTrain }

/** Enough to choose from without scrolling, on a phone too. */
export const SEARCH_LIMIT = 9

/**
 * Stations first, in line order with names starting with the query ahead of
 * names only containing it ("and" finds Andheri before Bandra); then trains
 * whose number contains the query. An empty query lists the line from
 * Churchgate, and no trains: there are a hundred of them, and a number is
 * how anyone asks for one.
 */
export function searchItems(query: string, stations: SearchStation[], trains: SearchTrain[]): SearchItem[] {
  const q = query.trim().toLowerCase()
  const matching = stations
    .map((s, line) => ({ s, line, starts: s.name.toLowerCase().startsWith(q) || s.nameMr.startsWith(q) }))
    .filter(({ s, starts }) => starts || s.name.toLowerCase().includes(q) || s.nameMr.includes(q))
    .sort((a, b) => Number(b.starts) - Number(a.starts) || a.line - b.line)
    .map(({ s }): SearchItem => ({ kind: 'station', station: s }))
  const trainItems = q
    ? trains.filter((t) => t.id.toLowerCase().includes(q)).map((t): SearchItem => ({ kind: 'train', train: t }))
    : []
  return [...matching, ...trainItems].slice(0, SEARCH_LIMIT)
}
