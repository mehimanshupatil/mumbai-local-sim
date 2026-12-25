import { describe, expect, it } from 'vitest'
import { searchItems, SEARCH_LIMIT, type SearchStation, type SearchTrain } from './search-items'

const station = (id: string, name: string, nameMr: string, fastHalt = false): SearchStation => ({ id, name, nameMr, fastHalt })
const stations = [
  station('churchgate', 'Churchgate', 'चर्चगेट', true),
  station('bandra', 'Bandra', 'वांद्रे', true),
  station('andheri', 'Andheri', 'अंधेरी', true),
  station('goregaon', 'Goregaon', 'गोरेगाव'),
  station('virar', 'Virar', 'विरार', true),
]
const trains: SearchTrain[] = [
  { id: '92103', serviceType: 'fast', terminusName: 'Virar', nearName: 'Dadar' },
  { id: '91003', serviceType: 'slow', terminusName: 'Borivali', nearName: 'Bandra' },
]
const ids = (q: string) => searchItems(q, stations, trains).map((i) => (i.kind === 'station' ? i.station.id : i.train.id))

describe('searchItems', () => {
  it('puts a name starting with the query ahead of one only containing it', () => {
    expect(ids('and')).toEqual(['andheri', 'bandra'])
  })

  it('ignores case and the spaces around the query', () => {
    expect(ids('  VIRAR ')).toEqual(['virar'])
  })

  it('finds a station by its Marathi name', () => {
    expect(ids('गोरे')).toEqual(['goregaon'])
  })

  it('keeps line order among equally good matches', () => {
    expect(ids('a')).toEqual(['andheri', 'churchgate', 'bandra', 'goregaon', 'virar'])
  })

  it('finds a running train by any part of its number, after the stations', () => {
    expect(ids('03')).toEqual(['92103', '91003'])
    expect(ids('921')).toEqual(['92103'])
  })

  it('lists the line from Churchgate and no trains for an empty query', () => {
    expect(ids('')).toEqual(['churchgate', 'bandra', 'andheri', 'goregaon', 'virar'])
  })

  it('finds nothing for a query nothing contains', () => {
    expect(ids('xyz')).toEqual([])
  })

  it(`shows at most ${SEARCH_LIMIT}`, () => {
    const many = Array.from({ length: 20 }, (_, i) => station(`s${i}`, `Stop ${i}`, ''))
    expect(searchItems('stop', many, [])).toHaveLength(SEARCH_LIMIT)
  })
})
