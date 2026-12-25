// Daily questy, rzadkie znajdźki i ekskluzywne osiągnięcia (port z backendu)
import { db, getProfile } from './db'
import content from './content.json'

export const BONUS = 35
export const day = (d = new Date()) => { const x = new Date(d); return new Date(x - x.getTimezoneOffset() * 60000).toISOString().slice(0, 10) }
export const monday = () => { const d = new Date(); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return day(d) }

// Losowość zależna tylko od ziarna (te same questy przez cały dzień)
function rng(seed) {
  let h = 2166136261
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  return () => {
    let t = (h = (h + 0x6d2b79f5) | 0)
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function pick(date) {
  const r = rng(date + '-questdo'), pool = [...content.quests], out = [], types = new Set()
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]] }
  for (const q of pool) {
    if (out.length === 3) break
    if (types.has(q.type) && out.length < 2) continue
    out.push(q)
    types.add(q.type)
  }
  return out.map((q) => q.id)
}

export async function challenges() {
  const p = await getProfile()
  const date = day()
  p.quests ||= {}
  if (!p.quests[date]) { p.quests[date] = { ids: pick(date), claimed: false }; await db.profile.put(p) }
  const all = await db.tasks.toArray()
  const today = all.filter((t) => t.due_date === date)
  const done = all.filter((t) => t.completed && t.completed_at && day(t.completed_at) === date)
  const diff = (d) => done.filter((t) => t.difficulty === d).length
  const cats = new Set(done.map((t) => t.category))
  const goals = p.quests[date].ids.map((id) => content.quests.find((q) => q.id === id)).filter(Boolean).map((q) => {
    let target = q.target || 1
    if (q.type === 'complete_all') target = Math.max(today.length, 1)
    if (q.type === 'complete_category') target = 1
    const value = {
      complete_count: done.length,
      complete_difficulty: diff(q.difficulty),
      complete_difficulty_any: diff('hard') + diff('medium'),
      complete_category: cats.has(q.category) ? 1 : 0,
      add_tasks: all.filter((t) => day(t.created_at) === date).length,
      complete_all: today.filter((t) => t.completed).length,
      streak_min: p.streak,
      complete_categories_distinct: cats.size,
    }[q.type] || 0
    return { id: q.id, icon: q.icon, label: q.label, description: q.description, type: q.type, target, current: Math.min(value, target), done: value >= target }
  })
  return { today_total: today.length, today_done: done.length, goals, all_complete: goals.length > 0 && goals.every((g) => g.done),
    bonus_claimed: p.quests[date].claimed, triple_bonus_exp: BONUS, date }
}

// Przyznaje lub cofa bonus za komplet questów; zwraca zmianę EXP
export async function dailyBonus() {
  const c = await challenges()
  if (c.all_complete === c.bonus_claimed) return 0
  const p = await getProfile()
  const delta = c.all_complete ? BONUS : -BONUS
  p.quests[c.date].claimed = c.all_complete
  p.exp = Math.max(0, p.exp + delta)
  await db.profile.put(p)
  return delta
}

export async function inventory() {
  const p = await getProfile()
  const items = (p.drops || []).map((d) => ({ ...content.drops.find((x) => x.slug === d.slug), obtained_date: d.date }))
  const by_rarity = {}
  for (const i of items) by_rarity[i.rarity] = (by_rarity[i.rarity] || 0) + 1
  return { total_items: items.length, unique_items: items.length, by_rarity, items }
}

function exclusiveMet(e, p, s, all) {
  const done = all.filter((t) => t.completed && t.completed_at && (!p.reset_at || t.completed_at >= p.reset_at))
  const today = done.filter((t) => day(t.completed_at) === day())
  const hour = (t) => new Date(t.completed_at).getHours()
  const drops = (rarity) => (p.drops || []).filter((d) => !rarity || content.drops.find((x) => x.slug === d.slug)?.rarity === rarity).length
  const value = {
    daily_exp_milestone: () => today.reduce((sum, t) => sum + (t.exp_awarded ? t.exp_awarded_amount : 0), 0),
    morning_quests: () => today.filter((t) => hour(t) < 10).length,
    night_quests: () => today.filter((t) => hour(t) >= 22).length,
    rare_drop_count: () => drops(),
    epic_rare_drops: () => drops('epic'),
    legendary_rare_drops: () => drops('legendary'),
    weekly_completion: () => done.filter((t) => day(t.completed_at) >= monday()).length,
    category_diversity: () => new Set(today.map((t) => t.category)).size,
    streak_milestone: () => p.streak,
    total_completion: () => s.tasks,
    ontime_perfection: () => s.ontime,
    difficulty_balance: () => Math.min(s.easy, s.medium, s.hard),
  }[e.type]
  return value ? value() >= e.value : false
}

// Nagrody po 24 h od ukończenia: ekskluzywne osiągnięcie albo losowa znajdźka
export async function delayedRewards(stats, log) {
  const result = { exclusive: [], drop: null }
  const all = await db.tasks.toArray()
  for (const t of all) {
    if (!t.completed || t.rewards_claimed || t.rewards_forfeited || Date.now() - new Date(t.completed_at) < 864e5) continue
    const p = await getProfile()
    const s = await stats(p)
    p.exclusive ||= {}
    p.drops ||= []
    const now = new Date().toISOString()
    const found = content.exclusive.filter((e) => !p.exclusive[e.slug] && exclusiveMet(e, p, s, all))
    for (const e of found) {
      p.exclusive[e.slug] = { at: now, taskId: t.id }
      await log('excl:' + e.slug, 'achievement', `Zdobyto osiągnięcie '${e.title}' za ukończenie zadania '${t.title}'`)
      result.exclusive.push(e)
    }
    if (!found.length) {
      const r = rng(`${day()}-${t.id}`)
      const d = content.drops.find((x) => !p.drops.some((o) => o.slug === x.slug) && r() * 100 <= x.drop_chance)
      if (d) {
        p.drops.push({ slug: d.slug, date: day(), taskId: t.id })
        await log('drop:' + d.slug, 'rare_drop', `Znaleziono przedmiot '${d.name}' za ukończenie zadania '${t.title}'`)
        result.drop ||= d
      }
    }
    await db.profile.put(p)
    await db.tasks.update(t.id, { rewards_claimed: true })
  }
  return result
}

export async function removeTaskRewards(taskId) {
  const p = await getProfile()
  for (const [slug, e] of Object.entries(p.exclusive || {}))
    if (e.taskId === taskId) { delete p.exclusive[slug]; await db.history.where('key').equals('excl:' + slug).delete() }
  for (const d of (p.drops || []).filter((d) => d.taskId === taskId)) await db.history.where('key').equals('drop:' + d.slug).delete()
  p.drops = (p.drops || []).filter((d) => d.taskId !== taskId)
  await db.profile.put(p)
}

export async function exclusivePayload() {
  const have = (await getProfile()).exclusive || {}
  const unlocked = content.exclusive.filter((e) => have[e.slug]).map((e) => ({ ...e, unlocked_at: have[e.slug].at }))
  return { unlocked_count: unlocked.length, total_available: content.exclusive.length, unlocked, locked: content.exclusive.filter((e) => !have[e.slug]).slice(0, 5) }
}

export async function resetProgress() {
  const reset_at = new Date().toISOString()
  await db.profile.put({ ...(await getProfile()), exp: 0, streak: 0, last_streak_date: null, achievements: {}, exclusive: {}, drops: [], quests: {}, reset_at })
  await db.history.clear()
  return { message: 'Postęp został zresetowany', reset_at }
}
