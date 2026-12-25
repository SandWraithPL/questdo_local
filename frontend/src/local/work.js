// Plan zajęć i zarobki (port z backendu)
import { db, getProfile } from './db'
import { day } from './gamify'

const fail = (status, detail) => { throw { status, detail } }
const text = (v) => String(v ?? '').trim()
const round = (n) => Math.round(n * 100) / 100
const now = () => new Date().toISOString()
const date = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : fail(400, 'Nieprawidłowa data (YYYY-MM-DD)'))
const addDays = (s, n) => { const d = new Date(s + 'T12:00'); d.setDate(d.getDate() + n); return day(d) }
const minutes = (v) => { const m = /^(\d{1,2}):(\d{2})/.exec(v || ''); return m && +m[1] < 24 && +m[2] < 60 ? +m[1] * 60 + +m[2] : fail(400, 'Nieprawidłowy format godziny (HH:MM)') }
const hoursBetween = (a, b) => { const s = minutes(a); let e = minutes(b); if (e <= s) e += 1440; return round((e - s) / 60) }
const get = async (table, id) => (await db[table].get(Number(id))) || fail(404, 'Nie znaleziono wpisu')

const ended = (d, end) => !!d && (d < day() || (d === day() && new Date().getHours() * 60 + new Date().getMinutes() >= minutes(end)))
// Oznacza zakończone wpisy (zamiast wątku w tle)
async function complete(table, key) {
  const done = (await db[table].toArray()).filter((e) => !e.completed && ended(e[key], e.end_time))
  if (done.length) await db[table].bulkPut(done.map((e) => ({ ...e, completed: true })))
}

async function schedule() {
  await complete('schedule', 'entry_date')
  return (await db.schedule.toArray()).sort((a, b) => (a.entry_date || '').localeCompare(b.entry_date || '') || a.start_time.localeCompare(b.start_time))
}
const scheduleRow = (d) => ({ title: text(d.title), location: text(d.location), lecturer: text(d.lecturer), start_time: d.start_time || '08:00', end_time: d.end_time || '09:00',
  entry_date: d.entry_date ? date(d.entry_date) : null, is_recurring: !!d.is_recurring, day_of_week: d.day_of_week ?? null,
  start_date: d.start_date ? date(d.start_date) : null, end_date: d.end_date ? date(d.end_date) : null, completed: !!d.completed, created_at: now() })

async function createSchedule(_, d) {
  if (!text(d.title)) fail(400, 'Nazwa zajęć jest wymagana')
  hoursBetween(d.start_time, d.end_time)
  const recurring = d.is_recurring !== false
  const one = (entry_date) => scheduleRow({ ...d, entry_date, is_recurring: false, day_of_week: null, start_date: null, end_date: null, completed: ended(entry_date, d.end_time) })
  if (!recurring) {
    const row = one(d.entry_date || fail(400, 'Podaj datę zajęć'))
    return { ...row, id: await db.schedule.add({ ...row }) }
  }
  const start = date(d.start_date || fail(400, 'Data rozpoczęcia jest wymagana dla zajęć cyklicznych'))
  const rows = []
  for (let i = 0, cur = start; d.end_date ? cur <= date(d.end_date) : i <= 520; cur = addDays(start, ++i * 7)) rows.push(one(cur))
  const ids = await db.schedule.bulkAdd(rows.map((r) => ({ ...r })), { allKeys: true })
  return rows.map((r, i) => ({ ...r, id: ids[i] }))
}

function earnings(e) {
  const hours = Math.max(0, hoursBetween(e.start_time, e.end_time) - e.unpaid_break_minutes / 60)
  const gross = round(hours * e.hourly_rate)
  const tax = e.tax_enabled ? round((gross * e.tax_percent) / 100) : 0
  return { hours, gross, tax, net: round(gross - tax) }
}
const out = (e) => ({ ...e, ...earnings(e) })
const total = (list) => {
  const sum = list.map(earnings).reduce((s, e) => ({ gross: s.gross + e.gross, net: s.net + e.net, hours: s.hours + e.hours }), { gross: 0, net: 0, hours: 0 })
  return { gross: round(sum.gross), net: round(sum.net), hours: round(sum.hours), count: list.length }
}

function workPatch(row, d) {
  if (d.work_date != null) row.work_date = date(d.work_date)
  for (const k of ['start_time', 'end_time', 'completed', 'is_recurring', 'day_of_week']) if (d[k] != null) row[k] = d[k]
  if (d.hourly_rate != null) row.hourly_rate = +d.hourly_rate >= 0 ? +d.hourly_rate : fail(400, 'Stawka nie może być ujemna')
  if (d.notes != null) row.notes = text(d.notes)
  if (d.tax_enabled != null) row.tax_enabled = !!d.tax_enabled
  if (d.tax_percent != null) row.tax_percent = Math.max(0, Math.min(100, +d.tax_percent || 0))
  if (d.unpaid_break_minutes != null) row.unpaid_break_minutes = Math.max(0, parseInt(d.unpaid_break_minutes) || 0)
  hoursBetween(row.start_time, row.end_time)
  return row
}

