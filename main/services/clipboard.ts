import crypto from 'crypto'

export function clipboardDelay(seconds: number) {
  return [10, 30, 60, 120].includes(seconds) ? seconds : 30
}

export function secureClipboard(board: { writeText(text: string): void; readText(): string; clear(): void }) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let fingerprint: string | undefined
  const hash = (text: string) => crypto.createHash('sha256').update(text).digest('hex')
  function clear() {
    clearTimeout(timer)
    if (!fingerprint) return
    const previous = fingerprint
    fingerprint = undefined
    if (hash(board.readText()) === previous) board.clear()
  }
  return {
    clear,
    copy(text: string, seconds: number) {
      board.writeText(text)
      clearTimeout(timer)
      fingerprint = hash(text)
      timer = setTimeout(clear, clipboardDelay(seconds) * 1000)
    },
  }
}
