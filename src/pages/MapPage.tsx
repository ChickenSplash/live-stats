import { PageTitle } from '../components/Section'

// BlueMap's own web app, served by nginx at /map/ (note the slash: /map is this page).
export function MapPage() {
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
