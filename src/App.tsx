import { useStore } from './state.ts'
import { Dialogs } from './ui/Dialogs.tsx'
import { Library } from './ui/Library.tsx'
import { Studio } from './ui/Studio.tsx'

export function App() {
  const { route, world } = useStore()
  return (
    <>
      {route.name === 'library' ? <Library /> : world ? <Studio /> : <div className="loading">세계를 펼치는 중…</div>}
      <Dialogs />
    </>
  )
}
