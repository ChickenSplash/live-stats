import { useState, type FormEvent } from 'react'
import { Head } from '../components/Head'
import { Icon } from '../components/Icon'
import { ItemPictures } from '../components/ItemPictures'
import { PageTitle } from '../components/Section'
import { SoundToggle } from '../components/SoundToggle'
import { useChatActions, useMe } from '../lib/chat'
import { modIcon, useMods } from '../lib/mods'
import { FIELDS, useSaveSettings, useSite, type ClientMod, type SiteSettings, type TextSettings } from '../lib/site'

/**
 * Settings. Everyone gets who they're signed in as and this browser's own (the click sound). The
 * site's settings (what it calls itself, the mods lists) are for the server's operators: they sign
 * in as for the chat (/web in game), and the server checks they're an operator every time they save.
 */
export function SettingsPage() {
  return (
    <PageTitle title="Settings">
      <div className="flex flex-col gap-4">
        <Account />
        <section aria-labelledby="browser-settings" className="panel flex flex-col gap-3 p-5">
          <div>
            <h2 id="browser-settings" className="pixel text-xl font-medium">
              This browser
            </h2>
            <p className="text-sm text-dim">Only for you, on this device.</p>
          </div>
          <SoundToggle />
        </section>
        <ServerSettings />
      </div>
    </PageTitle>
  )
}

/** Who this browser is signed in as (for the chat, and the site's settings), and signing out; or how to sign in. */
function Account() {
  const { data: me, isPending } = useMe()
  const { signOut } = useChatActions()
  const player = me?.player
  return (
    <section aria-labelledby="account" className="panel flex flex-col gap-3 p-5">
      <div>
        <h2 id="account" className="pixel text-xl font-medium">
          Account
        </h2>
        <p className="text-sm text-dim">Signing in lets you write in the chat. Operators also get the site’s settings below.</p>
      </div>
      {isPending ? (
        <p className="text-sm text-faint">Loading…</p>
      ) : player ? (
        <div className="flex items-center justify-between gap-4">
          <span className="flex min-w-0 items-center gap-3">
            <Head player={player} className="size-10" />
            <span className="min-w-0">
              <span className="block text-xs text-faint">Signed in as</span>
              <span className="pixel block truncate">{player.name}</span>
            </span>
            {me.admin && (
              <span className="pixel shrink-0 border border-grass-dim px-1.5 text-[10px] text-grass uppercase">Operator</span>
            )}
          </span>
          <button
            type="button"
            onClick={() => signOut.mutate()}
            disabled={signOut.isPending}
            className="tab h-10 shrink-0 px-4 disabled:opacity-50"
          >
            Sign out
          </button>
        </div>
      ) : (
        <div className="flex items-center gap-3">
          <span className="pixel grid size-10 shrink-0 place-items-center border-2 border-edge bg-ground text-faint" aria-hidden>
            ?
          </span>
          <p className="text-sm text-dim">
            Not signed in. Type <kbd className="pixel text-ink">/web</kbd> in game and open the link it gives you.
          </p>
        </div>
      )}
      {signOut.isError && (
        <p role="alert" className="text-sm text-redstone">
          {signOut.error.message}
        </p>
      )}
    </section>
  )
}

/** The site's own settings, for operators; nothing for anyone else (Account says how to sign in). */
function ServerSettings() {
  const { data: me, isPending } = useMe()
  const { data: site } = useSite()

  let notice
  if (isPending || !site) notice = 'Loading…'
  else if (site.mirror) notice = 'The server is offline. Its operators can change the site’s settings while it’s running.'
  else if (!me?.admin) return null
  if (notice) {
    return (
      <section aria-label="Server settings" className="panel p-5">
        <p className="text-sm text-dim">{notice}</p>
      </section>
    )
  }
  return (
    <>
      <ItemPictures />
      <SettingsForm site={site!} />
    </>
  )
}

const INPUT =
  'h-10 w-full border-2 border-edge bg-ground px-3 text-sm transition-colors outline-none placeholder:text-faint hover:border-edge-hi focus:border-grass'

/** Only what the operator can change, not whether there's a map and the like. */
function editable(site: SiteSettings): SiteSettings {
  return {
    ...(Object.fromEntries(FIELDS.map(({ key }) => [key, site[key]])) as TextSettings),
    needed: [...(site.needed ?? [])],
    clientMods: (site.clientMods ?? []).map((mod) => ({ ...mod })),
  }
}

