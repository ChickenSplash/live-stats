// BlueMap's own web app, served by nginx at /map/ (note the slash: /map is this page).
export function MapPage() {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="pixel text-3xl font-bold">Map</h1>
        <a href="/map/" target="_blank" className="text-sm text-grass hover:underline">
          Open full screen
        </a>
      </div>
      <iframe
        src="/map/"
        title="3D map of the world"
        allow="fullscreen"
        className="panel h-[calc(100dvh-14rem)] min-h-96 w-full"
      />
    </div>
  )
}
