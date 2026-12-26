import { lazy, Suspense, useEffect } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'

import { AppShell } from './layout/AppShell'
import { DataPage } from './pages/DataPage'
import { Spinner } from '@/shared/ui/Feedback'
import { useIdlePrefetch } from '@/shared/hooks/useIdlePrefetch'
import { migrateLegacyDataset } from '@/shared/lib/dataset'

// 路由懒加载：数据分析/项目详情/设置三页按需加载，降低首屏主 chunk；首屏数据页保持同步。
const AnalysisPage = lazy(() => import('./pages/AnalysisPage').then((m) => ({ default: m.AnalysisPage })))
const ProjectDetailPage = lazy(() => import('./pages/ProjectDetailPage').then((m) => ({ default: m.ProjectDetailPage })))
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })))

/** 路由 chunk 预取清单：首次真实交互后的空闲时段逐个加载，不与首屏渲染/数据争抢主线程。 */
const ROUTE_PREFETCHERS: ReadonlyArray<() => Promise<unknown>> = [
  () => import('./pages/AnalysisPage'),
  () => import('./pages/ProjectDetailPage'),
  () => import('./pages/SettingsPage'),
]

function PageLoading() {
  return (
    <div className="flex min-h-[40vh] items-center justify-center" role="status" aria-label="页面加载中">
      <Spinner />
    </div>
  )
}

function lazyElement(node: React.ReactNode) {
  return <Suspense fallback={<PageLoading />}>{node}</Suspense>
}

/**
 * App UI 路由表：三个一级 Tab（数据 / 分析 / 设置）+ 项目详情二级页。
 * 新增页面：在 pages/ 下建文件 → 在这里挂一条 Route（不要在组件里内联定义页面）。
 */
export function App() {
  useIdlePrefetch(ROUTE_PREFETCHERS)
  // 旧版（单数据集）迁到文档库结构：一次性，迁完即删旧键
  useEffect(() => {
    void migrateLegacyDataset()
  }, [])

  return (
    <Routes>
      {/* 沉浸式页（不套 AppShell：游戏对局 / 沉浸式播放器等）挂在下面这行之前——
          它们自己用 `h-screen-dvh` 铺满可视区；`assemble-scenario.mjs` 里 `shell: false` 的路由会自动插到这里
          （游戏也可以留在 AppShell 内做壳内形态，见 ui-design-skill 的 05 §0） */}
      <Route element={<AppShell />}>
        <Route index element={<DataPage />} />
        <Route path="analysis" element={lazyElement(<AnalysisPage />)} />
        <Route path="analysis/:projectId" element={lazyElement(<ProjectDetailPage />)} />
        <Route path="settings" element={lazyElement(<SettingsPage />)} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}
