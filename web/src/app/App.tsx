import { useEffect } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'

import { AppShell } from './layout/AppShell'
import { AnalysisPage } from './pages/AnalysisPage'
import { DataPage } from './pages/DataPage'
import { ProjectDetailPage } from './pages/ProjectDetailPage'
import { SettingsPage } from './pages/SettingsPage'
import { migrateLegacyDataset } from '@/shared/lib/dataset'

/**
 * App UI 路由表：三个一级 Tab（数据 / 分析 / 设置）+ 项目详情二级页。
 * 新增页面：在 pages/ 下建文件 → 在这里挂一条 Route（不要在组件里内联定义页面）。
 */
export function App() {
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
        <Route path="analysis" element={<AnalysisPage />} />
        <Route path="analysis/:projectId" element={<ProjectDetailPage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}