async function createWork(_, d) {
  const row = workPatch({ notes: '', tax_enabled: false, tax_percent: 0, unpaid_break_minutes: 0, completed: false, exp_awarded: false,
    is_recurring: false, day_of_week: null, end_date: null, created_at: now() }, { ...d, completed: false, is_recurring: false })
  if (!d.is_recurring) {
    const id = await db.work.add({ ...row })
    await complete('work', 'work_date')
    return out(await get('work', id))
  }
  // Jak w Pythonie: wpis na każdy kolejny dzień
  const end = d.end_date ? date(d.end_date) : addDays(row.work_date, 3650)
  const rows = []
  for (let i = 0, cur = row.work_date; cur <= end; cur = addDays(row.work_date, ++i)) rows.push({ ...row, work_date: cur, completed: ended(cur, row.end_time) })
  const ids = await db.work.bulkAdd(rows.map((r) => ({ ...r })), { allKeys: true })
  return { created: rows.length, entries: rows.map((r, i) => out({ ...r, id: ids[i] })) }
}

async function work() {
  await complete('work', 'work_date')
  return (await db.work.toArray()).sort((a, b) => b.work_date.localeCompare(a.work_date) || a.start_time.localeCompare(b.start_time)).map(out)
}

async function summary(_, __, query) {
  const done = (await work()).filter((e) => e.completed).reverse()
  const group = (length) => {
    const r = {}
    for (const e of done) { const k = e.work_date.slice(0, length); r[k] = round((r[k] || 0) + e.net) }
    return r
  }
  const result = { all_time: { net: total(done).net }, by_day: group(10), by_month: group(7), by_year: group(4) }
  const year = query.get('year'), month = query.get('month')
  if (year && month) result.selected_month = total(done.filter((e) => e.work_date.startsWith(`${year}-${month.padStart(2, '0')}`)))
  if (year) result.selected_year = total(done.filter((e) => e.work_date.startsWith(year)))
  return result
}

const remove = (table) => async ([, id]) => { await get(table, id); await db[table].delete(Number(id)); return { message: 'Usunięto wpis' } }

export const workRoutes = [
  ['get', /^\/schedule$/, schedule],
  ['post', /^\/schedule$/, createSchedule],
  ['delete', /^\/schedule\/all$/, async () => {
    const ids = (await schedule()).filter((e) => !e.completed).map((e) => e.id)
    await db.schedule.bulkDelete(ids)
    return { message: `Usunięto ${ids.length} nieukończonych wpisów planu`, deleted: ids.length }
  }],
  ['post', /^\/schedule\/export$/, async () => {
    const keys = ['title', 'location', 'lecturer', 'start_time', 'end_time', 'entry_date', 'is_recurring', 'day_of_week', 'start_date', 'end_date']
    const lines = (await schedule()).flatMap((e) => ['[ENTRY]', ...keys.filter((k) => e[k] !== null && e[k] !== '' && e[k] !== false).map((k) => `${k}:${e[k]}`), `completed:${e.completed ? 'True' : 'False'}`, ''])
    return { content: lines.join('\n'), filename: `questdo-schedule-${day()}.txt` }
  }],
  ['post', /^\/schedule\/import$/, async (_, d) => {
    let imported = 0
    const errors = []
    for (const e of d.entries) {
      if (!text(e.title)) continue
      try { hoursBetween(e.start_time || '08:00', e.end_time || '09:00'); await db.schedule.add(scheduleRow(e)); imported++ } catch (x) { errors.push(x.detail || x.message) }
    }
    return { imported, errors }
  }],
  ['patch', /^\/schedule\/(\d+)$/, async ([, id], d) => {
    const row = await get('schedule', id)
    for (const k of ['location', 'lecturer']) if (d[k] != null) row[k] = text(d[k])
    if (d.title != null) row.title = text(d.title) || fail(400, 'Nazwa zajęć jest wymagana')
    for (const k of ['entry_date', 'start_date', 'end_date']) if (d[k] != null) row[k] = date(d[k])
    for (const k of ['start_time', 'end_time', 'day_of_week', 'is_recurring', 'completed']) if (d[k] != null) row[k] = d[k]
    hoursBetween(row.start_time, row.end_time)
    await db.schedule.put(row)
    await complete('schedule', 'entry_date')
    return get('schedule', id)
  }],
  ['delete', /^\/schedule\/(\d+)$/, remove('schedule')],
  ['get', /^\/work$/, work],
  ['get', /^\/work\/summary$/, summary],
  ['post', /^\/work\/fix-completed$/, async () => {
    const rows = (await db.work.toArray()).filter((e) => !e.completed && e.work_date < day())
    await db.work.bulkPut(rows.map((e) => ({ ...e, completed: true })))
    return { message: `Oznaczono ${rows.length} wpisów jako ukończone`, fixed_count: rows.length }
  }],
  ['post', /^\/work$/, createWork],
  ['patch', /^\/work\/(\d+)$/, async ([, id], d) => {
    await db.work.put(workPatch(await get('work', id), d))
    await complete('work', 'work_date')
    return { entry: out(await get('work', id)) }
  }],
  ['delete', /^\/work\/(\d+)$/, remove('work')],
  ['get', /^\/settings\/default-hourly-rate$/, async () => ({ rate: (await getProfile()).default_hourly_rate ?? null })],
  ['post', /^\/settings\/default-hourly-rate$/, async (_, d) => {
    if (!(d.rate > 0)) fail(400, 'Stawka musi być większa od 0')
    await db.profile.put({ ...(await getProfile()), default_hourly_rate: d.rate })
    return { rate: d.rate }
  }],
]
