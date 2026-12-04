import { useState } from 'react'
import { PlayerGrid } from '../components/PlayerCard'
import { Notice, PageTitle } from '../components/Section'
import type { Stats } from '../lib/data'

/** Everyone who has ever played, most played first. */
export function Players({ stats }: { stats: Stats }) {
  const [filter, setFilter] = useState('')
  const shown = stats.players.filter((player) => player.name.toLowerCase().includes(filter.trim().toLowerCase()))
  return (
    <>
      <PageTitle
        title="Players"
        aside={
          <label>
            <span className="sr-only">Search players</span>
            <input
              type="search"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder={`Search ${stats.players.length} players`}
              className="w-full border-2 border-edge bg-ground px-2.5 py-1.5 text-sm placeholder:text-faint focus:border-grass focus:outline-none sm:w-64"
            />
          </label>
        }
      />
      {shown.length === 0 ? <Notice title="No match" /> : <PlayerGrid players={shown} />}
    </>
  )
}
