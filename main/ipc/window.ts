import { app, ipcMain, BrowserWindow, clipboard } from 'electron'

export function registerWindowHandlers() {
    ipcMain.on('minimize-window', () => {
        const window = BrowserWindow.getFocusedWindow()
        if (window) window.minimize()
    })

    ipcMain.on('maximize-window', () => {
        const window = BrowserWindow.getFocusedWindow()
        if (window) {
            if (window.isMaximized()) {
                window.unmaximize()
            } else {
                window.maximize()
            }
        }
    })

    ipcMain.on('close-window', () => {
        const window = BrowserWindow.getFocusedWindow()
        if (window) window.close()
    })

    ipcMain.on('clipboard-write', (_event, text: unknown) => {
        if (typeof text !== 'string' || !text) return
        clipboard.writeText(text)
    })

    ipcMain.on('close-choice', (_event, action: unknown) => {
        const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
        if (!window) return
        if (action === 'quit') {
            app.quit()
            return
        }
        if (action === 'tray') {
            window.hide()
        }
    })
}
