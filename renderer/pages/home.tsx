import React, { useEffect, useState } from 'react'
import Head from 'next/head'
import WindowControls from '../components/WindowControls'
import VaultPicker from '../components/VaultPicker'
import MasterPrompt from '../components/MasterPrompt'
import EntriesList from '../components/EntriesList'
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
  const [animate, setAnimate] = useState(false)
  const [interactionState, setInteractionState] = useState<'intro' | 'picker' | 'master'>('intro')
  const [vaultPath, setVaultPath] = useState('')
  const [vaultError, setVaultError] = useState<string | null>(null)
  const [isExiting, setIsExiting] = useState(false)
  const [showClosePrompt, setShowClosePrompt] = useState(false)
  const [hasMasterSetup, setHasMasterSetup] = useState(false)
  const [needsMasterSetup, setNeedsMasterSetup] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [minimizeOnClose, setMinimizeOnClose] = useState(false)
  const [autoHidePasswordEnabled, setAutoHidePasswordEnabled] = useState(true)
  const [autoHidePasswordSeconds, setAutoHidePasswordSeconds] = useState(5)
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

  useEffect(() => {
    // Start animation shortly after mount
    const timer = setTimeout(() => {
      setAnimate(true)
    }, 800)
    return () => clearTimeout(timer)
  }, [])

  useEffect(() => {
    window.ipc.send('get-vault-path', null)
    const cleanupStored = window.ipc.on('vault-path-loaded', (payload: unknown) => {
      if (!payload || typeof payload !== 'object') {
        return
      }
      const { path, hasMaster } = payload as { path?: unknown; hasMaster?: unknown }
      if (typeof path === 'string' && path.trim()) {
        setVaultPath(path)
        setVaultError(null)
        setMasterError(null)
        setMasterVerified(false)
        setMasterPassword('')
        setMasterConfirm('')
        const hasMasterFlag = Boolean(hasMaster)
        setRequireMasterConfirm(!hasMasterFlag)
        setHasMasterSetup(hasMasterFlag)
        setNeedsMasterSetup(!hasMasterFlag)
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
        setVaultError(null)
      }
    })
    return () => {
      cleanupStored()
      cleanupMissing()
      cleanupInvalid()
      cleanup()
    }
  }, [])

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

  useEffect(() => {
    const cleanupVerified = window.ipc.on('master-password-verified', () => {
      // Any additional home-specific logic on verification if needed
    })
    return () => {
      cleanupVerified()
    }
  }, [])

  useEffect(() => {
    const cleanupSettings = window.ipc.on('settings-current', (payload: unknown) => {
      if (!payload || typeof payload !== 'object') return
      const { minimizeOnClose, autoHidePasswordEnabled, autoHidePasswordSeconds, syncEnabled, syncSetupDone } = payload as {
        minimizeOnClose?: unknown
        autoHidePasswordEnabled?: unknown
        autoHidePasswordSeconds?: unknown
        syncEnabled?: unknown
        syncSetupDone?: unknown
      }
      console.log('[Sync][settings-current]', payload)
      if (typeof minimizeOnClose === 'boolean') {
        setMinimizeOnClose(minimizeOnClose)
      }
      if (typeof autoHidePasswordEnabled === 'boolean') {
        setAutoHidePasswordEnabled(autoHidePasswordEnabled)
      }
      if (typeof autoHidePasswordSeconds === 'number') {
        setAutoHidePasswordSeconds(autoHidePasswordSeconds)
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
      console.log('[Sync][prompt] showing setup', { hasMasterSetup, masterVerified, syncSetupDone })
      setShowSyncSetup(true)
    } else if (!showSyncEnable) {
      console.log('[Sync][prompt] hiding setup', { hasMasterSetup, masterVerified, syncSetupDone })
      setShowSyncSetup(false)
    }
  }, [hasMasterSetup, masterVerified, syncSetupDone, showSyncEnable, syncEnabled])

  useEffect(() => {
    console.log('[Sync][init] subscribe')
    const cleanupEnabled = window.ipc.on('sync-enabled', (payload: unknown) => {
      console.log('[Sync][ipc] enabled')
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
      console.log('[Sync][ipc] disabled')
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
      console.log('[Sync][ipc] error', message)
      setSyncLoading(false)
      setSyncError(typeof message === 'string' ? message : 'Failed to enable sync.')
    })
    const cleanupStarted = window.ipc.on('sync-started', () => {
      console.log('[Sync][ipc] started')
      setSyncEnabled(true)
      if (!hasShownSyncToast) {
        pushToast('Synchronisation LAN activee', 'success')
        setHasShownSyncToast(true)
      }
    })
    const cleanupStopped = window.ipc.on('sync-stopped', () => {
      console.log('[Sync][ipc] stopped')
      setSyncEnabled(false)
      pushToast('Synchronisation LAN desactivee', 'info')
    })
    const cleanupStatus = window.ipc.on('sync-status', (payload: unknown) => {
      console.log('[Sync][ipc] status', payload)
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
      console.log('[Sync][ipc] peer-ready', payload)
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
      console.log('[Sync][ipc] setup-complete', payload)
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

  const handleOpenSettings = () => {
    window.ipc.send('settings-get', null)
    setShowSettings(true)
  }

  const handleCloseSettings = () => {
    setShowSettings(false)
  }

  const handleChangeVaultLocation = () => {
    window.ipc.send('save-vault-dialog', null)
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

  return (
    <React.Fragment>
      <Head>
        <title>Serenity</title>
      </Head>

      {/* Title Bar Area */}
      <div className="fixed top-0 left-0 w-full h-12 z-[120] flex items-center justify-between px-6 pointer-events-none" style={{ WebkitAppRegion: 'drag' } as any}>
        <div className="flex-1" />
        <div className="pointer-events-auto">
          <WindowControls className="animate-fade-in" />
        </div>
      </div>

      {/* Main Title - Animated from center to top-left */}
      <div
        className={`fixed z-[90] transition-all cubic-bezier(0.22, 1, 0.36, 1) pointer-events-none ${masterVerified
          ? 'top-[20px] left-6 translate-x-0 translate-y-0 duration-[1200ms]'
          : 'top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 duration-500'
          }`}
      >
        <div
          className={`flex flex-col items-center transition-all cubic-bezier(0.22, 1, 0.36, 1) ${masterVerified
            ? 'scale-[0.22] origin-top-left translate-y-0 duration-[1200ms]'
            : animate ? '-translate-y-20 scale-90 duration-500' : 'translate-y-0 scale-100 duration-500'
            }`}
        >
          <h1 className={`font-thin uppercase select-none text-transparent bg-clip-text bg-gradient-to-b from-white to-gray-400 transition-all duration-500 ${masterVerified
            ? 'text-5xl tracking-[0.3em] font-light'
            : 'text-7xl tracking-[0.5em]'
            }`}>
            SERENITY
          </h1>
          <div
            className={`h-[1px] bg-gradient-to-r from-transparent via-white/50 to-transparent w-32 mt-6 transition-all duration-1000 ${masterVerified ? 'opacity-0 scale-x-0' : animate ? 'opacity-100 scale-x-100 delay-500' : 'opacity-0 scale-x-0'
              }`}
          />
        </div>
      </div>

      <div className="min-h-screen bg-black text-white flex flex-col items-center justify-center relative overflow-hidden selection:bg-white selection:text-black">
        <div className={`absolute inset-0 transition-opacity duration-1000 ${masterVerified ? 'opacity-20' : 'opacity-100'}`}>
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,_var(--tw-gradient-stops))] from-gray-900/40 via-black to-black opacity-50" />
        </div>

        <div className={`z-10 flex flex-col items-center w-full max-w-2xl px-4 transition-opacity duration-700 ${masterVerified ? 'opacity-0 pointer-events-none' : 'opacity-100'} ${showSettings ? 'opacity-0 pointer-events-none' : ''}`}>
          <div
            className={`absolute bottom-1/4 w-full flex justify-center transition-all duration-1000 delay-[600ms] ${animate ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-8 pointer-events-none'
              }`}
          >
            {interactionState === 'intro' ? (
              <div
                onClick={() => setInteractionState('picker')}
                className="group relative px-10 py-3 bg-transparent overflow-hidden border border-white/20 rounded-full transition-all duration-300 hover:border-white/50 hover:bg-white/5 cursor-pointer"
              >
                <span className="relative text-xs font-medium tracking-[0.3em] uppercase text-gray-300 group-hover:text-white transition-colors">
                  Continuer
                </span>
              </div>
            ) : interactionState === 'picker' ? (
              <VaultPicker
                vaultPath={vaultPath}
                vaultError={vaultError}
                isExiting={isExiting}
                onBrowse={handleSelectVault}
                onContinue={handleCreateVault}
              />
            ) : (
              <MasterPrompt
                masterPassword={masterPassword}
                masterConfirm={masterConfirm}
                masterError={masterError}
                masterVerified={masterVerified}
                masterLoading={masterLoading}
                requireConfirm={requireMasterConfirm}
                onPasswordChange={setMasterPassword}
                onConfirmChange={setMasterConfirm}
                onSubmit={handleVerifyMaster}
              />
            )}
          </div>
        </div>

        <div
          className={`absolute inset-0 flex items-center justify-center transition-all pt-16 ${masterVerified
            ? 'opacity-100 translate-y-0 duration-[2000ms] delay-500'
            : 'opacity-0 translate-y-4 duration-300 delay-0 pointer-events-none'
            } ${showSettings ? 'opacity-0 pointer-events-none' : ''}`}
        >
          <EntriesList
            entries={entries}
            error={entriesError}
            visibleId={visibleId}
            visiblePassword={visiblePassword}
            entryError={entryError}
            entryLoading={entryLoading}
            autoHideSeconds={autoHideSeconds}
            onView={viewEntry}
            onRemove={removeEntry}
            onNew={entryModal.openAdd}
            onEdit={(entry) => entryModal.openEdit(entry)}
          />
        </div>

        {/* Relock Button */}
        <div
          className={`fixed bottom-8 right-8 z-[80] transition-all duration-700 ${masterVerified ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-4 pointer-events-none'
            } ${showSettings ? 'opacity-0 pointer-events-none' : ''}`}
        >
          <button
            onClick={relock}
            className="group flex items-center gap-3 px-2.5 py-2.5 bg-white/5 border border-white/10 rounded-full hover:bg-white/10 hover:border-white/20 transition-all duration-300"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="text-gray-500 group-hover:text-white transition-colors"
            >
              <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
              <path d="M7 11V7a5 5 0 0 1 10 0v4" />
            </svg>
          </button>
        </div>

        {/* Settings Button */}
        <div
          className={`fixed bottom-8 left-8 z-[80] transition-all duration-700 ${hasMasterSetup ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-4 pointer-events-none'
            } ${showSettings ? 'opacity-0 pointer-events-none' : ''}`}
        >
          <button
            onClick={handleOpenSettings}
            className="group flex items-center gap-3 px-2.5 py-2.5 bg-white/5 border border-white/10 rounded-full hover:bg-white/10 hover:border-white/20 transition-all duration-300"
            title="Settings"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="text-gray-500 group-hover:text-white transition-colors"
            >
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.5V21a2 2 0 0 1-4 0v-.09a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.87.34l-.06.06A2 2 0 0 1 3.3 17l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.5-1H2a2 2 0 0 1 0-4h.09a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.34-1.87l-.06-.06A2 2 0 0 1 6 3.3l.06.06a1.7 1.7 0 0 0 1.87.34H8a1.7 1.7 0 0 0 1-1.5V2a2 2 0 0 1 4 0v.09a1.7 1.7 0 0 0 1 1.5h.07a1.7 1.7 0 0 0 1.87-.34l.06-.06A2 2 0 0 1 20.7 6l-.06.06a1.7 1.7 0 0 0-.34 1.87V8a1.7 1.7 0 0 0 1.5 1H22a2 2 0 0 1 0 4h-.09a1.7 1.7 0 0 0-1.5 1z" />
            </svg>
          </button>
        </div>

        <NewEntryModal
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
          open={showSettings}
          onClose={handleCloseSettings}
          vaultPath={vaultPath}
          minimizeOnClose={minimizeOnClose}
          autoHidePasswordEnabled={autoHidePasswordEnabled}
          autoHidePasswordSeconds={autoHidePasswordSeconds}
          syncEnabled={syncEnabled}
          onChangeVault={handleChangeVaultLocation}
          onToggleMinimize={handleToggleMinimizeOnClose}
          onToggleAutoHidePassword={handleToggleAutoHidePassword}
          onChangeAutoHidePasswordSeconds={handleChangeAutoHidePasswordSeconds}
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
