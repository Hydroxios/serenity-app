import { contextBridge, ipcRenderer, IpcRendererEvent } from 'electron'

const handler = {
  favicon(url: string): Promise<string | null> {
    return ipcRenderer.invoke('site-favicon', url)
  },
  totp(id: string): Promise<{ code: string; remaining: number; period: number; expiresAt: number } | null> {
    return ipcRenderer.invoke('vault-totp', id)
  },
  totpCodes(): Promise<Record<string, { code: string; remaining: number; period: number; expiresAt: number }>> {
    return ipcRenderer.invoke('vault-totp-codes')
  },
  entryExtras(id: string): Promise<{ urls?: string[]; matchRule?: 'base-domain' | 'host' | 'exact' | 'never'; notes?: string; fields?: { id: string; label: string; value: string; hidden?: boolean }[] } | null> {
    return ipcRenderer.invoke('vault-entry-extras', id)
  },
  send(channel: string, value: unknown) {
    ipcRenderer.send(channel, value)
  },
  on(channel: string, callback: (...args: unknown[]) => void) {
    const subscription = (_event: IpcRendererEvent, ...args: unknown[]) =>
      callback(...args)
    ipcRenderer.on(channel, subscription)

    return () => {
      ipcRenderer.removeListener(channel, subscription)
    }
  },
}

contextBridge.exposeInMainWorld('ipc', handler)

export type IpcHandler = typeof handler
