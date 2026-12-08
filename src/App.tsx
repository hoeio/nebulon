import { Component, type ReactNode } from 'react'
import { useStore } from './state.ts'
import { Dialogs } from './ui/Dialogs.tsx'
import { Library } from './ui/Library.tsx'
import { Studio } from './ui/Studio.tsx'

export function App() {
  const { route, world } = useStore()
  return (
    <>
      <Boundary key={route.name === 'world' ? route.id : 'library'}>
        {route.name === 'library' ? <Library /> : world ? <Studio /> : <div className="loading">세계를 펼치는 중…</div>}
      </Boundary>
      <Dialogs />
    </>
  )
}

/** A rendering bug shows a way out instead of a white page. Unsaved edits are still saved by the store. */
class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="crash">
        <h1>이 화면을 그리지 못했습니다</h1>
        <p>세계 파일의 내용 중 표시할 수 없는 부분이 있을 수 있습니다. 저장된 데이터는 그대로입니다.</p>
        <pre className="code">{this.state.error.message}</pre>
        <div className="lib-actions">
          <button className="primary" onClick={() => location.reload()}>
            다시 불러오기
          </button>
          <a className="btn" href="#/">
            세계 목록으로
          </a>
        </div>
      </div>
    )
  }
}
