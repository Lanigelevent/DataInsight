import { useEffect, useRef, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { ChevronLeft } from 'lucide-react'

import { invokeNative } from '@/shared/bridge'
import { cn } from '@/shared/lib/cn'
import { IconAnalysis, IconData, IconSettings } from '@/app/components/icons'
import { PageTitleProvider } from './PageTitle'
import { TopBleedScrim } from './TopBleedScrim'

/** 一级（Tab）路由：不显示返回按钮。新增 Tab 页时把路径加到这里 */
const ROOT_ROUTES = new Set(['/', '/analysis', '/settings'])

/** 底部 Tab：定制图标（与 logo 同族设计语言）+ 文案（只做导航，不放动作） */
const TABS = [
  { to: '/', label: '数据', icon: IconData },
  { to: '/analysis', label: '分析', icon: IconAnalysis },
  { to: '/settings', label: '设置', icon: IconSettings },
] as const

/**
 * App UI 外壳：可滚动内容区 + **按需出现的**顶栏。
 *
 * **顶栏只在当前页声明了标题时才渲染**：页面调 `usePageTitle('任务列表')` 才出顶栏，
 * 没声明就不渲染（不需要顶栏的页面——比如初始占位页——就不声明，初始态因此不会先冒出一条
 * 空顶栏，也就不会把 `APP_NAME` 这类脚手架占位值显示出来）。没有顶栏时，滚动容器把顶部安全区
 * 垫成页面主体背景色（`.safe-top-backdrop`）——状态栏区域不会透出滚动内容。
 * **顶部穿透是页面级例外**：顶部是全出血媒体（banner / 图集 / 封面）的二级页调 `useTopBleed()`，
 * 媒体贴到屏幕最顶、叠在媒体上的控件自己用 `top-safe-top` 避开状态栏；媒体滚走后正文会经过
 * 状态栏区域——此时由 `TopBleedScrim` 自动挂一层「页面背景色 → 透明」的渐变垫底（随正文
 * 滚入渐显），避免文字与状态栏图标叠在一起（见 references/07-mobile-adaptation.md §2）。
 *
 * **底部 Tab 导航**：本应用有三个一级入口（数据 / 分析 / 设置），见下方 TABS；
 * 一级路径已登记在 ROOT_ROUTES（不显示返回箭头）。全局偏好类入口（如 Key）放设置页，不进顶栏。
 *
 * 移动端要点：
 *  - 高度用 dvh 而不是 vh，避免 WebView 地址栏/手势条导致的 100vh 溢出；
 *  - 有顶栏时顶栏吃顶部安全区，无顶栏时滚动容器把顶部安全区垫成页面背景色（穿透页除外）；
 *  - 只有内容区滚动，页面本身不滚（overscroll 不会带动整页橡皮筋）；
 *  - **顶栏只放“返回 + 标题 + 本页动作”**：全局偏好类入口不属于顶栏
 *    （见 ui-design-skill 的 references/02-app-ui-mobile-h5.md §2 与 §7）；
 *  - 标题由页面自己声明，不用维护路由→标题的映射表。
 */
export function AppShell() {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const mainRef = useRef<HTMLElement>(null)
  const [pageTitle, setPageTitle] = useState<string>()
  const [topBleed, setTopBleed] = useState(false)

  const isRoot = ROOT_ROUTES.has(pathname)
  const hasHeader = pageTitle !== undefined

  // 状态栏前景按页面底色设：本应用全是浅色底 → 深色前景（壳不再自动适配，见 07 §8）
  useEffect(() => {
    void invokeNative('setStatusBarStyle', { light: false }).catch(() => undefined)
  }, [])

  // 切页回到顶部：滚动容器在上下页之间是同一个元素，
  // 从长列表（47 个行业、几十个项目）点进详情页时会停在中段，看起来像"页面没加载完"。
  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 })
  }, [pathname])

  /**
   * 返回；**没有上一页时退到上一级路由**。
   * `navigate(-1)` 在深链直接打开 / 刷新后 history 里没有上一页，是空操作——
   * 用户点了返回，界面一动不动。
   */
  const goBack = () => {
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0
    if (idx > 0) {
      navigate(-1)
      return
    }
    const [first] = pathname.split('/').filter(Boolean)
    navigate(first ? `/${first}` : '/', { replace: true })
  }

  // 「顶部穿透」与顶栏二选一：同时声明时穿透被顶栏盖住、不会生效——dev 环境提示一下，
  // 免得页面"声明了穿透却没效果"而排查不到原因（生产构建会整段移除）。
  useEffect(() => {
    if (import.meta.env.DEV && hasHeader && topBleed) {
      console.warn('[app-shell] 本页同时声明了顶栏标题与 useTopBleed()：要穿透就不要 usePageTitle()（顶栏会盖住穿透区）。')
    }
  }, [hasHeader, topBleed])

  return (
    <div className="flex h-screen-dvh flex-col bg-background text-foreground">
      {hasHeader && (
        <header className="z-20 shrink-0 border-b border-hairline border-border bg-background/95 backdrop-blur pt-safe-top">
          {/* px-4：与 .page 的内容左右对齐（1 个 4px 阶差都没有） */}
          <div className="flex min-h-12 items-center gap-2 px-4">
            {!isRoot && (
              <button
                type="button"
                onClick={goBack}
                aria-label="返回"
                className="-ml-2 flex size-11 items-center justify-center rounded-md text-foreground active:bg-accent"
              >
                <ChevronLeft className="size-6" />
              </button>
            )}
            {/* 页面标题 = display 档 + 衬线族（iOS Large Title 精神）：
                与卡片标题（title 22）拉开 8px + 字族差，页面级 / 卡片级不再糊在一起 */}
            <h1 className="font-display flex-1 truncate text-display font-semibold tracking-tight">{pageTitle}</h1>
          </div>
        </header>
      )}

      {/* 无顶栏时顶部安全区由滚动容器垫成页面背景色；顶部穿透页（useTopBleed）去掉垫色 */}
      <main
        ref={mainRef}
        className={cn('min-h-0 flex-1 scroll-y', !hasHeader && !topBleed && 'safe-top-backdrop')}
      >
        <PageTitleProvider onChange={setPageTitle} onTopBleedChange={setTopBleed}>
          {/* 切页入场：key 让每次路由变化重挂载内容区，播放一次极轻的上移淡入 */}
          <div key={pathname} className="animate-page-in">
            <Outlet />
          </div>
        </PageTitleProvider>
      </main>

      {/* 穿透页：状态栏垫底渐变（随正文滚入渐显；换页时按 pathname 重挂载、重算浓度） */}
      {topBleed && !hasHeader && <TopBleedScrim key={pathname} scroller={mainRef} />}

      {/* 底部 Tab：一级入口导航（浅色底页面 → 深色状态栏前景已在上方设过） */}
      <nav className="shrink-0 border-t border-hairline border-border bg-surface/90 pb-safe-bottom backdrop-blur">
        <ul className="flex">
          {TABS.map(({ to, label, icon: Icon }) => (
            <li key={to} className="flex-1">
              <NavLink to={to} end={to === '/'} className="flex min-h-tap flex-col items-center justify-center gap-0.5 py-1.5 text-label">
                {({ isActive }) => (
                  <>
                    {/* 激活态：顶部 2px 品牌色指示条 + 图标加粗 + 品牌色文字；未激活退为 muted */}
                    <span
                      className={cn(
                        'mb-0.5 h-0.5 w-6 rounded-full transition-colors duration-fast',
                        isActive ? 'bg-primary' : 'bg-transparent',
                      )}
                      aria-hidden
                    />
                    <Icon
                      className={cn('size-5', isActive ? 'text-primary' : 'text-muted-foreground')}
                      strokeWidth={isActive ? 2.4 : 1.8}
                      aria-hidden
                    />
                    <span className={cn('font-medium', isActive ? 'text-primary' : 'text-muted-foreground')}>
                      {label}
                    </span>
                  </>
                )}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  )
}
