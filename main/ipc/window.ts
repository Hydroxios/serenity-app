import { ipcMain, BrowserWindow } from 'electron'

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
}
