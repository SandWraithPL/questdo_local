// Kopia zapasowa wszystkich danych do pliku JSON i przywracanie
import { db } from './db'

export async function exportData() {
  const tables = {}
  for (const t of db.tables) tables[t.name] = await t.toArray()
  return JSON.stringify({ app: 'questdo', version: 1, tables })
}

export async function importData(json) {
  const data = JSON.parse(json)
  if (data.app !== 'questdo' || !data.tables?.profile?.length) throw new Error('To nie jest kopia QuestDo')
  await db.transaction('rw', db.tables, async () => {
    for (const t of db.tables) { await t.clear(); await t.bulkAdd(data.tables[t.name] || []) }
  })
}

export function downloadBackup() {
  return exportData().then((json) => {
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
    const link = Object.assign(document.createElement('a'), { href: url, download: `questdo-kopia-${new Date().toISOString().slice(0, 10)}.json` })
    link.click()
    URL.revokeObjectURL(url)
  })
}

export function restoreBackup() {
  const input = Object.assign(document.createElement('input'), { type: 'file', accept: '.json,application/json' })
  input.onchange = async () => {
    if (!input.files[0] || !window.confirm('Przywrócić kopię? Obecne dane zostaną zastąpione.')) return
    try {
      await importData(await input.files[0].text())
      window.location.reload()
    } catch (e) {
      window.alert(e.message)
    }
  }
  input.click()
}
