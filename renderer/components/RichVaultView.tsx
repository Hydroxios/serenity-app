import React, { useEffect, useRef, useState } from 'react'
import Icon from './Icon'

export type RichSection = 'notes' | 'cards' | 'identities' | 'attachments'

export type CustomFieldItem = {
  id: string
  label: string
  value: string
  hidden?: boolean
}

export type NoteSummary = {
  id: string
  title: string
  folder?: string
  tags?: string[]
  favorite?: boolean
  fieldCount: number
  createdAt: number
  updatedAt: number
}

export type NoteDetail = NoteSummary & {
  content: string
  fields?: CustomFieldItem[]
}

export type CardSummary = {
  id: string
  label: string
  holder?: string
  last4: string
  brand: string
  expMonth?: string
  expYear?: string
  folder?: string
  tags?: string[]
  favorite?: boolean
  createdAt: number
  updatedAt: number
}

export type CardDetail = CardSummary & {
  number: string
  cvv?: string
  notes?: string
}

export type IdentitySummary = {
  id: string
  label: string
  firstName?: string
  lastName?: string
  email?: string
  phone?: string
  company?: string
  hasIdNumber: boolean
  folder?: string
  tags?: string[]
  favorite?: boolean
  createdAt: number
  updatedAt: number
}

export type IdentityDetail = IdentitySummary & {
  address?: string
  city?: string
  postalCode?: string
  country?: string
  idNumber?: string
  notes?: string
}

export type AttachmentSummary = {
  id: string
  name: string
  mimeType: string
  size: number
  sha256: string
  folder?: string
  tags?: string[]
  createdAt: number
}

