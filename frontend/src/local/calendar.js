// Wydarzenia cykliczne, dni wolne i polskie święta (port z backendu)
import { db } from './db'
import { day } from './gamify'

const fail = (status, detail) => { throw { status, detail } }
const date = (v, msg = 'Nieprawidłowa data (YYYY-MM-DD)') => (/^\d{4}-\d{2}-\d{2}$/.test(v) && day(new Date(v + 'T12:00')) === v ? v : fail(400, msg))
const get = async (table, id, msg) => (await db[table].get(Number(id))) || fail(404, msg)
const now = () => new Date().toISOString()

function event(d, row) {
  const r = { ...row }
  if (d.title != null) r.title = d.title.trim() ? d.title : fail(400, 'Nazwa wydarzenia jest wymagana')
  if (d.category != null) r.category = ['birthday', 'anniversary', 'holiday', 'reminder'].includes(d.category) ? d.category : fail(400, 'Nieprawidłowa kategoria')
  if (d.month != null) r.month = d.month >= 1 && d.month <= 12 ? d.month : fail(400, 'Nieprawidłowy miesiąc (1-12)')
  if (d.day != null) r.day = d.day >= 1 && d.day <= 31 ? d.day : fail(400, 'Nieprawidłowy dzień (1-31)')
  if (d.interval_type != null) r.interval_type = ['daily', 'weekly', 'monthly', 'yearly'].includes(d.interval_type) ? d.interval_type : fail(400, 'Nieprawidłowy typ interwału (daily, weekly, monthly, yearly)')
  if (d.interval_value != null) r.interval_value = d.interval_value > 0 ? d.interval_value : fail(400, 'Wartość interwału musi być dodatnia')
  if (d.start_date != null) r.start_date = date(d.start_date, 'Nieprawidłowa data początkowa (YYYY-MM-DD)')
  if (d.end_date) r.end_date = date(d.end_date, 'Nieprawidłowa data końcowa (YYYY-MM-DD)')
  return r
}

function freeDay(d, row) {
  const r = { ...row }
  if (d.date != null) r.date = date(d.date)
  if (d.day_type != null) r.day_type = ['holiday', 'deans_day', 'rector_day'].includes(d.day_type) ? d.day_type : fail(400, 'Nieprawidłowy typ dnia')
  for (const k of ['hours', 'notes']) if (d[k] != null) r[k] = d[k]
  return r
}

export function holidays(year) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const n = h + l - 7 * m + 114
  const easter = (offset) => day(new Date(year, Math.floor(n / 31) - 1, (n % 31) + 1 + offset, 12))
  const fixed = [['01-01', 'Nowy Rok'], ['01-06', 'Trzech Króli'], ['05-01', 'Święto Pracy'], ['05-03', 'Konstytucja 3 Maja'], ['08-15', 'Wniebowzięcie NMP'],
    ['11-01', 'Wszystkich Świętych'], ['11-11', 'Święto Niepodległości'], ['12-25', 'Boże Narodzenie (1. dzień)'], ['12-26', 'Boże Narodzenie (2. dzień)'],
    ...(year >= 2025 ? [['12-24', 'Wigilia Bożego Narodzenia']] : [])].map(([md, name]) => [`${year}-${md}`, name])
  return [...fixed, [easter(0), 'Wielkanoc (Niedziela)'], [easter(1), 'Poniedziałek Wielkanocny'], [easter(49), 'Zielone Świątki'], [easter(60), 'Boże Ciało']]
    .sort((x, y) => x[0].localeCompare(y[0]))
}

export const calendarRoutes = [
  ['get', /^\/recurring-events$/, () => db.events.toArray()],
  ['post', /^\/recurring-events$/, async (_, d) => {
    if (!d.title?.trim()) fail(400, 'Nazwa wydarzenia jest wymagana')
    const legacy = d.month != null && d.day != null
    const interval = d.interval_type != null && d.start_date != null
    if (!legacy && !interval) fail(400, 'Podaj typ interwału i datę początkową')
    const empty = { month: null, day: null, interval_type: null, interval_value: null, start_date: null, end_date: null, created_at: now() }
    const skip = interval ? (legacy ? {} : { month: null, day: null }) : { interval_type: null, interval_value: null, start_date: null, end_date: null }
    const row = event({ category: 'birthday', ...d, ...skip }, empty)
    return { ...row, id: await db.events.add({ ...row }) }
  }],
  ['patch', /^\/recurring-events\/(\d+)$/, async ([, id], d) => {
    const row = event(d, await get('events', id, 'Nie znaleziono wydarzenia'))
    await db.events.put(row)
    return row
  }],
  ['delete', /^\/recurring-events\/(\d+)$/, async ([, id]) => {
    const e = await get('events', id, 'Nie znaleziono wydarzenia')
    const related = (await db.tasks.toArray()).filter((t) => t.task_type === 'event' && t.title === e.title && t.event_category === e.category)
    await db.tasks.bulkDelete(related.map((t) => t.id))
    await db.events.delete(e.id)
    return { message: 'Usunięto wydarzenie cykliczne i powiązane wpisy w kalendarzu' }
  }],
  ['get', /^\/free-days$/, () => db.freeDays.orderBy('date').toArray()],
  ['post', /^\/free-days\/generate\/(\d+)$/, async ([, year]) => {
    if (year < 2000 || year > 2100) fail(400, 'Nieprawidłowy rok')
    // Transakcja chroni przed podwójnym dodaniem przy równoległych wywołaniach
    const added_count = await db.transaction('rw', db.freeDays, async () => {
      let count = 0
      for (const [d, notes] of holidays(+year)) {
        if (await db.freeDays.where('date').equals(d).filter((f) => f.day_type === 'holiday').count()) continue
        await db.freeDays.add({ date: d, day_type: 'holiday', hours: null, notes, created_at: now() })
        count++
      }
      return count
    })
    return { message: `Wygenerowano ${added_count} świąt dla roku ${year}`, added_count }
  }],
  ['post', /^\/free-days$/, async (_, d) => {
    const row = freeDay({ day_type: 'holiday', notes: '', ...d, date: d.date || '' }, { hours: null, created_at: now() })
    if (await db.freeDays.where('date').equals(row.date).count()) fail(400, 'Dzień wolny dla tej daty już istnieje')
    return { ...row, id: await db.freeDays.add({ ...row }), message: 'Dodano dzień wolny' }
  }],
  ['patch', /^\/free-days\/(\d+)$/, async ([, id], d) => {
    const row = freeDay(d, await get('freeDays', id, 'Nie znaleziono dnia wolnego'))
    await db.freeDays.put(row)
    return { ...row, message: 'Zaktualizowano dzień wolny' }
  }],
  ['delete', /^\/free-days\/(\d+)$/, async ([, id]) => { await get('freeDays', id, 'Nie znaleziono dnia wolnego'); await db.freeDays.delete(Number(id)); return { message: 'Usunięto dzień wolny' } }],
]
