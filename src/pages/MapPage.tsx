import { Notice, PageTitle } from '../components/Section'
import { useSite } from '../lib/site'

// BlueMap's own web app, which the site passes through at /map/ (note the slash: /map is this page).
export function MapPage() {
  const site = useSite().data
  if (site && !site.map) return <Notice title="No map">This server doesn’t have BlueMap.</Notice>
  return (
    <PageTitle
      title="Map"
      aside={
        <a href="/map/" target="_blank" className="text-sm text-grass hover:underline">
          Open full screen
        </a>
      }
    >
      <iframe
        src="/map/"
        title="3D map of the world"
        allow="fullscreen"
        className="panel h-[calc(100dvh-14rem)] min-h-96 w-full"
      />
    </PageTitle>
  )
}