type RichVaultViewProps = {
  section: RichSection
  notes: NoteSummary[]
  cards: CardSummary[]
  identities: IdentitySummary[]
  attachments: AttachmentSummary[]
  openPalette: () => void
  notify: (message: string, tone?: 'info' | 'success' | 'error') => void
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`
  return `${(bytes / (1024 * 1024)).toFixed(2)} Mo`
}

function formatCardNumber(num: string): string {
  return num.replace(/\D/g, '').replace(/(.{4})/g, '$1 ').trim()
}

export default function RichVaultView({
  section,
  notes,
  cards,
  identities,
  attachments,
  openPalette,
  notify,
}: RichVaultViewProps) {
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = useState('')
  const [noteDetail, setNoteDetail] = useState<NoteDetail | null>(null)
  const [cardDetail, setCardDetail] = useState<CardDetail | null>(null)
  const [identityDetail, setIdentityDetail] = useState<IdentityDetail | null>(null)
  const [revealedKeys, setRevealedKeys] = useState<Record<string, boolean>>({})
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const copyTimer = useRef<number | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  // Modal state
  const [modalOpen, setModalOpen] = useState(false)
  const [modalMode, setModalMode] = useState<'add' | 'edit'>('add')
  const [saving, setSaving] = useState(false)
  const [modalError, setModalError] = useState<string | null>(null)

  // Note form
  const [nId, setNId] = useState('')
  const [nTitle, setNTitle] = useState('')
  const [nContent, setNContent] = useState('')
  const [nFolder, setNFolder] = useState('')
  const [nTags, setNTags] = useState('')
  const [nFields, setNFields] = useState<CustomFieldItem[]>([])

  // Card form
  const [cId, setCId] = useState('')
  const [cLabel, setCLabel] = useState('')
  const [cHolder, setCHolder] = useState('')
  const [cNumber, setCNumber] = useState('')
  const [cExpMonth, setCExpMonth] = useState('')
  const [cExpYear, setCExpYear] = useState('')
  const [cCvv, setCCvv] = useState('')
  const [cFolder, setCFolder] = useState('')
  const [cTags, setCTags] = useState('')
  const [cNotes, setCNotes] = useState('')

  // Identity form
  const [iId, setIId] = useState('')
  const [iLabel, setILabel] = useState('')
  const [iFirstName, setIFirstName] = useState('')
  const [iLastName, setILastName] = useState('')
  const [iEmail, setIEmail] = useState('')
  const [iPhone, setIPhone] = useState('')
  const [iCompany, setICompany] = useState('')
  const [iAddress, setIAddress] = useState('')
  const [iPostalCode, setIPostalCode] = useState('')
  const [iCity, setICity] = useState('')
  const [iCountry, setICountry] = useState('')
  const [iIdNumber, setIIdNumber] = useState('')
  const [iNotes, setINotes] = useState('')

  useEffect(() => {
    setQuery('')
    setSelectedId('')
    setConfirmDelete(false)
    setRevealedKeys({})
    setModalOpen(false)
  }, [section])

  const q = query.trim().toLowerCase()
  const filteredNotes = notes
    .filter((n) => !q || [n.title, n.folder, ...(n.tags ?? [])].some((f) => f?.toLowerCase().includes(q)))
    .sort((a, b) => a.title.localeCompare(b.title, 'fr'))
  const filteredCards = cards
    .filter((c) => !q || [c.label, c.holder, c.brand, c.last4, c.folder, ...(c.tags ?? [])].some((f) => f?.toLowerCase().includes(q)))
    .sort((a, b) => a.label.localeCompare(b.label, 'fr'))
  const filteredIdentities = identities
    .filter((i) => !q || [i.label, i.firstName, i.lastName, i.email, i.company, i.folder, ...(i.tags ?? [])].some((f) => f?.toLowerCase().includes(q)))
    .sort((a, b) => a.label.localeCompare(b.label, 'fr'))
  const filteredAttachments = attachments
    .filter((a) => !q || [a.name, a.mimeType, a.folder, ...(a.tags ?? [])].some((f) => f?.toLowerCase().includes(q)))
    .sort((a, b) => a.name.localeCompare(b.name, 'fr'))

  const activeNote = filteredNotes.find((n) => n.id === selectedId) || filteredNotes[0] || null
  const activeCard = filteredCards.find((c) => c.id === selectedId) || filteredCards[0] || null
  const activeIdentity = filteredIdentities.find((i) => i.id === selectedId) || filteredIdentities[0] || null
  const activeAttachment = filteredAttachments.find((a) => a.id === selectedId) || filteredAttachments[0] || null

  const activeId = section === 'notes' ? activeNote?.id : section === 'cards' ? activeCard?.id : section === 'identities' ? activeIdentity?.id : activeAttachment?.id

  useEffect(() => {
    setConfirmDelete(false)
    setRevealedKeys({})
    setCopiedKey(null)
    if (section === 'notes' && activeNote) {
      setNoteDetail(null)
      window.ipc.send('note-get', activeNote.id)
    } else if (section === 'cards' && activeCard) {
      setCardDetail(null)
      window.ipc.send('card-get', activeCard.id)
    } else if (section === 'identities' && activeIdentity) {
      setIdentityDetail(null)
      window.ipc.send('identity-get', activeIdentity.id)
    }
  }, [section, activeId, notes, cards, identities])

  useEffect(() => {
    const offs = [
      window.ipc.on('note-detail-result', (d: unknown) => setNoteDetail(d as NoteDetail)),
      window.ipc.on('card-detail-result', (d: unknown) => setCardDetail(d as CardDetail)),
      window.ipc.on('identity-detail-result', (d: unknown) => setIdentityDetail(d as IdentityDetail)),
      window.ipc.on('note-save-result', (res: unknown) => {
        setSaving(false)
        setModalOpen(false)
        const data = res as { id?: string; mode?: string }
        if (data?.id) setSelectedId(data.id)
        notify(data?.mode === 'edit' ? 'Note mise à jour' : 'Note enregistrée')
      }),
      window.ipc.on('card-save-result', (res: unknown) => {
        setSaving(false)
        setModalOpen(false)
        const data = res as { id?: string; mode?: string }
        if (data?.id) setSelectedId(data.id)
        notify(data?.mode === 'edit' ? 'Carte mise à jour' : 'Carte enregistrée')
      }),
      window.ipc.on('identity-save-result', (res: unknown) => {
        setSaving(false)
        setModalOpen(false)
        const data = res as { id?: string; mode?: string }
        if (data?.id) setSelectedId(data.id)
        notify(data?.mode === 'edit' ? 'Identité mise à jour' : 'Identité enregistrée')
      }),
      window.ipc.on('note-save-error', (m: unknown) => { setSaving(false); setModalError(String(m)) }),
      window.ipc.on('card-save-error', (m: unknown) => { setSaving(false); setModalError(String(m)) }),
      window.ipc.on('identity-save-error', (m: unknown) => { setSaving(false); setModalError(String(m)) }),
      window.ipc.on('note-remove-result', () => { setConfirmDelete(false); notify('Note supprimée') }),
      window.ipc.on('card-remove-result', () => { setConfirmDelete(false); notify('Carte supprimée') }),
      window.ipc.on('identity-remove-result', () => { setConfirmDelete(false); notify('Identité supprimée') }),
      window.ipc.on('attachment-add-result', (id: unknown) => { if (typeof id === 'string') setSelectedId(id); notify('Pièce jointe chiffrée ajoutée') }),
      window.ipc.on('attachment-export-result', (name: unknown) => notify(`Fichier exporté : ${String(name)}`)),
      window.ipc.on('attachment-remove-result', () => { setConfirmDelete(false); notify('Pièce jointe supprimée') }),
      window.ipc.on('attachment-error', (m: unknown) => notify(String(m), 'error')),
    ]
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f' && !document.querySelector('[role="dialog"]')) {
        event.preventDefault()
        searchRef.current?.select()
      }
      if (event.key === 'Escape') {
        if (modalOpen) setModalOpen(false)
        else setConfirmDelete(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      offs.forEach((off) => off())
      window.removeEventListener('keydown', onKey)
    }
  }, [modalOpen, notify])

  useEffect(() => () => { if (copyTimer.current) window.clearTimeout(copyTimer.current) }, [])

  const copyValue = (text: string, key: string) => {
    window.ipc.send('clipboard-write', text)
    setCopiedKey(key)
    if (copyTimer.current) window.clearTimeout(copyTimer.current)
    copyTimer.current = window.setTimeout(() => setCopiedKey(null), 1400)
    notify('Copié dans le presse-papiers sécurisé')
  }

  const toggleReveal = (key: string) => {
    setRevealedKeys((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  const openAdd = () => {
    if (section === 'attachments') {
      window.ipc.send('attachment-add', {})
      return
    }
    setModalMode('add')
    setModalError(null)
    setSaving(false)
    if (section === 'notes') {
      setNId(''); setNTitle(''); setNContent(''); setNFolder(''); setNTags(''); setNFields([])
    } else if (section === 'cards') {
      setCId(''); setCLabel(''); setCHolder(''); setCNumber(''); setCExpMonth(''); setCExpYear(''); setCCvv(''); setCFolder(''); setCTags(''); setCNotes('')
    } else if (section === 'identities') {
      setIId(''); setILabel(''); setIFirstName(''); setILastName(''); setIEmail(''); setIPhone(''); setICompany(''); setIAddress(''); setIPostalCode(''); setICity(''); setICountry(''); setIIdNumber(''); setINotes('')
    }
    setModalOpen(true)
  }

  const openEdit = () => {
    setModalMode('edit')
    setModalError(null)
    setSaving(false)
    if (section === 'notes' && noteDetail) {
      setNId(noteDetail.id); setNTitle(noteDetail.title); setNContent(noteDetail.content); setNFolder(noteDetail.folder || ''); setNTags((noteDetail.tags ?? []).join(', ')); setNFields(noteDetail.fields ?? [])
      setModalOpen(true)
    } else if (section === 'cards' && cardDetail) {
      setCId(cardDetail.id); setCLabel(cardDetail.label); setCHolder(cardDetail.holder || ''); setCNumber(formatCardNumber(cardDetail.number)); setCExpMonth(cardDetail.expMonth || ''); setCExpYear(cardDetail.expYear || ''); setCCvv(cardDetail.cvv || ''); setCFolder(cardDetail.folder || ''); setCTags((cardDetail.tags ?? []).join(', ')); setCNotes(cardDetail.notes || '')
      setModalOpen(true)
    } else if (section === 'identities' && identityDetail) {
      setIId(identityDetail.id); setILabel(identityDetail.label); setIFirstName(identityDetail.firstName || ''); setILastName(identityDetail.lastName || ''); setIEmail(identityDetail.email || ''); setIPhone(identityDetail.phone || ''); setICompany(identityDetail.company || ''); setIAddress(identityDetail.address || ''); setIPostalCode(identityDetail.postalCode || ''); setICity(identityDetail.city || ''); setICountry(identityDetail.country || ''); setIIdNumber(identityDetail.idNumber || ''); setINotes(identityDetail.notes || '')
      setModalOpen(true)
    }
  }

  const submitForm = (e: React.FormEvent) => {
    e.preventDefault()
    if (saving) return
    setSaving(true)
    setModalError(null)
    if (section === 'notes') {
      window.ipc.send('note-save', {
        id: modalMode === 'edit' ? nId : undefined,
        title: nTitle,
        content: nContent,
        folder: nFolder,
        tags: nTags.split(','),
        fields: nFields,
      })
    } else if (section === 'cards') {
      window.ipc.send('card-save', {
        id: modalMode === 'edit' ? cId : undefined,
        label: cLabel,
        holder: cHolder,
        number: cNumber,
        expMonth: cExpMonth,
        expYear: cExpYear,
        cvv: cCvv,
        folder: cFolder,
        tags: cTags.split(','),
        notes: cNotes,
      })
    } else if (section === 'identities') {
      window.ipc.send('identity-save', {
        id: modalMode === 'edit' ? iId : undefined,
        label: iLabel,
        firstName: iFirstName,
        lastName: iLastName,
        email: iEmail,
        phone: iPhone,
        company: iCompany,
        address: iAddress,
        postalCode: iPostalCode,
        city: iCity,
        country: iCountry,
        idNumber: iIdNumber,
        notes: iNotes,
      })
    }
  }

  const sectionMeta = {
    notes: { title: 'Notes sécurisées', icon: 'note' as const, add: 'Ajouter une note', empty: 'Aucune note sécurisée', desc: 'Codes de secours, clés API, licences ou notes chiffrées.' },
    cards: { title: 'Cartes bancaires', icon: 'card' as const, add: 'Ajouter une carte', empty: 'Aucune carte enregistrée', desc: 'Numéros, dates d’expiration et CVV masqués par défaut.' },
    identities: { title: 'Identités', icon: 'idcard' as const, add: 'Ajouter une identité', empty: 'Aucune identité enregistrée', desc: 'Coordonnées personnelles ou professionnelles et numéros officiels.' },
    attachments: { title: 'Pièces jointes', icon: 'paperclip' as const, add: 'Ajouter un fichier', empty: 'Aucune pièce jointe chiffrée', desc: 'Clés SSH, certificats, PDF de secours (2 Mo max par fichier).' },
  }[section]

  const count = section === 'notes' ? filteredNotes.length : section === 'cards' ? filteredCards.length : section === 'identities' ? filteredIdentities.length : filteredAttachments.length

  return (
    <main className="workspace">
      <div className="toolbar">
        <label className="searchbox">
          <Icon name="search" />
          <input
            type="search"
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label={`Rechercher dans ${sectionMeta.title}`}
            placeholder={`Rechercher dans ${sectionMeta.title.toLowerCase()}`}
          />
          {!query && <kbd>Ctrl F</kbd>}
        </label>
        <button className="secondary palette-toggle" title="Recherche universelle" onClick={openPalette}>Actions <kbd>Ctrl K</kbd></button>
        <button className="primary" onClick={openAdd}><Icon name="plus" />{sectionMeta.add}</button>
      </div>

      <div className="split">
        <section className="records">
          <header><h1>{sectionMeta.title} <span>{count}</span></h1></header>
          <div className="record-scroll">
            {section === 'notes' && filteredNotes.map((item, idx) => (
              <button key={item.id} className="record" style={{ animationDelay: `${Math.min(idx, 10) * 18}ms` }} aria-current={activeNote?.id === item.id} onClick={() => setSelectedId(item.id)}>
                <span className="site-mark"><Icon name="note" size={19} /></span>
                <span><b>{item.title}</b><small>{item.folder || (item.fieldCount ? `${item.fieldCount} champ(s)` : 'Note chiffrée')}</small></span>
              </button>
            ))}
            {section === 'cards' && filteredCards.map((item, idx) => (
              <button key={item.id} className="record" style={{ animationDelay: `${Math.min(idx, 10) * 18}ms` }} aria-current={activeCard?.id === item.id} onClick={() => setSelectedId(item.id)}>
                <span className="site-mark"><Icon name="card" size={19} /></span>
                <span><b>{item.label}</b><small>{item.brand} · •••• {item.last4}</small></span>
              </button>
            ))}
            {section === 'identities' && filteredIdentities.map((item, idx) => (
              <button key={item.id} className="record" style={{ animationDelay: `${Math.min(idx, 10) * 18}ms` }} aria-current={activeIdentity?.id === item.id} onClick={() => setSelectedId(item.id)}>
                <span className="site-mark"><Icon name="idcard" size={19} /></span>
                <span><b>{item.label}</b><small>{[item.firstName, item.lastName].filter(Boolean).join(' ') || item.email || item.company || 'Fiche identité'}</small></span>
              </button>
            ))}
            {section === 'attachments' && filteredAttachments.map((item, idx) => (
              <button key={item.id} className="record" style={{ animationDelay: `${Math.min(idx, 10) * 18}ms` }} aria-current={activeAttachment?.id === item.id} onClick={() => setSelectedId(item.id)}>
                <span className="site-mark"><Icon name="paperclip" size={19} /></span>
                <span><b>{item.name}</b><small>{formatBytes(item.size)}</small></span>
              </button>
            ))}
            {count === 0 && <p className="empty-list">{query ? 'Aucun résultat' : sectionMeta.empty}</p>}
          </div>
        </section>

        {activeId ? (
          <article className="detail" key={`${section}-${activeId}`}>
            {section === 'notes' && activeNote && (
              <>
                <div className="detail-heading">
                  <span className="site-mark"><Icon name="note" size={32} /></span>
                  <div><small>Note sécurisée</small><h2>{activeNote.title}</h2></div>
                  <button className="secondary" onClick={openEdit}><Icon name="edit" size={15} />Modifier</button>
                </div>
                {(activeNote.folder || activeNote.tags?.length) ? (
                  <div className="chips">
                    {activeNote.folder && <button type="button"><Icon name="folder" size={14} />{activeNote.folder}</button>}
                    {activeNote.tags?.map((t) => <button key={t} type="button">#{t}</button>)}
                  </div>
                ) : null}
                <div className="fields">
                  <div className="note-body-row">
                    <div>
                      <small>Contenu chiffré</small>
                      <pre className="note-content">{noteDetail ? (noteDetail.content || 'Vide') : 'Chargement…'}</pre>
                    </div>
                    {noteDetail?.content && (
                      <button className={copiedKey === 'note' ? 'tool copied' : 'tool'} title="Copier la note" onClick={() => copyValue(noteDetail.content, 'note')}>
                        <Icon name={copiedKey === 'note' ? 'tick' : 'copy'} />
                      </button>
                    )}
                  </div>
                  {noteDetail?.fields?.map((f) => {
                    const shown = !f.hidden || revealedKeys[f.id]
                    return (
                      <div key={f.id}>
                        <Icon name={f.hidden ? 'key' : 'note'} />
                        <div>
                          <small>{f.label}</small>
                          <p className={f.hidden ? (shown ? 'secret revealed' : 'secret') : ''}>{shown ? f.value : '••••••••••••'}</p>
                        </div>
                        {f.hidden && <button className="tool" onClick={() => toggleReveal(f.id)}><Icon name={shown ? 'hide' : 'eye'} /></button>}
                        {f.value && <button className={copiedKey === f.id ? 'tool copied' : 'tool'} onClick={() => copyValue(f.value, f.id)}><Icon name={copiedKey === f.id ? 'tick' : 'copy'} /></button>}
                      </div>
                    )
                  })}
                </div>
              </>
            )}

            {section === 'cards' && activeCard && (
              <>
                <div className="detail-heading">
                  <span className="site-mark"><Icon name="card" size={32} /></span>
                  <div><small>{activeCard.brand}</small><h2>{activeCard.label}</h2></div>
                  <button className="secondary" onClick={openEdit}><Icon name="edit" size={15} />Modifier</button>
                </div>
                <div className="fields">
                  <div>
                    <Icon name="card" />
                    <div>
                      <small>Numéro de carte</small>
                      <p className={revealedKeys.num ? 'secret revealed' : 'secret'}>
                        {revealedKeys.num && cardDetail ? formatCardNumber(cardDetail.number) : `•••• •••• •••• ${activeCard.last4}`}
                      </p>
                    </div>
                    <button className="tool" onClick={() => toggleReveal('num')}><Icon name={revealedKeys.num ? 'hide' : 'eye'} /></button>
                    {cardDetail && <button className={copiedKey === 'num' ? 'tool copied' : 'tool'} onClick={() => copyValue(cardDetail.number, 'num')}><Icon name={copiedKey === 'num' ? 'tick' : 'copy'} /></button>}
                  </div>
                  {activeCard.holder && (
                    <div>
                      <Icon name="user" />
                      <div><small>Titulaire</small><p>{activeCard.holder}</p></div>
                      <button className={copiedKey === 'holder' ? 'tool copied' : 'tool'} onClick={() => copyValue(activeCard.holder!, 'holder')}><Icon name={copiedKey === 'holder' ? 'tick' : 'copy'} /></button>
                    </div>
                  )}
                  {(activeCard.expMonth || activeCard.expYear) && (
                    <div>
                      <Icon name="clock" />
                      <div><small>Expiration</small><p>{[activeCard.expMonth, activeCard.expYear].filter(Boolean).join(' / ')}</p></div>
                      <button className={copiedKey === 'exp' ? 'tool copied' : 'tool'} onClick={() => copyValue([activeCard.expMonth, activeCard.expYear].filter(Boolean).join('/'), 'exp')}><Icon name={copiedKey === 'exp' ? 'tick' : 'copy'} /></button>
                    </div>
                  )}
                  {cardDetail?.cvv && (
                    <div>
                      <Icon name="lock" />
                      <div><small>Code CVV</small><p className={revealedKeys.cvv ? 'secret revealed' : 'secret'}>{revealedKeys.cvv ? cardDetail.cvv : '•••'}</p></div>
                      <button className="tool" onClick={() => toggleReveal('cvv')}><Icon name={revealedKeys.cvv ? 'hide' : 'eye'} /></button>
                      <button className={copiedKey === 'cvv' ? 'tool copied' : 'tool'} onClick={() => copyValue(cardDetail.cvv!, 'cvv')}><Icon name={copiedKey === 'cvv' ? 'tick' : 'copy'} /></button>
                    </div>
                  )}
                  {cardDetail?.notes && (
                    <div>
                      <Icon name="note" />
                      <div><small>Notes</small><p>{cardDetail.notes}</p></div>
                    </div>
                  )}
                </div>
              </>
            )}

            {section === 'identities' && activeIdentity && (
              <>
                <div className="detail-heading">
                  <span className="site-mark"><Icon name="idcard" size={32} /></span>
                  <div><small>Identité</small><h2>{activeIdentity.label}</h2></div>
                  <button className="secondary" onClick={openEdit}><Icon name="edit" size={15} />Modifier</button>
                </div>
                <div className="fields">
                  {([
                    ['Nom complet', [identityDetail?.firstName, identityDetail?.lastName].filter(Boolean).join(' '), 'name'],
                    ['E-mail', identityDetail?.email, 'email'],
                    ['Téléphone', identityDetail?.phone, 'phone'],
                    ['Entreprise', identityDetail?.company, 'company'],
                    ['Adresse', [identityDetail?.address, identityDetail?.postalCode, identityDetail?.city, identityDetail?.country].filter(Boolean).join(', '), 'addr'],
                  ] as [string, string | undefined, string][]).filter(([, v]) => Boolean(v)).map(([label, val, k]) => (
                    <div key={k}>
                      <Icon name="user" />
                      <div><small>{label}</small><p>{val}</p></div>
                      <button className={copiedKey === k ? 'tool copied' : 'tool'} onClick={() => copyValue(val!, k)}><Icon name={copiedKey === k ? 'tick' : 'copy'} /></button>
                    </div>
                  ))}
                  {identityDetail?.idNumber && (
                    <div>
                      <Icon name="shield" />
                      <div><small>Numéro d’identité</small><p className={revealedKeys.idNum ? 'secret revealed' : 'secret'}>{revealedKeys.idNum ? identityDetail.idNumber : '••••••••••••'}</p></div>
                      <button className="tool" onClick={() => toggleReveal('idNum')}><Icon name={revealedKeys.idNum ? 'hide' : 'eye'} /></button>
                      <button className={copiedKey === 'idNum' ? 'tool copied' : 'tool'} onClick={() => copyValue(identityDetail.idNumber!, 'idNum')}><Icon name={copiedKey === 'idNum' ? 'tick' : 'copy'} /></button>
                    </div>
                  )}
                  {identityDetail?.notes && (
                    <div><Icon name="note" /><div><small>Notes</small><p>{identityDetail.notes}</p></div></div>
                  )}
                </div>
              </>
            )}

            {section === 'attachments' && activeAttachment && (
              <>
                <div className="detail-heading">
                  <span className="site-mark"><Icon name="paperclip" size={32} /></span>
                  <div><small>Pièce jointe chiffrée</small><h2>{activeAttachment.name}</h2></div>
                  <button className="primary" onClick={() => window.ipc.send('attachment-export', activeAttachment.id)}>
                    <Icon name="download" size={15} />Exporter
                  </button>
                </div>
                <div className="fields">
                  <div><Icon name="paperclip" /><div><small>Taille</small><p>{formatBytes(activeAttachment.size)}</p></div></div>
                  <div><Icon name="note" /><div><small>Type MIME</small><p>{activeAttachment.mimeType}</p></div></div>
                  {activeAttachment.sha256 && (
                    <div>
                      <Icon name="shield" />
                      <div><small>Empreinte SHA-256</small><p className="secret">{activeAttachment.sha256}</p></div>
                      <button className={copiedKey === 'sha' ? 'tool copied' : 'tool'} onClick={() => copyValue(activeAttachment.sha256, 'sha')}><Icon name={copiedKey === 'sha' ? 'tick' : 'copy'} /></button>
                    </div>
                  )}
                </div>
              </>
            )}

            {confirmDelete ? (
              <div className="confirm-row">
                <span>Supprimer définitivement cet élément du coffre ?</span>
                <button className="secondary" onClick={() => setConfirmDelete(false)}>Annuler</button>
                <button
                  className="danger"
                  onClick={() => {
                    const ch = section === 'notes' ? 'note-remove' : section === 'cards' ? 'card-remove' : section === 'identities' ? 'identity-remove' : 'attachment-remove'
                    window.ipc.send(ch, activeId)
                  }}
                >Confirmer</button>
              </div>
            ) : (
              <button className="delete-action" onClick={() => setConfirmDelete(true)}>
                <Icon name="trash" size={15} />Supprimer
              </button>
            )}
          </article>
        ) : (
          <div className="empty">
            <Icon name={sectionMeta.icon} size={42} />
            <h2>{sectionMeta.empty}</h2>
            <p>{sectionMeta.desc}</p>
            <button className="primary" onClick={openAdd}><Icon name="plus" />{sectionMeta.add}</button>
          </div>
        )}
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center px-6">
          <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => setModalOpen(false)} />
          <form onSubmit={submitForm} role="dialog" aria-modal="true" className="dialog-surface relative w-full max-w-lg border border-white/10 rounded-2xl bg-black/90 px-6 py-5 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.9)]">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-light tracking-[0.2em] uppercase text-white">
                {modalMode === 'edit' ? `Modifier · ${sectionMeta.title}` : sectionMeta.add}
              </h3>
              <button type="button" onClick={() => setModalOpen(false)} aria-label="Fermer">✕</button>
            </div>

            <div className="mt-5 space-y-3">
              {section === 'notes' && <>
                <label className="rich-field">Titre<input autoFocus required value={nTitle} onChange={(e) => setNTitle(e.target.value)} placeholder="Codes de secours GitHub, clé API…" /></label>
                <label className="rich-field">Contenu chiffré<textarea rows={5} className="updater-pubkey" value={nContent} onChange={(e) => setNContent(e.target.value)} placeholder="Saisissez vos notes ou codes de secours…" /></label>
                <div className="organize">
                  <label>Dossier<input value={nFolder} onChange={(e) => setNFolder(e.target.value)} placeholder="Sans dossier" /></label>
                  <label>Tags<input value={nTags} onChange={(e) => setNTags(e.target.value)} placeholder="Secours, API" /></label>
                </div>
                <div className="custom-fields-box">
                  <div className="custom-fields-head">
                    <span>Champs personnalisés</span>
                    <button type="button" className="secondary" onClick={() => setNFields((p) => [...p, { id: String(Date.now() + Math.random()), label: '', value: '', hidden: false }])}>+ Champ</button>
                  </div>
                  {nFields.map((f, idx) => (
                    <div className="custom-field-row" key={f.id}>
                      <input placeholder="Nom" value={f.label} onChange={(e) => setNFields((p) => p.map((x, i) => i === idx ? { ...x, label: e.target.value } : x))} />
                      <input type={f.hidden ? 'password' : 'text'} placeholder="Valeur" value={f.value} onChange={(e) => setNFields((p) => p.map((x, i) => i === idx ? { ...x, value: e.target.value } : x))} />
                      <label className="custom-field-hide"><input type="checkbox" checked={Boolean(f.hidden)} onChange={(e) => setNFields((p) => p.map((x, i) => i === idx ? { ...x, hidden: e.target.checked } : x))} />Masqué</label>
                      <button type="button" className="tool" onClick={() => setNFields((p) => p.filter((_, i) => i !== idx))}>×</button>
                    </div>
                  ))}
                </div>
              </>}

              {section === 'cards' && <>
                <label className="rich-field">Nom de la carte<input autoFocus required value={cLabel} onChange={(e) => setCLabel(e.target.value)} placeholder="Visa Perso, Carte Pro…" /></label>
                <label className="rich-field">Titulaire<input value={cHolder} onChange={(e) => setCHolder(e.target.value)} placeholder="Nom sur la carte" /></label>
                <label className="rich-field">Numéro<input required value={cNumber} onChange={(e) => setCNumber(e.target.value)} placeholder="4000 1234 5678 9010" autoComplete="off" /></label>
                <div className="organize">
                  <label>Mois (MM)<input value={cExpMonth} maxLength={2} onChange={(e) => setCExpMonth(e.target.value)} placeholder="08" /></label>
                  <label>Année (AAAA)<input value={cExpYear} maxLength={4} onChange={(e) => setCExpYear(e.target.value)} placeholder="2029" /></label>
                </div>
                <div className="organize">
                  <label>CVV<input type="password" maxLength={4} value={cCvv} onChange={(e) => setCCvv(e.target.value)} placeholder="•••" autoComplete="off" /></label>
                  <label>Dossier<input value={cFolder} onChange={(e) => setCFolder(e.target.value)} placeholder="Banque" /></label>
                </div>
                <label className="rich-field">Notes<input value={cNotes} onChange={(e) => setCNotes(e.target.value)} placeholder="Plafond, banque, remarques…" /></label>
              </>}

              {section === 'identities' && <>
                <label className="rich-field">Libellé<input autoFocus required value={iLabel} onChange={(e) => setILabel(e.target.value)} placeholder="Identité personnelle, Société…" /></label>
                <div className="organize">
                  <label>Prénom<input value={iFirstName} onChange={(e) => setIFirstName(e.target.value)} /></label>
                  <label>Nom<input value={iLastName} onChange={(e) => setILastName(e.target.value)} /></label>
                </div>
                <div className="organize">
                  <label>E-mail<input type="email" value={iEmail} onChange={(e) => setIEmail(e.target.value)} /></label>
                  <label>Téléphone<input value={iPhone} onChange={(e) => setIPhone(e.target.value)} /></label>
                </div>
                <label className="rich-field">Adresse<input value={iAddress} onChange={(e) => setIAddress(e.target.value)} /></label>
                <div className="organize">
                  <label>Code postal<input value={iPostalCode} onChange={(e) => setIPostalCode(e.target.value)} /></label>
                  <label>Ville<input value={iCity} onChange={(e) => setICity(e.target.value)} /></label>
                </div>
                <div className="organize">
                  <label>Pays<input value={iCountry} onChange={(e) => setICountry(e.target.value)} /></label>
                  <label>Entreprise<input value={iCompany} onChange={(e) => setICompany(e.target.value)} /></label>
                </div>
                <label className="rich-field">Numéro d’identité (masqué)<input type="password" value={iIdNumber} onChange={(e) => setIIdNumber(e.target.value)} placeholder="CNI, passeport, NSS…" autoComplete="off" /></label>
                <label className="rich-field">Notes<input value={iNotes} onChange={(e) => setINotes(e.target.value)} /></label>
              </>}
            </div>

            {modalError && <p role="alert" className="mt-3">{modalError}</p>}

            <div className="mt-6 flex items-center justify-end gap-3">
              <button type="button" className="secondary" onClick={() => setModalOpen(false)}>Annuler</button>
              <button type="submit" className="primary" disabled={saving}>{saving ? 'Enregistrement…' : 'Enregistrer'}</button>
            </div>
          </form>
        </div>
      )}
    </main>
  )
}
