import { useState, useEffect, useCallback } from 'react'

export function useMasterPassword() {
    const [masterPassword, setMasterPassword] = useState('')
    const [masterConfirm, setMasterConfirm] = useState('')
    const [masterError, setMasterError] = useState<string | null>(null)
    const [masterVerified, setMasterVerified] = useState(false)
    const [masterLoading, setMasterLoading] = useState(false)
    const [requireMasterConfirm, setRequireMasterConfirm] = useState(false)

    useEffect(() => {
        const cleanupVerified = window.ipc.on('master-password-verified', () => {
            setMasterLoading(false)
            setMasterError(null)
            setMasterVerified(true)
            setRequireMasterConfirm(false)
        })
        const cleanupInvalid = window.ipc.on('master-password-invalid', (message: unknown) => {
            setMasterLoading(false)
            setMasterVerified(false)
            setMasterError(typeof message === 'string' ? message : 'Master password invalid.')
        })
        return () => {
            cleanupVerified()
            cleanupInvalid()
        }
    }, [])

    const verifyMaster = useCallback((vaultPath: string) => {
        if (!vaultPath) {
            setMasterError('Vault path is missing.')
            return
        }
        if (!masterPassword) {
            setMasterError('Enter your master password.')
            return
        }
        if (requireMasterConfirm && masterPassword !== masterConfirm) {
            setMasterError('Passwords do not match.')
            return
        }
        setMasterLoading(true)
        setMasterError(null)
        window.ipc.send('verify-master-password', {
            filePath: vaultPath,
            password: masterPassword,
        })
    }, [masterPassword, masterConfirm, requireMasterConfirm])

    const relock = useCallback(() => {
        setMasterVerified(false)
        setMasterPassword('')
        setMasterConfirm('')
        setMasterError(null)
        window.ipc.send('vault-lock', null)
    }, [])

    return {
        masterPassword,
        masterConfirm,
        masterError,
        masterVerified,
        masterLoading,
        requireMasterConfirm,
        setMasterPassword,
        setMasterConfirm,
        setMasterError,
        setMasterVerified,
        setMasterLoading,
        setRequireMasterConfirm,
        verifyMaster,
        relock
    }
}
