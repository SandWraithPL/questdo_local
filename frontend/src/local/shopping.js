// Zakupy, historia zakupów, artykuły domyślne i przepisy (port z backendu)
import { db, getProfile } from './db'
import { level } from './tasks'

const fail = (status, detail) => { throw { status, detail } }
const text = (v) => String(v ?? '').trim()
const money = (v) => Math.max(0, parseFloat(v) || 0)
const number = (v) => { const s = text(v).replace(',', '.'); return s && !isNaN(+s) ? +s : null }
const amount = (n) => String(Math.round(n * 100) / 100)
const now = () => new Date().toISOString()
const get = async (table, id, msg) => (await db[table].get(Number(id))) || fail(404, msg)
const add = async (table, row) => ({ ...row, id: await db[table].add({ ...row }) })

const CATS = ['veggies', 'fruits', 'dairy', 'bread', 'meat', 'drinks', 'chemicals', 'sweets', 'other']
const cat = (c) => (CATS.includes(text(c).toLowerCase()) ? text(c).toLowerCase() : 'other')
const item = (d) => ({ name: text(d.name), quantity: text(d.quantity), unit: d.unit || 'szt', category: cat(d.category), price: money(d.price), bought: false, created_at: now() })
const list = async () => (await db.shopping.toArray()).sort((a, b) => a.bought - b.bought || b.id - a.id)
const articles = async () => (await db.articles.toArray()).sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase(), 'pl') || a.id - b.id)
const article = (d) => ({ name: text(d.name) || fail(400, 'Nazwa artykułu jest wymagana'), quantity: text(d.quantity), unit: d.unit || 'szt', category: cat(d.category), default_price: money(d.default_price), created_at: now() })
async function remember(d) {
  const name = text(d.name).toLowerCase()
  if (!name || (await articles()).some((a) => a.name.toLowerCase() === name)) return false
  await db.articles.add(article({ ...d, default_price: d.default_price ?? d.price }))
  return true
}
const userLevel = async () => { const p = await getProfile(); return { exp: p.exp, ...level(p.exp) } }

function patch(row, d, keys) {
  for (const k of keys) if (d[k] != null) row[k] = ['price', 'default_price'].includes(k) ? money(d[k]) : k === 'bought' ? !!d[k] : k === 'category' ? cat(d[k]) : text(d[k])
  return row
}

function recipe(d, row) {
  const r = { ...row }
  if (d.title != null) r.title = text(d.title) || fail(400, 'Nazwa przepisu jest wymagana')
  for (const k of ['description', 'instructions']) if (d[k] != null) r[k] = text(d[k])
  if (d.servings != null) r.servings = Math.max(1, parseInt(d.servings) || 1)
  if ('prep_time' in d) r.prep_time = d.prep_time != null && +d.prep_time >= 0 ? parseInt(d.prep_time) : null
  if (d.ingredients != null)
    r.ingredients = d.ingredients.filter((i) => text(i.name)).map((i) => ({ name: text(i.name), quantity: text(i.quantity).replace(',', '.'), unit: text(i.unit) || 'szt', category: cat(i.category), price: money(i.price) }))
  r.updated_at = now()
  return r
}

async function toShopping([, id], d) {
  const r = await get('recipes', id, 'Nie znaleziono przepisu')
  if (!r.ingredients.length) fail(400, 'Przepis nie ma żadnych składników')
  const factor = (d.servings > 0 ? +d.servings : r.servings) / r.servings
  const key = (i) => `${i.name.toLowerCase()}|${i.unit.toLowerCase()}`
  const byKey = new Map((await list()).filter((i) => !i.bought).map((i) => [key(i), i]))
  let added_count = 0, updated_count = 0
  for (const [index, ing] of r.ingredients.entries()) {
    if (d.ingredient_indices != null && !d.ingredient_indices.includes(index)) continue
    const qty = number(ing.quantity)
    const scaled = qty != null ? amount(qty * factor) : ing.quantity
    const old = d.merge !== false && byKey.get(key(ing))
    if (old) {
      const have = number(old.quantity)
      if (have != null && qty != null) old.quantity = amount(have + qty * factor)
      else if (scaled && !old.quantity) old.quantity = scaled
      if (ing.price > 0 && !old.price) old.price = ing.price
      await db.shopping.put(old)
      updated_count++
    } else {
      byKey.set(key(ing), await add('shopping', item({ ...ing, quantity: scaled })))
      added_count++
    }
    await remember({ ...ing, quantity: '' })
  }
  return { added_count, updated_count, items: await list() }
}

