import React, { useMemo, useState } from 'react'

type EntriesListProps = {
  entries: Array<{ id: string; url: string; username?: string }>
  error?: string | null
  visibleId?: string | null
  visiblePassword?: string | null
  autoHideSeconds?: number | null
  entryError?: string | null
  entryLoading?: boolean
  onNew?: () => void
  onView?: (id: string) => void
  onEdit?: (entry: { id: string; url: string; username?: string }) => void
  onRemove?: (id: string) => void
}

const Favicon = React.memo(function Favicon({ url }: { url: string }) {
  const [loaded, setLoaded] = useState(false)
  const [failed, setFailed] = useState(false)
  const faviconUrl = useMemo(() => {
    try {
      const origin = new URL(url).origin
      return `${origin}/favicon.ico`
    } catch (error) {
      return null
    }
  }, [url])

  if (!faviconUrl) {
    return (
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="text-gray-500"
      >
        <circle cx="12" cy="12" r="10"></circle>
        <path d="M2 12h20"></path>
        <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path>
      </svg>
    )
  }

  return (
    <>
      {!loaded && (
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="text-gray-500"
        >
          <circle cx="12" cy="12" r="10"></circle>
          <path d="M2 12h20"></path>
          <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path>
        </svg>
      )}
      {!failed && (
        <img
          src={faviconUrl}
          alt=""
          className={`w-4 h-4 ${loaded ? '' : 'hidden'}`}
          onLoad={() => setLoaded(true)}
          onError={() => {
            setFailed(true)
            setLoaded(false)
          }}
        />
      )}
    </>
  )
})

export default function EntriesList({
  entries,
  error,
  visibleId,
  visiblePassword,
  autoHideSeconds,
  entryError,
  entryLoading,
  onNew,
  onView,
  onEdit,
  onRemove,
}: EntriesListProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const filteredEntries = useMemo(() => {
    const query = searchQuery.trim().toLowerCase()
    if (!query) return entries
    return entries.filter((entry) => entry.url.toLowerCase().includes(query))
  }, [entries, searchQuery])
  return (
    <div className="w-full max-w-4xl px-6 flex flex-col min-h-[70vh] max-h-[70vh]">
      <div className="flex flex-col gap-4 mb-6 shrink-0 md:flex-row md:items-center md:justify-between">
        <div>
          <h2 className="text-2xl font-light tracking-[0.2em] text-white">
            VAULT ENTRIES
          </h2>
          <p className="text-[11px] text-gray-500 tracking-[0.2em] uppercase mt-2">
            {searchQuery.trim()
              ? `${filteredEntries.length} / ${entries.length} stored item${entries.length === 1 ? '' : 's'}`
              : `${entries.length} stored item${entries.length === 1 ? '' : 's'}`}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="relative min-w-0">
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-600"
            >
              <circle cx="11" cy="11" r="8"></circle>
              <path d="m21 21-4.3-4.3"></path>
            </svg>
            <input
              type="search"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search URL"
              className="h-9 w-56 rounded-full border border-white/10 bg-white/5 pl-9 pr-4 text-[11px] tracking-[0.2em] uppercase text-gray-200 placeholder:text-gray-600 focus:outline-none focus:ring-1 focus:ring-white/30"
            />
          </div>
          <button
            onClick={onNew}
            className="text-[11px] tracking-[0.2em] uppercase text-gray-400 hover:text-white transition-colors"
          >
            New Entry
          </button>
        </div>
      </div>

      <div className="min-h-0 overflow-y-auto pr-2">
        {error ? (
          <div className="border border-red-400/30 rounded-xl p-8 text-center bg-red-500/10">
            <p className="text-sm text-red-200 tracking-wide">
              {error}
            </p>
          </div>
        ) : entries.length === 0 ? (
          <div className="border border-white/10 rounded-xl p-8 text-center bg-white/5">
            <p className="text-sm text-gray-400 tracking-wide">
              No entries yet. Add your first password.
            </p>
          </div>
        ) : filteredEntries.length === 0 ? (
          <div className="border border-white/10 rounded-xl p-8 text-center bg-white/5">
            <p className="text-sm text-gray-400 tracking-wide">
              No results for that URL.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {filteredEntries.map((entry) => (
              <div
                key={entry.id}
                className="border border-white/10 rounded-lg px-4 py-3 grid grid-cols-[1fr_150px_160px] items-center gap-4 bg-white/5 hover:bg-white/10 transition-colors"
              >
                <div className="min-w-0 flex items-center gap-3">
                  <div className="flex items-center justify-center w-8 h-8 rounded-full bg-white/5 border border-white/10 overflow-hidden shrink-0">
                    <Favicon url={entry.url} />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm text-gray-200 font-mono truncate">
                      {entry.url}
                    </div>
                    {entry.username && (
                      <div className="text-xs text-gray-500 font-mono truncate">
                        {entry.username}
                      </div>
                    )}
                  </div>
                </div>
                <div
                  className={`relative group text-xs font-mono whitespace-nowrap flex items-center justify-center gap-2 ${visibleId === entry.id && visiblePassword && !entryLoading && !entryError
                    ? 'text-gray-500 cursor-pointer'
                    : 'text-gray-500'
                    }`}
                  onClick={() => {
                    if (visibleId === entry.id && visiblePassword && !entryLoading && !entryError) {
                      window.ipc.send('clipboard-write', visiblePassword)
                      setCopiedId(entry.id)
                      window.setTimeout(() => setCopiedId((prev) => (prev === entry.id ? null : prev)), 1500)
                    }
                  }}
                >
                  {visibleId === entry.id ? (
                    entryLoading ? 'Loading...' : entryError ? `Error: ${entryError}` : visiblePassword || '*****'
                  ) : (
                    '*****'
                  )}
                  {visibleId === entry.id && visiblePassword && !entryLoading && !entryError && autoHideSeconds && (
                    <span className="text-[9px] tracking-[0.25em] uppercase text-gray-600">
                      {autoHideSeconds}s
                    </span>
                  )}
                  {visibleId === entry.id && visiblePassword && !entryLoading && !entryError && (
                    <span
                      className={`absolute -top-7 left-1/2 -translate-x-1/2 rounded-md border border-white/10 bg-black/80 px-2 py-1 text-[9px] tracking-[0.2em] uppercase text-gray-400 shadow-lg transition-opacity ${copiedId === entry.id ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                        }`}
                    >
                      {copiedId === entry.id ? 'Copié' : 'Clique pour copier'}
                    </span>
                  )}
                </div>
                <div className="flex items-center justify-end gap-3">
                  <button
                    onClick={() => onView?.(entry.id)}
                    className="p-2 text-gray-400 hover:text-white transition-colors"
                    title="Toggle password"
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7z"></path>
                      <circle cx="12" cy="12" r="3"></circle>
                    </svg>
                  </button>
                  <button
                    onClick={() => onEdit?.(entry)}
                    className="text-[11px] tracking-[0.2em] uppercase text-gray-400 hover:text-white transition-colors"
                  >
                    Edit
                  </button>
                  <button
                    onClick={() => onRemove?.(entry.id)}
                    className="text-[11px] tracking-[0.2em] uppercase text-red-300 hover:text-red-200 transition-colors"
                  >
                    Delete
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
