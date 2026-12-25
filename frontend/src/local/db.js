import Dexie from 'dexie'

export const db = new Dexie('questdo')
db.version(1).stores({ profile: 'id', notes: '++id' })
db.version(2).stores({ profile: 'id', notes: '++id', tasks: '++id, due_date', history: '++id, &key' })
db.version(3).stores({ profile: 'id', notes: '++id', tasks: '++id, due_date', history: '++id, &key', shopping: '++id', shoppingHistory: '++id', articles: '++id', recipes: '++id' })
db.version(4).stores({ profile: 'id', notes: '++id', tasks: '++id, due_date', history: '++id, &key', shopping: '++id', shoppingHistory: '++id', articles: '++id', recipes: '++id', schedule: '++id', work: '++id' })
db.version(5).stores({ profile: 'id', notes: '++id', tasks: '++id, due_date', history: '++id, &key', shopping: '++id', shoppingHistory: '++id', articles: '++id', recipes: '++id', schedule: '++id', work: '++id', events: '++id', freeDays: '++id, date' })

export async function getProfile() {
  let p = await db.profile.get(1)
  if (!p) await db.profile.put((p = { id: 1, username: 'Gracz', exp: 0, streak: 0, default_category: 'other' }))
  return p
}
