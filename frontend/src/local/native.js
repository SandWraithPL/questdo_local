// Dostosowania dla APK: pliki, powiadomienia, brak service workera
import { Capacitor } from '@capacitor/core'
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem'
import { LocalNotifications } from '@capacitor/local-notifications'
import { Share } from '@capacitor/share'

if (Capacitor.isNativePlatform()) {
  delete Navigator.prototype.serviceWorker

  // Pobieranie plików: zamiast linku otwiera systemowe okno udostępniania
  const blobs = new Map()
  const createURL = URL.createObjectURL.bind(URL)
  URL.createObjectURL = (blob) => { const url = createURL(blob); blobs.set(url, blob); return url }
  const click = HTMLAnchorElement.prototype.click
  HTMLAnchorElement.prototype.click = function () {
    const blob = this.download && blobs.get(this.href)
    if (!blob) return click.call(this)
    const path = this.download
    blob.text()
      .then((data) => Filesystem.writeFile({ path, data, directory: Directory.Cache, encoding: Encoding.UTF8 }))
      .then(({ uri }) => Share.share({ title: path, files: [uri] }))
      .catch((e) => console.warn(e))
  }

  const state = (r) => (r.display === 'granted' ? 'granted' : r.display === 'denied' ? 'denied' : 'default')
  window.Notification = class {
    static permission = 'default'
    static async requestPermission() { return (this.permission = state(await LocalNotifications.requestPermissions())) }
    constructor(title, { body = '', tag = String(Date.now()) } = {}) {
      const id = [...tag].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, 0) >>> 1
      LocalNotifications.schedule({ notifications: [{ id, title, body }] })
    }
  }
  LocalNotifications.checkPermissions().then((r) => { window.Notification.permission = state(r) })
}
