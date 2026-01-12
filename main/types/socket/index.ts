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

export type {
    SocketRequest,
    VaultUpsertPayload,
    VaultRemovePayload,
    VaultListPayload
}