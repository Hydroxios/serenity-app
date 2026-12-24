type SocketRequest = {
    id?: string
    action?: string
    payload?: unknown
}

type VaultUpsertPayload = {
    entry?: {
        url?: string
        password?: string
        username?: string
    }
}

type VaultRemovePayload = {
    url?: string
}

type VaultListPayload = {
    url?: string
}

type VaultTotpPayload = {
    id?: string
    url?: string
}

type VaultUpdatePayload = {
    id?: string
    url?: string
    username?: string
    password?: string
}

type VaultPasskeyListPayload = {
    origin?: string
    rpId?: string
    allowCredentialIds?: string[]
}

type VaultPasskeyCreatePayload = {
    origin?: string
    rpId?: string
    rpName?: string
    userId?: string
    userName?: string
    userDisplayName?: string
    challenge?: string
    pubKeyCredParams?: { type?: string; alg?: number }[]
    excludeCredentialIds?: string[]
}

type VaultPasskeyGetPayload = {
    origin?: string
    rpId?: string
    challenge?: string
    credentialId?: string
    allowCredentialIds?: string[]
}

type VaultSearchPayload = {
    query?: string
}

type VaultByIdPayload = {
    id?: string
}

export type {
    SocketRequest,
    VaultUpsertPayload,
    VaultRemovePayload,
    VaultListPayload,
    VaultTotpPayload,
    VaultUpdatePayload,
    VaultPasskeyListPayload,
    VaultPasskeyCreatePayload,
    VaultPasskeyGetPayload,
    VaultSearchPayload,
    VaultByIdPayload,
}