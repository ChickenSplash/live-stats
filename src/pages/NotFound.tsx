import { Link } from 'react-router'
import { Notice } from '../components/Section'

export function NotFound({ what = 'page' }: { what?: string }) {
  return (
    <Notice title={`No such ${what}`}>
      Nothing lives at this address. <Link to="/" className="text-grass hover:underline">Back to the overview</Link>
    </Notice>
  )
}
