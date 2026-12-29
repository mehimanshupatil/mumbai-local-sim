/**
 * The public holidays on which Mumbai's locals run their Sunday (holiday)
 * timetable, as month and day. Only the fixed-date ones: Republic Day,
 * Maharashtra Day, Independence Day, Gandhi Jayanti and Christmas. The
 * railways have announced a Sunday or holiday timetable on such days (news
 * reports for Maharashtra Day 2025 and Gandhi Jayanti), but no list of their
 * own is published, so this is our reading. Festivals that move with the
 * lunar calendar (Holi, Good Friday, Eid, Ganesh Chaturthi, Diwali, Buddha
 * Purnima) are left out until they are listed per year.
 */

import { dateOf } from '../sim/days'
export const HOLIDAYS: readonly { month: number; day: number; name: string }[] = [
  { month: 1, day: 26, name: 'Republic Day' },
  { month: 5, day: 1, name: 'Maharashtra Day' },
  { month: 8, day: 15, name: 'Independence Day' },
  { month: 10, day: 2, name: 'Gandhi Jayanti' },
  { month: 12, day: 25, name: 'Christmas' },
]

/** Whether `epochDay` (days since 1970, IST) is one of them. */
export function isHoliday(epochDay: number): boolean {
  const d = dateOf(epochDay)
  return HOLIDAYS.some((h) => h.month === d.month() + 1 && h.day === d.date())
}
