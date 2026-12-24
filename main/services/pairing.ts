import crypto from 'crypto'

export type Device = { id: string; name: string; key: string }
export const deviceId = (code: string) => crypto.createHash('sha256').update(code).digest('hex').slice(0, 16)

export function proof(code: string, role: string, challenge: string, nonce: string) {
  return crypto.createHmac('sha256', code).update([role, challenge, nonce].join(':')).digest('hex')
}

export function pairingRegistry(read: () => Device[], write: (devices: Device[]) => void,
  seal: (code: string) => string, unseal: (key: string) => string) {
  let pending: { code: string; expires: number; name: string } | undefined
  return {
    create(name: string) {
      const code = crypto.randomBytes(16).toString('hex')
      pending = { code, expires: Date.now() + 120000, name: name.trim().slice(0, 48) || 'Navigateur' }
      return pending
    },
    current() { return pending },
    cancel() { pending = undefined },
    list() { return read().map(({ id, name }) => ({ id, name })) },
    revoke(id: string) { write(read().filter(device => device.id !== id)) },
    authenticate(id: string, challenge: string, nonce: string, signature: string) {
      if (typeof nonce !== 'string' || typeof signature !== 'string') return
      if (!/^[a-f0-9]{32}$/.test(nonce) || !/^[a-f0-9]{64}$/.test(signature)) return
      const device = read().find(item => item.id === id)
      const invite = pending && pending.expires > Date.now() && deviceId(pending.code) === id ? pending : undefined
      const code = device ? unseal(device.key) : invite?.code
      if (!code || !crypto.timingSafeEqual(Buffer.from(proof(code, 'client', challenge, nonce)), Buffer.from(signature))) return
      let clientId = id
      if (invite && !device) {
        const key = proof(code, 'device', challenge, nonce)
        clientId = deviceId(key)
        write([...read(), { id: clientId, name: invite.name, key: seal(key) }])
        pending = undefined
      }
      return { id: clientId, proof: proof(code, 'server', challenge, nonce) }
    },
  }
}