function SettingsForm({ site }: { site: SiteSettings }) {
  const save = useSaveSettings()
  const { data: mods } = useMods()
  const [values, setValues] = useState(() => editable(site))
  const [saved, setSaved] = useState(false)

  const changed = JSON.stringify(values) !== JSON.stringify(editable(site))
  const change = (next: SiteSettings) => {
    setValues(next)
    setSaved(false)
    save.reset()
  }
  const setMod = (i: number, field: keyof ClientMod, value: string) =>
    change({ ...values, clientMods: values.clientMods.map((mod, j) => (j === i ? { ...mod, [field]: value } : mod)) })
  const submit = (event: FormEvent) => {
    event.preventDefault()
    save.mutate(values, {
      onSuccess: (stored) => {
        setValues(editable(stored))
        setSaved(true)
      },
    })
  }

  return (
      <form onSubmit={submit} className="flex flex-col gap-4">
        <fieldset className="panel flex flex-col gap-4 p-5">
          <legend className="sr-only">The site</legend>
          <div>
            <h2 className="pixel text-xl font-medium">The site</h2>
            <p className="text-sm text-dim">
              What it calls itself. Saved with the rest of this page in the server’s{' '}
              <code className="text-ink">config/live-stats/site.json</code>, which can also be edited by hand.
            </p>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {FIELDS.map(({ key, label, hint, max }) => (
              <label key={key} className="flex flex-col gap-1">
                <span className="text-sm font-medium">{label}</span>
                <input
                  aria-label={label}
                  aria-describedby={`${key}-hint`}
                  value={values[key]}
                  maxLength={max}
                  onChange={(event) => change({ ...values, [key]: event.target.value })}
                  className={INPUT}
                />
                <span id={`${key}-hint`} className="text-xs text-faint">
                  {hint}
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset className="panel flex flex-col gap-4 p-5">
          <legend className="sr-only">Mods players need</legend>
          <div>
            <h2 className="pixel text-xl font-medium">Mods players need</h2>
            <p className="text-sm text-dim">
              Which of the server’s mods players should install in their own game too. The Mods page marks them. A mod’s own files
              can’t say this reliably, so it’s up to you.
            </p>
          </div>
          {!mods?.length ? (
            <p className="text-sm text-faint">{mods ? 'The server hasn’t listed its mods.' : 'Loading the server’s mods…'}</p>
          ) : (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {mods.map((mod) => (
                <label
                  key={mod.id}
                  className="flex cursor-pointer items-center gap-3 border-2 border-edge bg-ground px-3 py-2 transition-colors hover:border-edge-hi has-checked:border-grass-dim"
                >
                  <input
                    type="checkbox"
                    checked={values.needed.includes(mod.id)}
                    onChange={(event) =>
                      change({
                        ...values,
                        needed: event.target.checked ? [...values.needed, mod.id] : values.needed.filter((id) => id !== mod.id),
                      })
                    }
                    className="shrink-0"
                  />
                  <Icon src={modIcon(mod)} className="size-7" />
                  <span className="min-w-0 truncate text-sm">{mod.name}</span>
                </label>
              ))}
            </div>
          )}
        </fieldset>

        <fieldset className="panel flex flex-col gap-4 p-5">
          <legend className="sr-only">Recommended for players</legend>
          <div>
            <h2 className="pixel text-xl font-medium">Recommended for players</h2>
            <p className="text-sm text-dim">
              Mods the server doesn’t run but players might like in their own game (performance, minimaps, shaders). Shown on the Mods
              page.
            </p>
          </div>
          {values.clientMods.length > 0 && (
            <ul className="flex flex-col gap-3">
              {values.clientMods.map((mod, i) => (
                <li
                  key={i}
                  className="grid grid-cols-1 gap-2 border-2 border-edge bg-ground/40 p-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,2fr)_auto] md:border-0 md:bg-transparent md:p-0"
                >
                  <input
                    aria-label={`Recommended mod ${i + 1}: name`}
                    placeholder="Name, such as Sodium"
                    value={mod.name}
                    maxLength={60}
                    onChange={(event) => setMod(i, 'name', event.target.value)}
                    className={INPUT}
                  />
                  <input
                    aria-label={`Recommended mod ${i + 1}: link`}
                    placeholder="https://modrinth.com/mod/…"
                    value={mod.url}
                    maxLength={200}
                    inputMode="url"
                    onChange={(event) => setMod(i, 'url', event.target.value)}
                    className={INPUT}
                  />
                  <input
                    aria-label={`Recommended mod ${i + 1}: note`}
                    placeholder="Why, in a few words (optional)"
                    value={mod.note}
                    maxLength={200}
                    onChange={(event) => setMod(i, 'note', event.target.value)}
                    className={INPUT}
                  />
                  <button
                    type="button"
                    onClick={() => change({ ...values, clientMods: values.clientMods.filter((_, j) => j !== i) })}
                    aria-label={`Remove recommended mod ${i + 1}${mod.name ? ` (${mod.name})` : ''}`}
                    className="tab h-10 px-3 text-sm"
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
          {values.clientMods.length < MOST_CLIENT_MODS && (
            <button
              type="button"
              onClick={() => change({ ...values, clientMods: [...values.clientMods, { name: '', url: '', note: '' }] })}
              className="tab h-10 self-start px-4 text-sm"
            >
              Add a mod
            </button>
          )}
        </fieldset>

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
  )
}

/** As many as the server keeps (Settings.java). */
const MOST_CLIENT_MODS = 30
