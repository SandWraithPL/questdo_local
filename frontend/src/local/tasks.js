// Zadania, EXP, poziomy, seria i osiągnięcia (port z backend/main.py i game_content.py)
import { db, getProfile } from './db'
import content from './content.json'
import { challenges, dailyBonus, delayedRewards, removeTaskRewards, inventory, exclusivePayload, resetProgress } from './gamify'

const fail = (status, detail) => { throw { status, detail } }
const BASE = { easy: 10, medium: 25, hard: 50 }
const CATS = ['Inne', 'Studia', 'Nauka', 'Dom', 'Praca', 'Sport', 'Projekt', 'Zakupy', 'Zdrowie']
const day = (d = new Date()) => { const x = new Date(d); return new Date(x - x.getTimezoneOffset() * 60000).toISOString().slice(0, 10) }
const shift = (s, n) => { const d = new Date(s + 'T12:00'); d.setDate(d.getDate() + n); return day(d) }
const timing = (due, at) => (day(at) < due ? 'early' : day(at) > due ? 'late' : 'ontime')
const reward = (t, at) => Math.max(1, Math.floor((BASE[t.difficulty] || 10) * { early: 1.5, late: 0.5, ontime: 1 }[timing(t.due_date, at)]))

export function level(exp) {
  const i = content.levels.findLastIndex((l) => exp >= l[0])
  const [, lvl, title] = content.levels[i]
  const next = content.levels[i + 1]
  return { level: lvl, title, next_level_exp: next?.[0] ?? null, next_level_title: next?.[2] ?? null }
}

const out = (t) => {
  const r = { ...t, exp_timing: t.exp_awarded ? t.exp_timing : undefined }
  if (!t.completed && t.task_type === 'quest') Object.assign(r, { exp_preview: reward(t, new Date()), exp_timing_preview: timing(t.due_date, new Date()) })
  return r
}

async function log(key, type, message) {
  if (await db.history.where('key').equals(key).count()) return false
  await db.history.add({ key, type, message, occurred_at: new Date().toISOString() })
  return true
}
const history = async () => (await db.history.orderBy('id').reverse().limit(200).toArray())
  .map(({ id, type, message, occurred_at }) => ({ id, type, message, occurred_at }))

async function stats(p) {
  const every = await db.tasks.toArray()
  const all = p.reset_at ? every.filter((t) => (t.completed ? t.completed_at : t.created_at) >= p.reset_at) : every
  const s = { tasks: 0, early: 0, late: 0, ontime: 0, easy: 0, medium: 0, hard: 0, same_day: 0, hard_week: 0, daily_bonus: Object.values(p.quests || {}).filter((q) => q.claimed).length,
    streak: p.streak, exp: p.exp, created: all.length, active_tasks: all.filter((t) => !t.completed).length }
  const weekStart = shift(day(), -((new Date().getDay() + 6) % 7))
  const days = {}
  for (const t of all) {
    const d = (days[t.due_date] ||= { total: 0, done: 0 })
    d.total++
    if (t.completed) d.done++
    if (!(t.completed && t.completed_at && t.exp_awarded)) continue
    s.tasks++
    s[t.difficulty]++
    const cat = 'cat_' + t.category.toLowerCase()
    s[cat] = (s[cat] || 0) + 1
    s[timing(t.due_date, t.completed_at)]++
    if (day(t.created_at) === day(t.completed_at)) s.same_day++
    if (t.difficulty === 'hard' && day(t.completed_at) >= weekStart) s.hard_week++
  }
  s.perfect_day = Object.values(days).filter((d) => d.total >= 3 && d.done === d.total).length
  return s
}

// Przyznaje spełnione i cofa niespełnione osiągnięcia
async function reconcile(task) {
  const p = await getProfile()
  const s = await stats(p)
  const have = (p.achievements ||= {})
  const added = [], revoked = []
  for (const a of content.achievements) {
    const met = (s[a.kind] || 0) >= a.value
    const info = { slug: a.slug, title: a.title, description: a.description, icon: a.icon }
    if (met && !have[a.slug]) {
      have[a.slug] = new Date().toISOString()
      added.push({ ...info, unlocked_at: have[a.slug] })
      await log('ach:' + a.slug, 'achievement', `Zdobyto osiągnięcie '${a.title}'` + (task ? ` za ukończenie zadania '${task.title}'` : ''))
    } else if (!met && have[a.slug]) {
      delete have[a.slug]
      revoked.push(info)
      await db.history.where('key').equals('ach:' + a.slug).delete()
    }
  }
  await db.profile.put(p)
  return { added, revoked }
}

