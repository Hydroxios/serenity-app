import React, { useEffect, useState } from 'react'
import { useSecurity } from '../components/SecurityPanel'
import CommandPalette, { pages, type Page } from '../components/CommandPalette'
import { clearClientFaviconCache } from '../components/SiteMark'
import Icon from '../components/Icon'
import Head from 'next/head'
import WindowControls from '../components/WindowControls'
import VaultPicker from '../components/VaultPicker'
import VaultSwitcher, { type VaultProfileItem } from '../components/VaultSwitcher'
import MasterPrompt from '../components/MasterPrompt'
import EntriesList from '../components/EntriesList'
import TotpView, { type StandaloneTotpEntry } from '../components/TotpView'
import PasskeysView, { type PasskeySummary } from '../components/PasskeysView'
import RichVaultView, {
  type AttachmentSummary,
  type CardSummary,
  type IdentitySummary,
  type NoteSummary,
  type RichSection,
} from '../components/RichVaultView'
import NewEntryModal from '../components/NewEntryModal'
import ClosePromptModal from '../components/ClosePromptModal'
import SettingsModal from '../components/SettingsModal'
import SyncSetupModal from '../components/SyncSetupModal'
import SyncSourceModal from '../components/SyncSourceModal'
import ToastHost from '../components/ToastHost'
import { useToasts } from '../hooks/useToasts'
import { useMasterPassword } from '../hooks/useMasterPassword'
import { useVaultEntries } from '../hooks/useVaultEntries'
import { useEntryModal } from '../hooks/useEntryModal'