const pastList = (id) => get('shoppingHistory', id, 'Nie znaleziono historii')
const age = (h) => (Date.now() - new Date(h.completed_at)) / 36e5
const exportText = (head, tag, rows, keys) => [...head, ...rows.flatMap((r) => [tag, ...keys.filter((k) => k === 'name' || r[k]).map((k) => `${k}:${r[k]}`), ''])].join('\n')

export const shoppingRoutes = [
  ['get', /^\/shopping$/, list],
  ['post', /^\/shopping$/, async (_, d) => {
    if (!text(d.name)) fail(400, 'Nazwa produktu jest wymagana')
    const row = await add('shopping', item(d))
    await remember(d)
    return row
  }],
  ['patch', /^\/shopping\/(\d+)$/, async ([, id], d) => {
    const row = patch(await get('shopping', id, 'Nie znaleziono produktu'), d, ['name', 'quantity', 'unit', 'category', 'price', 'bought'])
    await db.shopping.put(row)
    return { item: row, ...(await userLevel()) }
  }],
  ['delete', /^\/shopping\/bought\/clear$/, async () => {
    const ids = (await list()).filter((i) => i.bought).map((i) => i.id)
    await db.shopping.bulkDelete(ids)
    return { message: `Usunięto ${ids.length} kupionych produktów` }
  }],
  ['delete', /^\/shopping\/(\d+)$/, async ([, id]) => {
    await get('shopping', id, 'Nie znaleziono produktu')
    await db.shopping.delete(Number(id))
    return { message: 'Usunięto produkt', ...(await userLevel()) }
  }],
  ['get', /^\/shopping\/summary$/, async () => {
    const current_list = (await list()).filter((i) => i.bought).reduce((s, i) => s + (i.quantity ? number(i.quantity) ?? 0 : 1) * i.price, 0)
    const r = { current_list, by_day: {}, by_week: {}, by_month: {}, all_time: 0 }
    for (const h of await db.shoppingHistory.toArray()) {
      const d = new Date(h.completed_at)
      const yearDay = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(d.getFullYear(), 0, 1)) / 864e5)
      const week = String(Math.floor((yearDay + 7 - ((d.getDay() + 6) % 7)) / 7)).padStart(2, '0')
      const date = h.completed_at.slice(0, 10)
      for (const [group, k] of [['by_day', date], ['by_week', `${d.getFullYear()}-W${week}`], ['by_month', date.slice(0, 7)]])
        r[group][k] = (r[group][k] || 0) + h.total_spent
      r.all_time += h.total_spent
    }
    return r
  }],
  ['get', /^\/shopping\/history$/, async () => (await db.shoppingHistory.orderBy('id').reverse().toArray()).map(({ items_json: _, ...h }) => h)],
  ['get', /^\/shopping\/history\/(\d+)$/, async ([, id]) => { const h = await pastList(id); return { ...h, can_edit: age(h) < 24, hours_since_completion: age(h) } }],
  ['post', /^\/shopping\/history$/, async (_, d) => {
    const row = await add('shoppingHistory', { items_json: d.items_json, total_items: d.total_items, total_spent: money(d.total_spent), notes: d.notes || '', is_template: !!d.is_template, completed_at: now() })
    return { id: row.id, message: 'Zapisano historię listy zakupów' }
  }],
  ['delete', /^\/shopping\/history\/(\d+)$/, async ([, id]) => { await pastList(id); await db.shoppingHistory.delete(Number(id)); return { message: 'Usunięto historię' } }],
  ['post', /^\/shopping\/history\/(\d+)\/load$/, async ([, id]) => {
    const h = await pastList(id)
    const items = []
    for (const d of JSON.parse(h.items_json)) items.push(await add('shopping', item(d)))
    const deleted_history = age(h) < 24
    if (deleted_history) await db.shoppingHistory.delete(h.id)
    return { message: deleted_history ? 'Wczytano listę z historii (edycja możliwa)' : 'Wczytano listę jako szablon (tylko podgląd)', items, deleted_history }
  }],
  ['post', /^\/shopping\/history\/(?:(\d+)\/)?export$/, async ([, id], _, query) => {
    const h = await pastList(id ?? query.get('history_id'))
    const head = [`completed_at:${h.completed_at}`, `total_items:${h.total_items}`, `total_spent:${h.total_spent}`, ...(h.notes ? [`notes:${h.notes}`] : []), '']
    return { content: exportText(head, '[ITEM]', JSON.parse(h.items_json), ['name', 'quantity', 'unit', 'category', 'price']),
      filename: `questdo-shopping-history-${h.completed_at.slice(0, 16).replace(/[T:]/g, '-')}.txt` }
  }],
  ['get', /^\/default-articles$/, articles],
  ['get', /^\/default-articles\/search$/, async (_, __, query) => {
    const q = text(query.get('q')).toLowerCase()
    return q.length < 2 ? [] : (await articles()).filter((a) => a.name.toLowerCase().includes(q)).slice(0, 20)
  }],
  ['post', /^\/default-articles$/, async (_, d) => ({ ...(await add('articles', article(d))), message: 'Dodano artykuł domyślny' })],
  ['patch', /^\/default-articles\/(\d+)$/, async ([, id], d) => {
    const row = patch(await get('articles', id, 'Nie znaleziono artykułu'), d, ['name', 'quantity', 'unit', 'category', 'default_price'])
    await db.articles.put(row)
    return { ...row, message: 'Zaktualizowano artykuł' }
  }],
  ['delete', /^\/default-articles\/(\d+)$/, async ([, id]) => { await get('articles', id, 'Nie znaleziono artykułu'); await db.articles.delete(Number(id)); return { message: 'Usunięto artykuł domyślny' } }],
  ['post', /^\/default-articles\/export$/, async () => ({
    content: exportText([], '[ARTICLE]', await articles(), ['name', 'quantity', 'unit', 'category', 'default_price']),
    filename: `questdo-default-articles-${now().slice(0, 10)}.txt` })],
  ['post', /^\/default-articles\/import$/, async (_, d) => {
    let imported = 0
    for (const e of d.entries) if (await remember(e)) imported++
    return { imported, errors: [] }
  }],
  ['get', /^\/recipes$/, async () => (await db.recipes.toArray()).sort((a, b) => b.updated_at.localeCompare(a.updated_at) || b.id - a.id)],
  ['post', /^\/recipes$/, async (_, d) => add('recipes', recipe({ prep_time: null, ...d, title: d.title || '' }, { description: '', instructions: '', servings: 1, ingredients: [], created_at: now() }))],
  ['patch', /^\/recipes\/(\d+)$/, async ([, id], d) => { const r = recipe(d, await get('recipes', id, 'Nie znaleziono przepisu')); await db.recipes.put(r); return r }],
  ['delete', /^\/recipes\/(\d+)$/, async ([, id]) => { await get('recipes', id, 'Nie znaleziono przepisu'); await db.recipes.delete(Number(id)); return { message: 'Usunięto przepis' } }],
  ['post', /^\/recipes\/(\d+)\/to-shopping$/, toShopping],
  ['get', /^\/settings\/default-category$/, async () => ({ category: (await getProfile()).default_category || 'other' })],
  ['post', /^\/settings\/default-category$/, async (_, d) => { await db.profile.put({ ...(await getProfile()), default_category: d.category }); return { category: d.category } }],
]