async function achievements() {
  const p = await getProfile()
  const s = await stats(p)
  const have = p.achievements || {}
  const unlocked = content.achievements.filter((a) => have[a.slug]).map((a) => ({ ...a, unlocked_at: have[a.slug] }))
  const n = content.achievements.find((a) => !have[a.slug] && (s[a.kind] || 0) < a.value)
  const next = n ? { ...n, current: s[n.kind] || 0, target: n.value, progress: `${s[n.kind] || 0}/${n.value}` } : null
  return { unlocked: [...unlocked, ...(await exclusivePayload()).unlocked], next }
}

async function levelChange(oldExp, exp) {
  const from = level(oldExp).level, to = level(exp).level
  const ups = []
  for (const [, lvl, title] of content.levels) {
    if (lvl > from && lvl <= to) {
      const message = `Awansowano na poziom ${lvl} - ${title}`
      if (await log('level:' + lvl, 'level', message)) ups.push({ level: lvl, title, message })
    }
    if (lvl > to && lvl <= from) await db.history.where('key').equals('level:' + lvl).delete()
  }
  return ups
}

export async function profile() {
  await delayedRewards(stats, log)
  const p = await getProfile()
  if (p.streak && p.last_streak_date && p.last_streak_date < shift(day(), -1)) {
    Object.assign(p, { streak: 0, last_streak_date: null })
    await db.profile.put(p)
  }
  return { id: 1, username: p.username, exp: p.exp, streak: p.streak, ...level(p.exp), exp_tip: 'Wcześniej +50% EXP · w terminie pełna nagroda · po terminie -50%' }
}

// Seria liczona z dni, w których ukończono zadania (przy cofaniu)
async function streakFromTasks() {
  const days = [...new Set((await db.tasks.toArray()).filter((t) => t.completed && t.completed_at).map((t) => day(t.completed_at)))].sort().reverse()
  if (!days.length || days[0] < shift(day(), -1)) return { streak: 0, last_streak_date: null }
  let streak = 1
  while (days[streak] === shift(days[0], -streak)) streak++
  return { streak, last_streak_date: days[0] }
}

function apply(t, d) {
  if (d.title != null) {
    t.title = d.title.trim() || fail(400, 'Tytuł zadania jest wymagany')
    if (t.title.length > 200) fail(400, 'Tytuł może mieć max 200 znaków')
  }
  if (d.description != null) t.description = d.description.trim().slice(0, 1000)
  if (d.difficulty != null) t.difficulty = BASE[d.difficulty] ? d.difficulty : fail(400, 'Nieprawidłowa trudność')
  if (d.category != null) t.category = CATS.includes(d.category) ? d.category : fail(400, 'Nieprawidłowa kategoria')
  if (d.due_date != null) t.due_date = /^\d{4}-\d{2}-\d{2}$/.test(d.due_date) ? d.due_date : fail(400, 'Nieprawidłowa data (YYYY-MM-DD)')
  if (d.important != null) t.important = !!d.important
  if (['quest', 'event'].includes(d.task_type)) t.task_type = d.task_type
  for (const k of ['reminder_offset_days', 'event_category', 'recurring_pattern', 'recurring_end_date'])
    if (k in d) t[k] = d[k] === '' ? null : d[k]
}

