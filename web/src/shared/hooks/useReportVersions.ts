import { useEffect, useMemo, useState } from 'react'

import type { AnalysisProject } from '@/shared/lib/project'
import { REPORT_STYLES } from '@/shared/lib/report-styles'
import { listReportTypes } from '@/shared/lib/report-types'

/** 一个可查看的报告版本。「当前版本」是 project.insight，其余是 savedReports 里收着的旧版。 */
export interface ReportVersion {
  text: string
  /** 生成这份报告时的风格 / 类型偏好（收旧版那一刻记下的，不是现在的偏好） */
  styleId: string
  typeId: string
  chars: number
  savedAt: number
  isCurrent: boolean
}

export interface ReportVersions {
  current: ReportVersion | undefined
  /** 历史版本，新的在前 */
  history: ReportVersion[]
  /** 正在查看的版本；undefined = 看当前版本 */
  viewing: ReportVersion | undefined
  /** 正在展示的正文——切换版本时页面所有派生（目录 / 数字溯源 / 净化）都该跟着它 */
  activeText: string
  isViewingHistory: boolean
  /** 传 undefined 回到当前版本 */
  onView: (version: ReportVersion | undefined) => void
}

/**
 * 报告的历史版本：换风格 / 换类型重新生成时，上一版会被收进 project.savedReports
 * （收旧版的编排在 useInsightFlow），这里负责把它们摆出来让人切换查看。
 *
 * 为什么值得做：用户拿同一份数据试第三四种文风时，前几版是被**覆盖**掉的——
 * 他想回头对比"简明扼要那版到底讲了什么"，只能重新花一次 Key 生成。
 * 版本条让"试错"变成可回溯的。
 *
 * **匹配用正文而不是下标**：生成新报告会在历史头部插一条，下标全会漂移一位；
 * 而正文不会——archive 已经保证不收与当前相同的版本，历史之间也互不相同。
 */
export function useReportVersions(project: AnalysisProject | undefined): ReportVersions {
  const currentText = project?.insight
  const [viewingText, setViewingText] = useState<string>()

  const current = useMemo<ReportVersion | undefined>(
    () =>
      currentText === undefined
        ? undefined
        : {
            text: currentText,
            styleId: project?.insightStyleId ?? '',
            typeId: project?.insightTypeId ?? '',
            chars: currentText.length,
            // 项目本身没有"报告生成时间"，updatedAt 是最接近的（收旧版时一并写过）
            savedAt: project?.updatedAt ?? 0,
            isCurrent: true,
          },
    [currentText, project?.insightStyleId, project?.insightTypeId, project?.updatedAt],
  )

  const history = useMemo<ReportVersion[]>(
    () =>
      (project?.savedReports ?? []).map((item) => ({
        text: item.text,
        styleId: item.styleId,
        typeId: item.typeId,
        chars: item.chars,
        savedAt: item.savedAt,
        isCurrent: false,
      })),
    [project?.savedReports],
  )

  // 生成了新报告就退回当前版本：用户点了「重新生成」，等回来应该落在最新那篇上。
  // 依赖用正文而不是项目 id——换项目时 insight 也变，同样该退回。
  useEffect(() => {
    setViewingText(undefined)
  }, [currentText])

  const viewing = pickVersion([current, ...history], viewingText)

  return {
    current,
    history,
    viewing,
    activeText: viewing?.text ?? currentText ?? '',
    isViewingHistory: viewing !== undefined,
    onView: (version) => setViewingText(version?.text),
  }
}

/**
 * 按正文认版本：viewingText 是 undefined（没在翻旧版）时一律返回 undefined，
 * 否则在「当前版本 + 历史」里找正文相同的那一个。
 *
 * 抽出来是因为**匹配规则本身要能单独测**——hook 跑在 React 里，
 * renderToStaticMarkup 只渲染一次、拿不到 setState 之后的结果
 * （工程没有 jsdom，不为此新增依赖）。
 */
export function pickVersion(
  versions: (ReportVersion | undefined)[],
  text: string | undefined,
): ReportVersion | undefined {
  if (text === undefined) return undefined
  return versions.find((version) => version?.text === text)
}

/** 版本项上的偏好标注：「深度长文 · 深度分析」；旧项目收上来的第一版没记偏好 */
export function describeVersionPreference(version: ReportVersion): string {
  const style = REPORT_STYLES.find((item) => item.id === version.styleId)
  const type = listReportTypes().find((item) => item.id === version.typeId)
  const parts = [style?.label, type?.label].filter((label): label is string => !!label)
  return parts.length > 0 ? parts.join(' · ') : '偏好未记录'
}
