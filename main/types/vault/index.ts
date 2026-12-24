type KdfParams = {
    type: 'scrypt'
    salt_b64: string
    n: number
    r: number
    p: number
    key_len: number
}

type CipherWrap = {
    nonce_b64: string
    ciphertext_b64: string
}

type VaultFile = {
    version: 1 | 2
    kdf: KdfParams
    master_key_wrap?: CipherWrap
    recovery_key_wrap?: CipherWrap
    data?: CipherWrap
}

type LegacyEntry = {
    iv: string
    tag: string
    ciphertext: string
}

type LegacyVaultFile = {
    version: 1
    kdf: {
        name?: string
        salt?: string
        N?: number
        r?: number
        p?: number
        keyLen?: number
    }
    entries?: Record<string, LegacyEntry>
}

export type { KdfParams, CipherWrap, VaultFile, LegacyEntry, LegacyVaultFile }