// Zastępuje serwer FastAPI: axios zamiast do sieci trafia tutaj
import { AxiosError } from 'axios'
import { db, getProfile } from './db'
import { shoppingRoutes } from './shopping'
import { workRoutes } from './work'
import { calendarRoutes } from './calendar'
import { taskRoutes, profile } from './tasks'

const fail = (status, detail) => { throw { status, detail } }
const CATEGORIES = ['dom', 'ubrania', 'auto', 'sprzet', 'zdrowie', 'finanse', 'dokumenty', 'inne']
const category = (c) => { const v = (c || 'inne').trim().toLowerCase(); return CATEGORIES.includes(v) ? v : 'inne' }
const tags = (raw) => {
  const seen = new Map()
  for (const t of String(raw || '').split(',').map((s) => s.trim()).filter(Boolean))
    if (!seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t)
  return [...seen.values()].join(', ')
}

async function findNote(id) {
  return (await db.notes.get(Number(id))) || fail(404, 'Nie znaleziono notatki')
}

const routes = [
  ['get', /^\/me$/, profile],
  ...taskRoutes,
  ...shoppingRoutes,
  ...workRoutes,
  ...calendarRoutes,
  ['post', /^\/local\/profile$/, async (_, body) => {
    const username = (body.username || '').trim()
    if (!username) fail(400, 'Nazwa profilu nie może być pusta')
    if (username.length > 40) fail(400, 'Nazwa profilu może mieć maksymalnie 40 znaków')
    await db.profile.put({ ...(await getProfile()), username })
    return { username }
  }],
  ['get', /^\/notes$/, async () => (await db.notes.toArray()).sort((a, b) =>
    b.pinned - a.pinned || b.updated_at.localeCompare(a.updated_at) || b.id - a.id)],
  ['post', /^\/notes$/, async (_, d) => {
    const title = (d.title || '').trim()
    if (!title) fail(400, 'Tytuł notatki jest wymagany')
    const now = new Date().toISOString()
    const note = { title, category: category(d.category), content: (d.content || '').trim(), tags: tags(d.tags), pinned: !!d.pinned, created_at: now, updated_at: now }
    return { ...note, id: await db.notes.add({ ...note }) }
  }],
  ['patch', /^\/notes\/(\d+)$/, async ([, id], d) => {
    const note = await findNote(id)
    if (d.title != null) note.title = d.title.trim() || fail(400, 'Tytuł notatki nie może być pusty')
    if (d.category != null) note.category = category(d.category)
    if (d.content != null) note.content = d.content.trim()
    if (d.tags != null) note.tags = tags(d.tags)
    if (d.pinned != null) note.pinned = !!d.pinned
    note.updated_at = new Date().toISOString()
    await db.notes.put(note)
    return note
  }],
  ['delete', /^\/notes\/(\d+)$/, async ([, id]) => {
    await findNote(id)
    await db.notes.delete(Number(id))
    return { message: 'Usunięto notatkę' }
  }],
]

export async function localAdapter(config) {
  const url = new URL(config.url, 'http://local')
  const path = url.pathname
  for (const [k, v] of Object.entries(config.params || {})) url.searchParams.set(k, v)
  const respond = (status, data) => ({ data, status, statusText: String(status), headers: {}, config, request: {} })
  try {
    for (const [method, pattern, handler] of routes) {
      const match = method === config.method && path.match(pattern)
      if (match) return respond(200, await handler(match, config.data ? JSON.parse(config.data) : {}, url.searchParams))
    }
    fail(501, 'Ta funkcja nie jest jeszcze przeniesiona')
  } catch (e) {
    const response = respond(e.status || 500, { detail: e.detail || e.message })
    throw new AxiosError(response.data.detail, 'ERR_BAD_RESPONSE', config, {}, response)
  }
}