export default function HomePage() {
  const security = useSecurity()
  const [section, setSection] = useState<Page>('vault')
  const [palette, showPalette] = useState(false)
  const [focus, setFocus] = useState({ id: '' })
  const showSettings = section === 'settings' || section === 'devices' || section === 'audit'
  const [interactionState, setInteractionState] = useState<'intro' | 'picker' | 'master'>('intro')
  const [vaultPath, setVaultPath] = useState('')
  const [vaultProfiles, setVaultProfiles] = useState<VaultProfileItem[]>([])
  const [activeVaultId, setActiveVaultId] = useState<string | null>(null)
  const [totpEntries, setTotpEntries] = useState<StandaloneTotpEntry[]>([])
  const [passkeyEntries, setPasskeyEntries] = useState<PasskeySummary[]>([])
  const [noteEntries, setNoteEntries] = useState<NoteSummary[]>([])
  const [cardEntries, setCardEntries] = useState<CardSummary[]>([])
  const [identityEntries, setIdentityEntries] = useState<IdentitySummary[]>([])
  const [attachmentEntries, setAttachmentEntries] = useState<AttachmentSummary[]>([])
  const [hasRecoveryKey, setHasRecoveryKey] = useState(false)
  const [showRecoveryForm, setShowRecoveryForm] = useState(false)
  const [recoveryKeyInput, setRecoveryKeyInput] = useState('')
  const [recoveryNewPassword, setRecoveryNewPassword] = useState('')
  const [recoveryConfirmPassword, setRecoveryConfirmPassword] = useState('')
  const [recoveryError, setRecoveryError] = useState<string | null>(null)
  const [recoveryLoading, setRecoveryLoading] = useState(false)
  const [vaultError, setVaultError] = useState<string | null>(null)
  const [isExiting, setIsExiting] = useState(false)
  const [showClosePrompt, setShowClosePrompt] = useState(false)
  const [hasMasterSetup, setHasMasterSetup] = useState(false)
  const [needsMasterSetup, setNeedsMasterSetup] = useState(false)
  const [minimizeOnClose, setMinimizeOnClose] = useState(false)
  const [autoHidePasswordEnabled, setAutoHidePasswordEnabled] = useState(true)
  const [autoLockMinutes, setAutoLockMinutes] = useState(5)
  const [autoHidePasswordSeconds, setAutoHidePasswordSeconds] = useState(5)
  const [faviconsEnabled, setFaviconsEnabled] = useState(true)
  const [syncEnabled, setSyncEnabled] = useState(false)
  const [syncSetupDone, setSyncSetupDone] = useState(false)
  const [showSyncSetup, setShowSyncSetup] = useState(false)
  const [showSyncEnable, setShowSyncEnable] = useState(false)
  const [showSyncSource, setShowSyncSource] = useState(false)
  const [syncPeer, setSyncPeer] = useState<{ peerId: string; name?: string | null; address?: string | null } | null>(null)
  const [syncLoading, setSyncLoading] = useState(false)
  const [syncError, setSyncError] = useState<string | null>(null)
  const [hasShownSyncToast, setHasShownSyncToast] = useState(false)
  const { toasts, pushToast, removeToast } = useToasts()

  const {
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
    setRequireMasterConfirm,
    verifyMaster,
    relock
  } = useMasterPassword()

  const {
    entries,
    error: entriesError,
    removeEntry,
    viewEntry,
    closeEntry,
    visibleId,
    visiblePassword,
    entryError,
    entryLoading,
    autoHideSeconds,
  } = useVaultEntries(masterVerified, {
    autoHideEnabled: autoHidePasswordEnabled,
    autoHideSecondsSetting: autoHidePasswordSeconds,
  })

  const entryModal = useEntryModal()
  const labels = entries.filter(entry => !entry.deletedAt)
  const folders = Array.from(new Set(labels.map(item => item.folder).filter(Boolean) as string[])).sort()
  useEffect(() => {
    const off = window.ipc.on('vault-add-result', id => {
      if (typeof id === 'string') { setSection('vault'); setFocus({ id }) }
    })
    const done = window.ipc.on('vault-action-result', action => {
      if (action === 'restore') pushToast('Identifiant restauré')
      if (action === 'purge') pushToast('Identifiant supprimé définitivement')
      if (action === 'restore-password' || action === 'restore-version') pushToast('Version restaurée')
    })
    const offUpdate = window.ipc.on('updater-state', (payload: unknown) => {
      const data = payload as { status?: string; latestVersion?: string }
      if (data?.status === 'available' && data.latestVersion) {
        pushToast(`Mise à jour Serenity ${data.latestVersion} disponible (Paramètres)`)
      }
    })
    return () => { off(); done(); offUpdate() }
  }, [pushToast])

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const mod = event.ctrlKey || event.metaKey
      if (mod && event.key.toLowerCase() === 'l' && masterVerified) {
        event.preventDefault()
        relock()
        return
      }
      if (showClosePrompt || showSyncSetup || showSyncEnable || showSyncSource) return
      if (masterVerified && !entryModal.isOpen && mod && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        showPalette(!palette)
        return
      }
      if (palette) {
        if (event.key === 'Escape') showPalette(false)
        return
      }
      if (event.key === 'Escape') {
        if (entryModal.isOpen) entryModal.close()
        else if (showSettings) setSection('vault')
        else closeEntry()
      }
      if (!masterVerified || entryModal.isOpen || !mod) return
      if (event.key === ',') { event.preventDefault(); navigate('settings') }
      if (event.key.toLowerCase() === 'n') {
        event.preventDefault()
        navigate('vault')
        entryModal.openAdd()
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })

  useEffect(() => {
    window.ipc.send('get-vault-path', null)
    window.ipc.send('vault-profiles-list', null)
    const cleanupProfiles = window.ipc.on('vault-profiles', (payload: unknown) => {
      if (!payload || typeof payload !== 'object') return
      const { profiles, activeId } = payload as { profiles?: unknown; activeId?: unknown }
      if (Array.isArray(profiles)) {
        setVaultProfiles(profiles as VaultProfileItem[])
      }
      setActiveVaultId(typeof activeId === 'string' ? activeId : null)
    })
    const cleanupProfileError = window.ipc.on('vault-profile-error', (message: unknown) => {
      pushToast(typeof message === 'string' ? message : 'Action sur le coffre impossible.', 'error')
    })
    const cleanupStored = window.ipc.on('vault-path-loaded', (payload: unknown) => {
      if (!payload || typeof payload !== 'object') {
        return
      }
      const { path, hasMaster, hasRecovery, profileId } = payload as { path?: unknown; hasMaster?: unknown; hasRecovery?: unknown; profileId?: unknown }
      if (typeof path === 'string' && path.trim()) {
        setVaultPath(path)
        if (typeof profileId === 'string') setActiveVaultId(profileId)
        setHasRecoveryKey(Boolean(hasRecovery))
        setShowRecoveryForm(false)
        setRecoveryKeyInput('')
        setRecoveryNewPassword('')
        setRecoveryConfirmPassword('')
        setRecoveryError(null)
        window.ipc.send('security-status', null)
        setVaultError(null)
        setMasterError(null)
        setMasterVerified(false)
        setMasterPassword('')
        setMasterConfirm('')
        const hasMasterFlag = Boolean(hasMaster)
        setRequireMasterConfirm(!hasMasterFlag)
        setHasMasterSetup(hasMasterFlag)
        setNeedsMasterSetup(!hasMasterFlag)
        setSection('vault')
        setInteractionState('master')
      }
    })
    const cleanupMissing = window.ipc.on('vault-path-missing', () => {
      setVaultPath('')
      setVaultError('Vault file not found. Please select a new location.')
      setInteractionState('picker')
    })
    const cleanupInvalid = window.ipc.on('vault-path-invalid', (message: unknown) => {
      setVaultPath('')
      setVaultError(typeof message === 'string' ? message : 'Invalid vault file.')
      setInteractionState('picker')
    })

    // Listen for the selected path from the main process
    const cleanup = window.ipc.on('vault-location-selected', (path: unknown) => {
      if (typeof path === 'string') {
        setVaultPath(path)
        setInteractionState('picker')
        setVaultError(null)
      }
    })
    return () => {
      cleanupProfiles()
      cleanupProfileError()
      cleanupStored()
      cleanupMissing()
      cleanupInvalid()
      cleanup()
    }
  }, [pushToast])

  useEffect(() => {
    const cleanupCreated = window.ipc.on('vault-created', (payload: unknown) => {
      if (typeof payload === 'string' && payload.trim()) {
        setVaultPath(payload)
      }
      setVaultError(null)
      setMasterError(null)
      setMasterVerified(false)
      setMasterPassword('')
      setMasterConfirm('')
      setRequireMasterConfirm(true)
      setIsExiting(true)
      setTimeout(() => {
        setInteractionState('master')
        setIsExiting(false)
      }, 400) // Slightly less than animation duration to ensure snap
    })
    const cleanupError = window.ipc.on('vault-create-error', (message: unknown) => {
      setVaultError(typeof message === 'string' ? message : 'Failed to create vault.')
    })
    return () => {
      cleanupCreated()
      cleanupError()
    }
  }, [])

  useEffect(() => window.ipc.on('vault-locked', () => {
    entryModal.close()
    showPalette(false)
    setFocus({ id: '' })
    setSection('vault')
    setShowSyncEnable(false)
    setShowSyncSetup(false)
    setShowSyncSource(false)
  }), [entryModal.close])

  useEffect(() => {
    const offList = window.ipc.on('totp-list-result', (payload: unknown) => {
      if (Array.isArray(payload)) setTotpEntries(payload as StandaloneTotpEntry[])
    })
    const offPasskeys = window.ipc.on('passkeys-list-result', (payload: unknown) => {
      if (Array.isArray(payload)) setPasskeyEntries(payload as PasskeySummary[])
    })
    const offNotes = window.ipc.on('notes-list-result', (payload: unknown) => {
      if (Array.isArray(payload)) setNoteEntries(payload as NoteSummary[])
    })
    const offCards = window.ipc.on('cards-list-result', (payload: unknown) => {
      if (Array.isArray(payload)) setCardEntries(payload as CardSummary[])
    })
    const offIdentities = window.ipc.on('identities-list-result', (payload: unknown) => {
      if (Array.isArray(payload)) setIdentityEntries(payload as IdentitySummary[])
    })
    const offAttachments = window.ipc.on('attachments-list-result', (payload: unknown) => {
      if (Array.isArray(payload)) setAttachmentEntries(payload as AttachmentSummary[])
    })
    const offRecoveryState = window.ipc.on('recovery-state', (payload: unknown) => {
      setHasRecoveryKey(Boolean((payload as { hasRecovery?: unknown })?.hasRecovery))
    })
    const offRecoveryRes = window.ipc.on('recovery-recover-result', () => {
      setRecoveryLoading(false)
      setShowRecoveryForm(false)
      setRecoveryKeyInput('')
      setRecoveryNewPassword('')
      setRecoveryConfirmPassword('')
      setRecoveryError(null)
      pushToast('Coffre récupéré — pensez à générer une nouvelle clé de récupération', 'success')
    })
    const offRecoveryErr = window.ipc.on('recovery-error', (msg: unknown) => {
      setRecoveryLoading(false)
      setRecoveryError(typeof msg === 'string' ? msg : 'Récupération impossible.')
    })
    const refreshRich = () => {
      window.ipc.send('totp-list', null)
      window.ipc.send('passkeys-list', null)
      window.ipc.send('notes-list', null)
      window.ipc.send('cards-list', null)
      window.ipc.send('identities-list', null)
      window.ipc.send('attachments-list', null)
    }
    const offRemote = window.ipc.on('vault-remote-updated', () => {
      if (masterVerified) refreshRich()
    })
    if (masterVerified) {
      refreshRich()
    } else {
      setTotpEntries([])
      setPasskeyEntries([])
      setNoteEntries([])
      setCardEntries([])
      setIdentityEntries([])
      setAttachmentEntries([])
    }
    return () => {
      offList()
      offPasskeys()
      offNotes()
      offCards()
      offIdentities()
      offAttachments()
      offRecoveryState()
      offRecoveryRes()
      offRecoveryErr()
      offRemote()
    }
  }, [masterVerified, pushToast])

  useEffect(() => {
    if (!masterVerified || !faviconsEnabled) clearClientFaviconCache()
  }, [masterVerified, faviconsEnabled])

  useEffect(() => {
    const cleanupSettings = window.ipc.on('settings-current', (payload: unknown) => {
      if (!payload || typeof payload !== 'object') return
      const { autoLockMinutes, minimizeOnClose, autoHidePasswordEnabled, autoHidePasswordSeconds, faviconsEnabled, syncEnabled, syncSetupDone } = payload as {
        autoLockMinutes?: unknown
        minimizeOnClose?: unknown
        autoHidePasswordEnabled?: unknown
        autoHidePasswordSeconds?: unknown
        faviconsEnabled?: unknown
        syncEnabled?: unknown
        syncSetupDone?: unknown
      }
      if (typeof minimizeOnClose === 'boolean') {
        setMinimizeOnClose(minimizeOnClose)
      }
      if (typeof autoLockMinutes === 'number') setAutoLockMinutes(autoLockMinutes)
      if (typeof autoHidePasswordEnabled === 'boolean') {
        setAutoHidePasswordEnabled(autoHidePasswordEnabled)
      }
      if (typeof autoHidePasswordSeconds === 'number') {
        setAutoHidePasswordSeconds(autoHidePasswordSeconds)
      }
      if (typeof faviconsEnabled === 'boolean') {
        setFaviconsEnabled(faviconsEnabled)
      }
      if (typeof syncEnabled === 'boolean') {
        setSyncEnabled(syncEnabled)
      }
      if (typeof syncSetupDone === 'boolean') {
        setSyncSetupDone(syncSetupDone)
      }
    })
    window.ipc.send('settings-get', null)
    return () => {
      cleanupSettings()
    }
  }, [])

  useEffect(() => {
    if (needsMasterSetup && masterVerified) {
      setHasMasterSetup(true)
      setNeedsMasterSetup(false)
    }
  }, [needsMasterSetup, masterVerified])

  useEffect(() => {
    if (hasMasterSetup && masterVerified && !syncSetupDone && !syncEnabled) {
      setShowSyncSetup(true)
    } else if (!showSyncEnable) {
      setShowSyncSetup(false)
    }
  }, [hasMasterSetup, masterVerified, syncSetupDone, showSyncEnable, syncEnabled])

  useEffect(() => {
    const cleanupEnabled = window.ipc.on('sync-enabled', (payload: unknown) => {
      setSyncLoading(false)
      setSyncError(null)
      const data = payload as { enabled?: unknown; running?: unknown }
      if (typeof data?.enabled === 'boolean') {
        setSyncEnabled(data.enabled)
      } else {
        setSyncEnabled(true)
      }
      setShowSyncSetup(false)
      setShowSyncEnable(false)
      if (data?.running === true && !hasShownSyncToast) {
        pushToast('Synchronisation LAN activee', 'success')
        setHasShownSyncToast(true)
      }
    })
    const cleanupDisabled = window.ipc.on('sync-disabled', (payload: unknown) => {
      setSyncLoading(false)
      setSyncError(null)
      const data = payload as { enabled?: unknown }
      if (typeof data?.enabled === 'boolean') {
        setSyncEnabled(data.enabled)
      } else {
        setSyncEnabled(false)
      }
      setShowSyncSetup(false)
      setShowSyncEnable(false)
    })
    const cleanupError = window.ipc.on('sync-error', (message: unknown) => {
      setSyncLoading(false)
      setSyncError(typeof message === 'string' ? message : 'Synchronisation impossible.')
      if (typeof message === 'string' && message.includes('Serenity 1.2')) pushToast(message, 'error')
    })
    const cleanupStarted = window.ipc.on('sync-started', () => {
      setSyncEnabled(true)
      if (!hasShownSyncToast) {
        pushToast('Synchronisation LAN activee', 'success')
        setHasShownSyncToast(true)
      }
    })
    const cleanupStopped = window.ipc.on('sync-stopped', () => {
      setSyncEnabled(false)
      pushToast('Synchronisation LAN desactivee', 'info')
    })
    const cleanupStatus = window.ipc.on('sync-status', (payload: unknown) => {
      if (!payload || typeof payload !== 'object') return
      const { enabled, running, pendingPeer } = payload as { enabled?: unknown; running?: unknown; pendingPeer?: unknown }
      if (typeof enabled === 'boolean') {
        setSyncEnabled(enabled)
      }
      if (running === true && !hasShownSyncToast) {
        pushToast('Synchronisation LAN activee', 'success')
        setHasShownSyncToast(true)
      }
      if (pendingPeer && typeof pendingPeer === 'object' && !syncSetupDone) {
        const { peerId, name, address } = pendingPeer as { peerId?: unknown; name?: unknown; address?: unknown }
        if (typeof peerId === 'string' && peerId.trim()) {
          setSyncPeer({
            peerId: peerId.trim(),
            name: typeof name === 'string' ? name : null,
            address: typeof address === 'string' ? address : null,
          })
          setShowSyncSource(true)
        }
      }
    })
    const cleanupPeerReady = window.ipc.on('sync-peer-ready', (payload: unknown) => {
      if (!payload || typeof payload !== 'object') return
      const { peerId, name, address } = payload as { peerId?: unknown; name?: unknown; address?: unknown }
      if (typeof peerId !== 'string' || !peerId.trim()) return
      if (!syncSetupDone) {
        setSyncPeer({
          peerId: peerId.trim(),
          name: typeof name === 'string' ? name : null,
          address: typeof address === 'string' ? address : null,
        })
        setShowSyncSource(true)
      }
    })
    const cleanupSetupComplete = window.ipc.on('sync-setup-complete', (payload: unknown) => {
      const data = payload as { ok?: unknown; error?: unknown }
      if (data?.ok === true) {
        setSyncLoading(false)
        setSyncError(null)
        setSyncSetupDone(true)
        setShowSyncSource(false)
      } else {
        setSyncLoading(false)
        setSyncError(typeof data?.error === 'string' ? data.error : 'Failed to sync from source.')
      }
    })
    const globalAny = window as any
    if (!globalAny.__serenitySyncStatusRequested) {
      globalAny.__serenitySyncStatusRequested = true
      window.ipc.send('sync-status', null)
    }
    return () => {
      cleanupEnabled()
      cleanupDisabled()
      cleanupError()
      cleanupStarted()
      cleanupStopped()
      cleanupStatus()
      cleanupPeerReady()
      cleanupSetupComplete()
    }
  }, [hasShownSyncToast, pushToast, syncSetupDone])

  useEffect(() => {
    const cleanupClosePrompt = window.ipc.on('close-prompt', () => {
      setShowClosePrompt(true)
    })
    return () => {
      cleanupClosePrompt()
    }
  }, [])

  const handleSelectVault = () => {
    window.ipc.send('save-vault-dialog', null)
  }

  const handleCreateVault = () => {
    if (vaultPath) {
      window.ipc.send('create-vault', vaultPath)
    }
  }

  const handleVerifyMaster = () => {
    verifyMaster(vaultPath)
  }

  const handleCloseCancel = () => {
    setShowClosePrompt(false)
  }

  const handleCloseMinimize = () => {
    setShowClosePrompt(false)
    setMinimizeOnClose(true)
    window.ipc.send('settings-set', { key: 'minimizeOnClose', value: true })
    window.ipc.send('settings-set', { key: 'closePromptShown', value: true })
    window.ipc.send('close-choice', 'tray')
  }

  const handleCloseQuit = () => {
    setShowClosePrompt(false)
    setMinimizeOnClose(false)
    window.ipc.send('settings-set', { key: 'minimizeOnClose', value: false })
    window.ipc.send('settings-set', { key: 'closePromptShown', value: true })
    window.ipc.send('close-choice', 'quit')
  }

  function navigate(next: Page, id = '') {
    setFocus({ id })
    closeEntry()
    if (next !== 'vault') window.ipc.send('settings-get', null)
    setSection(next)
  }

  const handleChangeVaultLocation = () => {
    window.ipc.send('save-vault-dialog', null)
  }

  const handleSwitchVault = (id: string) => {
    window.ipc.send('vault-profile-switch', id)
  }

  const handleAddVault = (mode: 'create' | 'open', name?: string) => {
    window.ipc.send('vault-profile-add', { mode, name })
  }

  const handleRenameVault = (id: string, name: string) => {
    window.ipc.send('vault-profile-rename', { id, name })
  }

  const handleRemoveVault = (id: string) => {
    window.ipc.send('vault-profile-remove', id)
  }

  const handleToggleMinimizeOnClose = (value: boolean) => {
    setMinimizeOnClose(value)
    window.ipc.send('settings-set', { key: 'minimizeOnClose', value })
    window.ipc.send('settings-set', { key: 'closePromptShown', value: true })
  }

  const handleToggleAutoHidePassword = (value: boolean) => {
    setAutoHidePasswordEnabled(value)
    window.ipc.send('settings-set', { key: 'autoHidePasswordEnabled', value })
  }

  const handleChangeAutoHidePasswordSeconds = (value: number) => {
    setAutoHidePasswordSeconds(value)
    window.ipc.send('settings-set', { key: 'autoHidePasswordSeconds', value })
  }

  const handleToggleFavicons = (value: boolean) => {
    setFaviconsEnabled(value)
    if (!value) clearClientFaviconCache()
    window.ipc.send('settings-set', { key: 'faviconsEnabled', value })
  }

  const handleToggleSync = (value: boolean) => {
    setSyncError(null)
    if (value) {
      setShowSyncEnable(true)
    } else {
      setSyncLoading(true)
      window.ipc.send('sync-disable', null)
    }
  }

  const handleSyncSetupEnable = (password: string) => {
    setSyncLoading(true)
    setSyncError(null)
    window.ipc.send('sync-setup', { enabled: true, password })
  }

  const handleSyncSetupSkip = () => {
    setSyncLoading(true)
    setSyncError(null)
    window.ipc.send('sync-setup', { enabled: false })
  }

  const handleSyncEnable = (password: string) => {
    setSyncLoading(true)
    setSyncError(null)
    window.ipc.send('sync-enable', { password })
  }

  const handleUseRemoteSource = (password: string) => {
    if (!syncPeer) return
    setSyncLoading(true)
    setSyncError(null)
    window.ipc.send('sync-use-remote', { peerId: syncPeer.peerId, password })
  }

  const handleKeepLocalSource = () => {
    setSyncLoading(true)
    setSyncError(null)
    window.ipc.send('sync-keep-local', null)
  }

  const file = vaultPath.split(/[\\/]/).pop() || 'Serenity'
  const activeProfile = vaultProfiles.find((p) => p.id === activeVaultId)
  const activeLabel = activeProfile?.name || file

  return (
    <React.Fragment>
      <Head>
        <title>Serenity</title>
      </Head>

      <header className="titlebar">
        <img src="/images/serenity.svg" alt="" /><strong>SERENITY</strong>
        <div className="window-caption">{masterVerified ? activeLabel : 'Coffre sécurisé'}</div>
        <WindowControls className="window-buttons" />
      </header>
      <div className="desktop">
        {masterVerified && <aside className="rail">
          <VaultSwitcher
            profiles={vaultProfiles}
            activeId={activeVaultId}
            fallbackLabel={activeLabel}
            fallbackPath={vaultPath}
            onSwitch={handleSwitchVault}
            onAdd={handleAddVault}
          />
          <nav aria-label="Navigation principale">
            {pages.map(([id, icon, label]) => (
              <button key={id} onClick={() => navigate(id)} aria-current={section === id ? 'page' : undefined} title={label}>
                <Icon name={icon} /><span>{label}</span>
                {id === 'vault' && <em>{labels.length}</em>}
                {id === 'totp' && <em>{totpEntries.length}</em>}
                {id === 'passkeys' && <em>{passkeyEntries.length}</em>}
                {id === 'notes' && <em>{noteEntries.length}</em>}
                {id === 'cards' && <em>{cardEntries.length}</em>}
                {id === 'identities' && <em>{identityEntries.length}</em>}
                {id === 'attachments' && <em>{attachmentEntries.length}</em>}
                {id === 'favorites' && <em>{labels.filter(item => item.favorite).length}</em>}
                {id === 'trash' && <em>{entries.length - labels.length}</em>}
              </button>
            ))}
          </nav>
          <div className="rail-end">
            <button onClick={() => navigate('settings')} title="Synchronisation">
              <Icon name="sync" />
              <span>{syncEnabled ? 'Sync activée' : 'Coffre local'}</span>
              {syncEnabled && <span className="sync-dot" aria-hidden="true" />}
            </button>
            <button onClick={relock} title="Verrouiller (Ctrl + L)"><Icon name="lock" /><span>Verrouiller</span><kbd>Ctrl L</kbd></button>
          </div>
        </aside>}
        {!masterVerified && !showSettings && <main className="gate">
          <div className="gate-inner">
            <div className="seal" aria-hidden="true">
              <svg viewBox="0 0 640 224">
                {Array.from({ length: 19 }, (_, i) =>
                  <ellipse key={i} cx="320" cy="112" rx={104 + i * 10} ry={60 + i * 2.4}
                    transform={'rotate(' + ((i - 9) * 1.65) + ' 320 112)'} />)}
              </svg>
              <img src="/images/serenity.svg" alt="" />
            </div>
            <h1>SERENITY</h1>
            <div className="gate-form" key={interactionState}>
              {interactionState === 'intro' ? <>
                <p>Un coffre chiffré pour vos identifiants, sur cet appareil.</p>
                <button className="primary" onClick={() => setInteractionState('picker')}>Configurer mon coffre <Icon name="arrow" /></button>
              </> : interactionState === 'picker' ?
                <VaultPicker vaultPath={vaultPath} vaultError={vaultError} isExiting={isExiting}
                  onBrowse={handleSelectVault} onContinue={handleCreateVault} /> :
                <>
                  <div className="gate-file" title={vaultPath}>
                    <Icon name="lock" size={14} />
                    {vaultProfiles.length > 1 ? (
                      <select
                        className="gate-vault-select"
                        aria-label="Choisir un coffre"
                        value={activeVaultId || ''}
                        onChange={(e) => handleSwitchVault(e.target.value)}
                      >
                        {vaultProfiles.map((profile) => (
                          <option key={profile.id} value={profile.id}>{profile.name}</option>
                        ))}
                      </select>
                    ) : (
                      <span>{activeLabel}</span>
                    )}
                  </div>
                  {showRecoveryForm ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault()
                        if (recoveryLoading) return
                        if (recoveryNewPassword !== recoveryConfirmPassword) {
                          setRecoveryError('La confirmation ne correspond pas.')
                          return
                        }
                        setRecoveryLoading(true)
                        setRecoveryError(null)
                        window.ipc.send('recovery-recover', {
                          filePath: vaultPath,
                          recoveryKey: recoveryKeyInput,
                          newPassword: recoveryNewPassword,
                        })
                      }}
                    >
                      <label>Clé de récupération
                        <input
                          autoFocus
                          autoComplete="off"
                          spellCheck={false}
                          value={recoveryKeyInput}
                          onChange={(e) => setRecoveryKeyInput(e.target.value)}
                          placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
                        />
                      </label>
                      <label>Nouveau mot de passe maître
                        <input
                          type="password"
                          autoComplete="off"
                          value={recoveryNewPassword}
                          onChange={(e) => setRecoveryNewPassword(e.target.value)}
                          placeholder="Nouveau mot de passe"
                        />
                      </label>
                      <label>Confirmation
                        <input
                          type="password"
                          autoComplete="off"
                          value={recoveryConfirmPassword}
                          onChange={(e) => setRecoveryConfirmPassword(e.target.value)}
                          placeholder="Confirmer le mot de passe"
                        />
                      </label>
                      {recoveryError && <p role="alert">{recoveryError}</p>}
                      <button className="primary" disabled={recoveryLoading || !recoveryKeyInput.trim() || !recoveryNewPassword || !recoveryConfirmPassword}>
                        {recoveryLoading ? 'Récupération…' : 'Réinitialiser le mot de passe'}
                      </button>
                      <button type="button" className="gate-hello" onClick={() => { setShowRecoveryForm(false); setRecoveryError(null) }}>
                        Retour au mot de passe maître
                      </button>
                    </form>
                  ) : <>
                    <MasterPrompt masterPassword={masterPassword} masterConfirm={masterConfirm}
                      masterError={masterError} masterVerified={masterVerified} masterLoading={masterLoading}
                      requireConfirm={requireMasterConfirm} onPasswordChange={setMasterPassword}
                      onConfirmChange={setMasterConfirm} onSubmit={handleVerifyMaster} />
                    <div className="gate-alt-actions">
                      {!requireMasterConfirm && security?.enrolled && security.available &&
                        <button type="button" className="gate-hello" onClick={() => window.ipc.send('security-action', { action: 'unlock' })}>
                          <Icon name="fingerprint" size={15} />Windows Hello
                        </button>}
                      {!requireMasterConfirm && hasRecoveryKey &&
                        <button type="button" className="gate-hello" onClick={() => { setShowRecoveryForm(true); setRecoveryError(null) }}>
                          <Icon name="key" size={14} />Clé de récupération
                        </button>}
                    </div>
                  </>}
                </>}
            </div>
          </div>
          {hasMasterSetup && <button className="gate-settings" onClick={() => navigate('settings')}><Icon name="settings" />Paramètres</button>}
        </main>}
        {masterVerified && !showSettings && section === 'totp' && (
          <TotpView
            entries={totpEntries}
            faviconsEnabled={faviconsEnabled}
            openPalette={() => showPalette(true)}
            notify={pushToast}
          />
        )}
        {masterVerified && !showSettings && section === 'passkeys' && (
          <PasskeysView
            entries={passkeyEntries}
            faviconsEnabled={faviconsEnabled}
            openPalette={() => showPalette(true)}
            notify={pushToast}
          />
        )}
        {masterVerified && !showSettings && (section === 'notes' || section === 'cards' || section === 'identities' || section === 'attachments') && (
          <RichVaultView
            section={section as RichSection}
            notes={noteEntries}
            cards={cardEntries}
            identities={identityEntries}
            attachments={attachmentEntries}
            openPalette={() => showPalette(true)}
            notify={pushToast}
          />
        )}
        {masterVerified && !showSettings && !['totp', 'passkeys', 'notes', 'cards', 'identities', 'attachments'].includes(section) && <EntriesList key={section} section={section} focus={focus} openPalette={() => showPalette(true)} faviconsEnabled={faviconsEnabled} entries={entries} error={entriesError}
          visibleId={visibleId} visiblePassword={visiblePassword} entryError={entryError}
          entryLoading={entryLoading} autoHideSeconds={autoHideSeconds} onView={viewEntry}
          onRemove={removeEntry} onNew={entryModal.openAdd} onEdit={entryModal.openEdit}
          onHide={closeEntry} notify={pushToast} />}
        {masterVerified && palette && <CommandPalette entries={entries} faviconsEnabled={faviconsEnabled}
          profiles={vaultProfiles} activeVaultId={activeVaultId} onSwitchVault={handleSwitchVault}
          go={navigate} add={() => { navigate('vault'); entryModal.openAdd() }} lock={relock} close={() => showPalette(false)} />}
        <NewEntryModal
          folders={folders}
          open={entryModal.isOpen && masterVerified && !showSettings}
          isSaving={entryModal.isSaving}
          isLoading={entryModal.isLoading}
          error={entryModal.error}
          mode={entryModal.mode}
          initial={entryModal.initial}
          onClose={entryModal.close}
          onSubmit={entryModal.submit}
        />
        <ClosePromptModal
          open={showClosePrompt}
          onCancel={handleCloseCancel}
          onMinimize={handleCloseMinimize}
          onQuit={handleCloseQuit}
        />
        <SettingsModal
          unlocked={masterVerified}
          open={showSettings}
          section={section}
          onClose={() => navigate('vault')}
          vaultPath={vaultPath}
          profiles={vaultProfiles}
          activeVaultId={activeVaultId}
          minimizeOnClose={minimizeOnClose}
          autoHidePasswordEnabled={autoHidePasswordEnabled}
          autoLockMinutes={autoLockMinutes}
          onChangeAutoLock={(value) => {
            setAutoLockMinutes(value)
            window.ipc.send('settings-set', { key: 'autoLockMinutes', value })
          }}
          autoHidePasswordSeconds={autoHidePasswordSeconds}
          faviconsEnabled={faviconsEnabled}
          syncEnabled={syncEnabled}
          onChangeVault={handleChangeVaultLocation}
          onSwitchVault={handleSwitchVault}
          onAddVault={handleAddVault}
          onRenameVault={handleRenameVault}
          onRemoveVault={handleRemoveVault}
          onToggleMinimize={handleToggleMinimizeOnClose}
          onToggleAutoHidePassword={handleToggleAutoHidePassword}
          onChangeAutoHidePasswordSeconds={handleChangeAutoHidePasswordSeconds}
          onToggleFavicons={handleToggleFavicons}
          onToggleSync={handleToggleSync}
        />
        <SyncSetupModal
          open={showSyncSetup}
          mode="setup"
          loading={syncLoading}
          error={syncError}
          onCancel={() => {
            setShowSyncSetup(false)
            setSyncError(null)
            setSyncLoading(false)
          }}
          onConfirm={handleSyncSetupEnable}
          onSkip={handleSyncSetupSkip}
        />
        <SyncSetupModal
          open={showSyncEnable}
          mode="enable"
          loading={syncLoading}
          error={syncError}
          onCancel={() => {
            setShowSyncEnable(false)
            setSyncError(null)
            setSyncLoading(false)
          }}
          onConfirm={handleSyncEnable}
        />
        <SyncSourceModal
          open={showSyncSource}
          peerName={syncPeer?.name ?? null}
          peerAddress={syncPeer?.address ?? null}
          loading={syncLoading}
          error={syncError}
          onUseRemote={handleUseRemoteSource}
          onKeepLocal={handleKeepLocalSource}
        />
        <ToastHost toasts={toasts} onDismiss={removeToast} />
      </div>

    </React.Fragment>
  )
}