const find = async (id) => (await db.tasks.get(Number(id))) || fail(404, 'Task not found')
const state = async () => ({ ...(await profile()), achievements: await achievements(), history: await history() })
export const taskRoutes = [
  ['get', /^\/tasks$/, async () => { await delayedRewards(stats, log); const data = (await db.tasks.toArray()).map(out); return { data, total: data.length, page: 1, limit: data.length } }],
  ['get', /^\/tasks\/by-date\/([\d-]+)$/, async ([, d]) => (await db.tasks.where('due_date').equals(d).toArray()).map(out)],
  ['get', /^\/tasks\/stats$/, async () => { const all = await db.tasks.toArray(); return { total: all.length, completed: all.filter((t) => t.completed).length } }],
  ['get', /^\/calendar-stats\/([\d-]+)$/, async ([, month]) => {
    const r = {}
    for (const t of (await db.tasks.toArray()).filter((t) => t.due_date.startsWith(month))) {
      const d = (r[t.due_date] ||= { total: 0, completed: 0 })
      d.total++
      if (t.completed) d.completed++
    }
    return r
  }],
  ['post', /^\/tasks$/, async (_, d) => {
    const t = { title: '', description: '', difficulty: 'easy', category: 'Inne', due_date: day(), important: false, task_type: 'quest',
      reminder_offset_days: null, event_category: null, recurring_pattern: null, recurring_end_date: null,
      completed: false, exp_awarded: false, exp_awarded_amount: 0, created_at: new Date().toISOString() }
    apply(t, { ...d, title: d.title || '', due_date: d.due_date || day() })
    const id = await db.tasks.add(t)
    await reconcile()
    return { id, message: 'Task created', due_date: t.due_date, task_type: t.task_type }
  }],
  ['patch', /^\/tasks\/(\d+)$/, async ([, id], d) => {
    const t = await find(id)
    const was = t.completed
    let gained = 0, expTiming = null, ups = [], rewards = { added: [], revoked: [] }
    if (d.completed == null || d.completed !== was) {
      if (d.due_date != null && (was || t.exp_awarded)) fail(400, 'Nie można przenieść zadania ukończonego lub takiego, które już dało EXP')
      if (t.exp_awarded && (d.difficulty != null || d.category != null)) fail(400, 'Nie można zmienić kategorii/trudności po otrzymaniu EXP')
      apply(t, d)
      const p = await getProfile()
      const oldExp = p.exp
      if (d.completed === false && was) {
        if (Date.now() - new Date(t.completed_at) > 864e5) fail(400, 'Nie można odznaczyć zadania po upływie 24 godzin od ukończenia')
        gained = -(t.exp_awarded ? t.exp_awarded_amount : 0)
        p.exp = Math.max(0, p.exp + gained)
        Object.assign(t, { completed: false, completed_at: null, exp_awarded: false, exp_awarded_amount: 0 })
        await db.tasks.put(t)
        Object.assign(p, await streakFromTasks())
        t.rewards_forfeited = true
        await db.profile.put(p)
        await removeTaskRewards(t.id)
        Object.assign(p, { ...(await getProfile()) })
      } else if (d.completed === true && !was) {
        t.completed = true
        t.completed_at = new Date().toISOString()
        if (!t.exp_awarded && t.task_type === 'quest') {
          gained = reward(t, t.completed_at)
          expTiming = timing(t.due_date, t.completed_at)
          p.exp += gained
          Object.assign(t, { exp_awarded: true, exp_awarded_amount: gained, exp_timing: expTiming })
          const today = day()
          if (p.last_streak_date !== today) {
            p.streak = p.last_streak_date === shift(today, -1) ? p.streak + 1 : 1
            p.last_streak_date = today
          }
        }
      }
      await db.tasks.put(t)
      await db.profile.put(p)
      const bonus = await dailyBonus()
      ups = await levelChange(oldExp, (await getProfile()).exp)
      t.bonus = bonus
      rewards = await reconcile(t)
    }
    const late = await delayedRewards(stats, log)
    const daily = t.bonus || 0
    delete t.bonus
    return { message: 'Updated', ...(await state()), exp_gained: gained, exp_timing: expTiming, daily_bonus: daily, exp_awarded: t.exp_awarded,
      task: out(t), challenges: await challenges(), new_achievements: rewards.added, revoked_achievements: rewards.revoked,
      new_exclusive_achievements: late.exclusive, level_ups: ups, earned_drop: late.drop, rare_drops: await inventory() }
  }],
  ['delete', /^\/tasks\/(\d+)$/, async ([, id]) => {
    const t = await find(id)
    const p = await getProfile()
    const removed = t.exp_awarded ? t.exp_awarded_amount : 0
    const oldExp = p.exp
    p.exp = Math.max(0, p.exp - removed)
    await db.profile.put(p)
    await db.tasks.delete(t.id)
    await removeTaskRewards(t.id)
    await dailyBonus()
    p.exp = (await getProfile()).exp
    await levelChange(oldExp, p.exp)
    await reconcile()
    return { message: 'Deleted', exp_removed: removed, ...(await state()) }
  }],
  ['get', /^\/challenges$/, challenges],
  ['get', /^\/achievements$/, async () => { await reconcile(); return achievements() }],
  ['get', /^\/history$/, history],
  ['get', /^\/rare-drops\/inventory$/, inventory],
  ['get', /^\/exclusive-achievements$/, exclusivePayload],
  ['post', /^\/local\/reset-progress$/, resetProgress],
  ['get', /^\/game\/levels$/, async () => content.levels.map(([exp, lvl, title]) => ({ threshold: exp, level: lvl, title }))],
]
