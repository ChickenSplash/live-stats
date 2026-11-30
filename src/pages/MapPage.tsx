import { Notice } from '../components/Section'

// BlueMap's web app will be served at /map/ and shown here in an iframe.
export function MapPage() {
  return (
    <Notice title="Map coming soon">
      A 3D map of the world, rendered by BlueMap, will live here.
    </Notice>
  )
}
