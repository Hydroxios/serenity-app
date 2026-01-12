const PREFIX = '[Serenity]'

export const log = (message: string, level: 'info' | 'warn' | 'error' = 'info') => {
    console.log(`${PREFIX} [${level.toUpperCase()}] ${message}`)
}