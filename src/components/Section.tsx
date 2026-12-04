import type { ReactNode } from 'react'

export function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-end justify-between gap-3">
        <h2 className="pixel text-xl font-medium">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  )
}

/** The top of a page: its title, anything that goes beside it, and anything under it (tabs). The same on every page. */
export function PageTitle({ title, aside, children }: { title: string; aside?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex min-h-10 flex-wrap items-end justify-between gap-3">
        <h1 className="pixel text-3xl font-bold">{title}</h1>
        {aside}
      </div>
      {children}
    </div>
  )
}

/** Loading, error and empty states share one look. */
export function Notice({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="panel flex flex-col items-center gap-2 px-6 py-14 text-center">
      <p className="pixel text-lg">{title}</p>
      {children && <p className="max-w-md text-sm text-dim">{children}</p>}
    </div>
  )
}
