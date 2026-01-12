export const log = (message: string, level: 'info' | 'warn' | 'error' = 'info', prefix: string = 'Serenity') => {
    console.log(`[${prefix}][${level.toUpperCase()}] ${message}`)
}