import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { Notice, PageTitle } from '../components/Section'
import { useMe } from '../lib/chat'
import { FIELDS, useSaveSettings, useSite, type SiteSettings } from '../lib/site'

/**
 * What the site calls itself, for the server's operators to change. They sign in as for the chat
 * (/web in game); the server checks they're an operator every time they save.
 */
export function SettingsPage() {
  const { data: me, isPending } = useMe()
  const { data: site } = useSite()

  if (isPending || !site) return <Notice title="Loading…" />
  if (site.mirror) {
    return <Notice title="The server is offline">The settings can be changed while it’s running.</Notice>
  }
  if (!me?.player) {
    return (
      <Notice title="Sign in first">
        Type <kbd className="pixel text-ink">/web</kbd> in game and open the link it gives you, then come back here. Only the
        server’s operators can change the settings.
      </Notice>
    )
  }
  if (!me.admin) {
    return (
      <Notice title="Operators only">
        You’re signed in as {me.player.name}, who isn’t an operator on the server. <Link to="/" className="text-grass hover:underline">Back to the overview</Link>
      </Notice>
    )
  }
  return <SettingsForm site={site} />
}

function SettingsForm({ site }: { site: SiteSettings }) {
  const save = useSaveSettings()
  // Only the fields themselves, not whether there's a map and the like.
  const [values, setValues] = useState(() => Object.fromEntries(FIELDS.map(({ key }) => [key, site[key]])) as SiteSettings)
  const [saved, setSaved] = useState(false)

  const changed = FIELDS.some(({ key }) => values[key] !== site[key])
  const submit = (event: FormEvent) => {
    event.preventDefault()
    save.mutate(values, {
      onSuccess: (stored) => {
        setValues(stored)
        setSaved(true)
      },
    })
  }

  return (
    <PageTitle title="Settings">
      <form onSubmit={submit} className="panel flex max-w-2xl flex-col gap-4 p-5">
        <p className="text-sm text-dim">
          What the site calls itself. Saved in the server’s <code className="text-ink">config/live-stats/site.json</code>, which
          can also be edited by hand.
        </p>
        {FIELDS.map(({ key, label, hint, max }) => (
          <label key={key} className="flex flex-col gap-1">
            <span className="text-sm font-medium">{label}</span>
            <input
              aria-label={label}
              aria-describedby={`${key}-hint`}
              value={values[key]}
              maxLength={max}
              onChange={(event) => {
                setValues({ ...values, [key]: event.target.value })
                setSaved(false)
                save.reset()
              }}
              className="h-10 border-2 border-edge bg-ground px-3 text-sm transition-colors outline-none placeholder:text-faint hover:border-edge-hi focus:border-grass"
            />
            <span id={`${key}-hint`} className="text-xs text-faint">
              {hint}
            </span>
          </label>
        ))}
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" disabled={!changed || save.isPending} className="tab h-10 px-4 disabled:opacity-50">
            Save
          </button>
          {save.isError && (
            <span role="alert" className="text-sm text-redstone">
              {save.error.message}
            </span>
          )}
          {saved && !changed && <span className="text-sm text-grass">Saved</span>}
        </div>
      </form>
    </PageTitle>
  )
}
