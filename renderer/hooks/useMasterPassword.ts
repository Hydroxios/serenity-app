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
            setMasterPassword('')
            setMasterConfirm('')
            setMasterVerified(true)
            setRequireMasterConfirm(false)
        })
        const cleanupInvalid = window.ipc.on('master-password-invalid', (message: unknown) => {
            setMasterLoading(false)
            setMasterVerified(false)
            setMasterError(typeof message === 'string' && message.includes('indisponible ou annulé') ? message : 'Impossible de déverrouiller le coffre. Vérifiez le mot de passe maître.')
        })
        return () => {
            cleanupVerified()
            cleanupInvalid()
        }
    }, [])

    const verifyMaster = useCallback((vaultPath: string) => {
        if (!vaultPath) {
            setMasterError('Choisissez un fichier de coffre.')
            return
        }
        if (!masterPassword) {
            setMasterError('Saisissez le mot de passe maître.')
            return
        }
        if (requireMasterConfirm && masterPassword !== masterConfirm) {
            setMasterError('Les mots de passe ne correspondent pas.')
            return
        }
        setMasterLoading(true)
        setMasterError(null)
        window.ipc.send('verify-master-password', {
            filePath: vaultPath,
            password: masterPassword,
        })
    }, [masterPassword, masterConfirm, requireMasterConfirm])

    const reset = useCallback(() => {
        setMasterLoading(false)
        setMasterVerified(false)
        setMasterPassword('')
        setMasterConfirm('')
        setMasterError(null)
    }, [])

    useEffect(() => window.ipc.on('vault-locked', reset), [reset])

    const relock = useCallback(() => {
        reset()
        window.ipc.send('vault-lock', null)
    }, [reset])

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
