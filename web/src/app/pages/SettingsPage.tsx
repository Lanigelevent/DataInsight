import { useState } from 'react'
import { Check, ChevronRight, Eye, EyeOff, KeyRound, RefreshCw, Trash2, Zap } from 'lucide-react'

import { confirmDestructive } from '@/shared/lib/confirm'
import { APP_VERSION } from '@/shared/config/app'
import { clearDataset } from '@/shared/lib/dataset'
import { cn } from '@/shared/lib/cn'
import {
  addExtraModels,
  clearApiKey,
  diffModels,
  fetchLiveModels,
  getApiKey,
  getCustomModel,
  getLiveModels,
  getModel,
  getModelLabel,
  getModels,
  getProviderId,
  getVendor,
  getVendorId,
  listProviders,
  listVendors,
  setApiKey,
  setCustomModel,
  setModel,
  setProviderId,
  setVendorId,
  StepError,
  testConnection,
  type ModelUpdateDiff,
  type ProviderId,
  type VendorId,
} from '@/shared/lib/stepfun'
import { resetSearchSession } from '@/shared/lib/stepsearch'
import { Button } from '@/shared/ui/Button'
import { Dialog } from '@/shared/ui/Dialog'
import { Input } from '@/shared/ui/Input'
import { useToast } from '@/shared/ui/Toast'
import { usePageTitle } from '../layout/PageTitle'
import { riseIn } from '@/shared/lib/motion'

/**
 * 「设置」Tab：接入方式、API 服务商、分析模型、API Key（本次会话保存）、检查模型更新、
 * 连接测试、计费说明。
 * Key 由用户本人填写，只放当前标签页的 sessionStorage（关掉页面即清除），不写 localStorage、
 * 不随工程分发、不进任何后端。
 *
 * 「分析模型」收在「大模型接入」里：模型清单跟着服务商走，选哪家用哪个模型
 * 属于同一件接入配置。行业类型 / 报告风格是「分析时」的偏好，在「分析」页调。
 */

/** 上次检查模型更新的时间：没有记录给一句提示，否则给「MM-DD HH:mm」 */
function formatCheckedAt(at?: number): string {
  if (at === undefined) return '未检查'
  const d = new Date(at)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function SettingsPage() {
  usePageTitle('设置')
  const { toast } = useToast()

  const [keyDraft, setKeyDraft] = useState(() => getApiKey())
  const [keyVisible, setKeyVisible] = useState(false)
  const [hasKey, setHasKey] = useState(() => getApiKey() !== '')
  // 草稿与已保存的 Key 不一致：测试连接测的是已保存的那把，得说清楚
  const keyDirty = keyDraft.trim() !== getApiKey()
  const [modelPickerOpen, setModelPickerOpen] = useState(false)
  const [customModelOpen, setCustomModelOpen] = useState(false)
  const [customModelDraft, setCustomModelDraft] = useState(() => getCustomModel())
  const [providerPickerOpen, setProviderPickerOpen] = useState(false)
  const [vendorPickerOpen, setVendorPickerOpen] = useState(false)
  const [modelUpdateOpen, setModelUpdateOpen] = useState(false)
  const [checkingModels, setCheckingModels] = useState(false)
  // 各服务商最近一次检查的结果（本次会话内有效；持久化的只有模型列表与时间戳）
  const [updateResults, setUpdateResults] = useState<
    Partial<Record<VendorId, ModelUpdateDiff | { error: string }>>
  >({})
  const [billingOpen, setBillingOpen] = useState(false)
  const [testing, setTesting] = useState(false)
  // 接入方式 / 服务商 / 模型都是「读时计算」：本地存储是唯一真源，每次渲染重读。
  // 不缓存进 state——缓存就要在每个 setter 后手动同步，漏一处就出现"存了但界面没变"。
  // 但读时计算需要一次重渲染才会发生：Dialog 关闭本身就是一次 state 变化，而
  // 「AMOO → 切回开放平台 API」这种不关弹层的写入得自己 bump 一下，否则存了却不刷新
  const [revision, setRevision] = useState(0)
  const bump = () => setRevision((value) => value + 1)
  const isAmoo = getProviderId() === 'amoo-system'
  const vendor = getVendor()
  const models = getModels()
  const model = getModel()
  // revision 只用于在读时计算后触发一次重渲染（见上面的声明处）
  void revision

  const onSaveKey = async () => {
    if (keyDraft.trim() === '') {
      if (!hasKey) return
      // 空草稿按主按钮不再静默清掉已存 Key：改成显式的「清除 Key」+ 二次确认。
      const confirmed = await confirmDestructive({
        title: '清除 Key',
        content: '将清除本次会话里保存的 API Key；清除后 AI 洞察不可用，需要重新填写。',
        confirmText: '清除',
      })
      if (!confirmed) return
      clearApiKey()
      resetSearchSession()
      setHasKey(false)
      toast({ title: '已清除 Key', tone: 'success' })
      return
    }
    setApiKey(keyDraft)
    // 换了 Key：搜索服务的 MCP 会话要重新握手
    resetSearchSession()
    setHasKey(true)
    toast({ title: 'Key 已保存到本次会话', tone: 'success' })
  }

  const onTest = async () => {
    setTesting(true)
    try {
      await testConnection()
      toast({ title: '连接正常，模型可以调用', tone: 'success' })
    } catch (error) {
      const stepError =
        error instanceof StepError ? error : new StepError('network', '连接失败，请重试')
      toast({ title: '连接失败', description: stepError.message, tone: 'danger' })
    } finally {
      setTesting(false)
    }
  }

  /** 检查模型更新：用已保存的 Key 问服务商"你现在有哪些模型"，再和本地清单对比 */
  const onCheckModels = async () => {
    const vendorId = getVendorId()
    setCheckingModels(true)
    try {
      const live = await fetchLiveModels(vendorId)
      setUpdateResults((prev) => ({ ...prev, [vendorId]: diffModels(vendorId, live.ids) }))
    } catch (error) {
      const stepError =
        error instanceof StepError ? error : new StepError('network', '查询失败，请重试')
      setUpdateResults((prev) => ({ ...prev, [vendorId]: { error: stepError.message } }))
    } finally {
      setCheckingModels(false)
    }
  }

  const onClearData = async () => {    const confirmed = await confirmDestructive({
      title: '清除本机数据',
      content: '将删除已导入的数据集、分析项目与统计结果，删除后不可恢复。',
      confirmText: '删除',
    })
    if (!confirmed) return
    // 清 IndexedDB 是异步的：await 之后再提示，否则用户看到"已清除"时
    // 本体可能还在盘上（隐私诉求，这个顺序不能反）
    void clearDataset().then(() => {
      toast({ title: '已清除本机数据', tone: 'success' })
    })
  }

  return (
    <div className="page space-y-4">
      {/* 大模型接入：接入方式 → API 服务商 → 分析模型 → 检查模型更新 → Key。
          前三项都是"这条链路怎么配"，收在一处；行业与报告风格在「分析」页 */}
      <div className="animate-rise-in rounded-lg bg-surface shadow-card" style={riseIn(0)}>
        <div className="card-head">
          <h2 className="font-display text-title font-semibold tracking-tight text-surface-foreground">大模型接入</h2>
        </div>
        <div className="card-body space-y-3">
          {/* 接入方式：走哪一路 AI 后端。开放平台 API 已落地；系统模型 · AMOO 是预留位
              （Step AOS 生态专用，独立 APK 暂不支持）——选它只保存选择，调用时给出明确原因 */}
          <button
            type="button"
            onClick={() => setProviderPickerOpen(true)}
            className="flex min-h-tap w-full items-center gap-3 text-left active:bg-accent"
          >
            <span className="flex-1 text-body text-surface-foreground">接入方式</span>
            <span className="shrink-0 text-caption text-muted-foreground">
              {listProviders().find((item) => item.id === getProviderId())?.label}
            </span>
            <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          </button>

          {/* API 服务商：仅开放平台 API 这一路有意义（AMOO 由系统调度，不选服务商）。
              模型清单、Key 标签、计费说明都跟着它变 */}
          {!isAmoo && (
            <button
              type="button"
              onClick={() => setVendorPickerOpen(true)}
              className="flex min-h-tap w-full items-center gap-3 border-t border-hairline border-border pt-3 text-left active:bg-accent"
            >
              <span className="flex-1 text-body text-surface-foreground">API 服务商</span>
              <span className="shrink-0 text-caption text-muted-foreground">{vendor.label}</span>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            </button>
          )}

          {/* 分析模型：清单跟着服务商走（换服务商就换一套模型），所以归「大模型接入」。
              AMOO 接入时模型由系统指定，选择器不开放——说清原因，不假装能选 */}
          <button
            type="button"
            onClick={() => {
              if (isAmoo) {
                toast({ title: 'AMOO 接入由系统调度模型', tone: 'info' })
                return
              }
              setModelPickerOpen(true)
            }}
            className="flex min-h-tap w-full items-center gap-3 border-t border-hairline border-border pt-3 text-left active:bg-accent"
          >
            <span className="flex-1 text-body text-surface-foreground">分析模型</span>
            <span className="shrink-0 text-caption text-muted-foreground">
              {isAmoo ? '系统默认' : getModelLabel()}
            </span>
            {!isAmoo && <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
          </button>

          {/* 检查模型更新：实时问服务商要模型清单，和本地快照对比。
              右侧显示上次检查时间（没有就提示去查） */}
          {!isAmoo && (
            <button
              type="button"
              onClick={() => {
                setModelUpdateOpen(true)
                // 本次会话还没查过就自动查一次（省得用户再点一下"重新检查"）
                if (updateResults[vendor.id] === undefined && !checkingModels) void onCheckModels()
              }}
              className="flex min-h-tap w-full items-center gap-3 border-t border-hairline border-border pt-3 text-left active:bg-accent"
            >
              <span className="flex-1 text-body text-surface-foreground">检查模型更新</span>
              <span className="shrink-0 text-caption text-muted-foreground">
                {formatCheckedAt(getLiveModels(vendor.id)?.fetchedAt)}
              </span>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            </button>
          )}

          {isAmoo ? (
            /* AMOO 接入：不显示 Key 填写栏——这一路不需要 Key（模型也由系统指定）。
               没接通是事实，所以说清原因 + 给一个切回的快捷入口 */
            <div className="border-t border-hairline border-border pt-3">
              <p className="text-label text-muted-foreground">
                系统模型调度不需要 API Key，模型由 STEPX Neo 生态指定。
              </p>
              <p className="mt-1.5 text-caption leading-relaxed text-warning">
                该接入方式尚未对独立 APK 开放，AI 洞察暂不可用。
              </p>
              <Button
                variant="outline"
                className="mt-3"
                onClick={() => {
                  setProviderId('step-plan')
                  bump()
                  toast({ title: '已切回开放平台 API', tone: 'success' })
                }}
              >
                切回开放平台 API
              </Button>
            </div>
          ) : (
            <>
              <div className="border-t border-hairline border-border pt-3">
                <p className="mb-1.5 text-caption font-medium text-muted-foreground">{vendor.keyLabel}</p>
                <div className="flex items-center gap-2">
                  <Input
                    className="flex-1 font-mono"
                    type={keyVisible ? 'text' : 'password'}
                    value={keyDraft}
                    onChange={(event) => setKeyDraft(event.target.value)}
                    placeholder="sk-..."
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <Button
                    variant="outline"
                    size="icon"
                    onClick={() => setKeyVisible((visible) => !visible)}
                    aria-label={keyVisible ? '隐藏 Key' : '显示 Key'}
                  >
                    {keyVisible ? (
                      <EyeOff className="size-5" aria-hidden />
                    ) : (
                      <Eye className="size-5" aria-hidden />
                    )}
                  </Button>
                </div>
                {/* 去哪拿 Key：跟着服务商变 */}
                <p className="mt-1 text-caption text-muted-foreground">{vendor.keyHint}</p>
                <p className="mt-1 text-label text-muted-foreground">
                  {keyDirty
                    ? '有未保存的修改，测试连接用已保存的 Key'
                    : hasKey
                      ? '已配置，只保存在本次会话（关掉页面即清除）'
                      : `未配置，AI 洞察不可用`}
                </p>
              </div>
              <div className="flex gap-2">
                <Button
                  className="flex-1"
                  onClick={() => void onSaveKey()}
                  disabled={keyDraft.trim() === '' && !hasKey}
                >
                  <KeyRound className="size-4" aria-hidden />
                  {keyDraft.trim() === '' && hasKey ? '清除 Key' : '保存 Key'}
                </Button>
                <Button variant="outline" className="shrink-0" loading={testing} disabled={!hasKey} onClick={() => void onTest()}>
                  <Zap className="size-4" aria-hidden />
                  测试连接
                </Button>
              </div>
            </>
          )}
        </div>
      </div>

      {/* 计费说明：五段长文下沉 Dialog，设置页只留一行入口 */}
      <div className="animate-rise-in rounded-lg bg-surface shadow-card" style={riseIn(1)}>
        <button
          type="button"
          onClick={() => setBillingOpen(true)}
          className="flex w-full items-center gap-3 px-4 py-3 text-left active:bg-accent"
        >
          <span className="flex-1 text-body text-surface-foreground">计费与 Key 说明</span>
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        </button>
      </div>

      {/* 数据管理 */}
      <div className="animate-rise-in rounded-lg bg-surface shadow-card" style={riseIn(2)}>
        <div className="p-4">
          <Button variant="danger-ghost" block onClick={() => void onClearData()}>
            <Trash2 className="size-4" aria-hidden />
            清除本机数据
          </Button>
        </div>
      </div>

      {/* 关于：版本与运行方式合成一行 caption（不再占一个 Badge 的视觉重量） */}
      <p className="pb-2 text-center text-caption text-muted-foreground">
        v{APP_VERSION} · 数据分析 · 本机运行
      </p>

      <Dialog
        open={modelPickerOpen}
        onClose={() => setModelPickerOpen(false)}
        title="选择分析模型"
        description={`当前服务商：${vendor.label}，模型清单随服务商切换`}
        className="flex max-h-[85dvh] flex-col"
      >
        <div className="scroll-y max-h-[55dvh]">
          <ul className="stagger-list">
          {models.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => {
                  // 选内置模型时清掉自定义模型（否则自定义优先，选了也不生效）
                  setCustomModel('')
                  setModel(item.id)
                  setModelPickerOpen(false)
                  toast({ title: `已切换到 ${item.label}`, tone: 'success' })
                }}
                className={cn(
                  'relative flex w-full items-center gap-3 border-b border-hairline border-border py-2.5 text-left last:border-b-0',
                  getCustomModel() === '' && model === item.id ? 'bg-muted/60' : 'active:bg-accent',
                )}
              >
                <span className="min-w-0 flex-1">
                  <span
                    className={cn(
                      'block text-body text-surface-foreground',
                      getCustomModel() === '' && model === item.id && 'font-medium',
                    )}
                  >
                    {item.label}
                  </span>
                  <span className="mt-0.5 block text-label text-muted-foreground">{item.hint}</span>
                </span>
                {getCustomModel() === '' && model === item.id && (
                  <Check className="size-4 shrink-0 text-primary" aria-hidden />
                )}
              </button>
            </li>
          ))}
          {/* 聚合平台（模型清单为空）或厂商上新时，用自定义模型 ID 兜底 */}
          <li>
            <button
              type="button"
              onClick={() => {
                setCustomModelDraft(getCustomModel())
                setModelPickerOpen(false)
                setCustomModelOpen(true)
              }}
              className="relative flex w-full items-center gap-3 py-2.5 text-left active:bg-accent"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-body text-surface-foreground">自定义模型…</span>
                <span className="mt-0.5 block text-label text-muted-foreground">
                  {getCustomModel() !== ''
                    ? `当前：${getCustomModel()}`
                    : '清单里没有想要的模型时，直接填模型 ID'}
                </span>
              </span>
              {getCustomModel() !== '' && <Check className="size-4 shrink-0 text-primary" aria-hidden />}
            </button>
          </li>
        </ul>
        </div>
      </Dialog>

      {/* 自定义模型 ID：清单外的模型走这里（厂商上新 / 聚合平台） */}
      <Dialog
        open={customModelOpen}
        onClose={() => setCustomModelOpen(false)}
        title="自定义模型"
        description={`填 ${vendor.label} 的模型 ID，保存后优先使用`}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setCustomModelOpen(false)}>
              取消
            </Button>
            <Button
              disabled={customModelDraft.trim() === ''}
              onClick={() => {
                setCustomModel(customModelDraft)
                setCustomModelOpen(false)
                toast({ title: `已切换到 ${customModelDraft.trim()}`, tone: 'success' })
              }}
            >
              保存
            </Button>
          </div>
        }
      >
        <Input
          value={customModelDraft}
          onChange={(event) => setCustomModelDraft(event.target.value)}
          placeholder={vendor.models[0]?.id ?? 'model-id'}
          aria-label="模型 ID"
          autoComplete="off"
          spellCheck={false}
        />
      </Dialog>

      {/* API 服务商：换一家 = 换 baseURL + 模型清单 + Key 标签 */}
      {/* 检查模型更新：实时清单 vs 本地快照——新上线可一键加入，已下线的给提醒 */}
      <Dialog
        open={modelUpdateOpen}
        onClose={() => setModelUpdateOpen(false)}
        title="检查模型更新"
        description={`用已保存的 ${vendor.keyLabel} 查询 ${vendor.label} 当前可用的模型，与本地清单对比`}
        className="flex max-h-[85dvh] flex-col"
      >
        <div className="scroll-y max-h-[55dvh]">
          {checkingModels ? (
            <p className="py-6 text-center text-label text-muted-foreground">正在查询 {vendor.label} 的模型列表…</p>
          ) : (
            (() => {
              const result = updateResults[vendor.id]
              if (result === undefined) {
                return (
                  <p className="py-6 text-center text-label text-muted-foreground">
                    还没有检查结果，点下面的按钮开始查询
                  </p>
                )
              }
              if ('error' in result) {
                return (
                  <div className="rounded-md bg-danger/10 p-3">
                    <p className="text-label text-danger">{result.error}</p>
                  </div>
                )
              }
              const hasChange = result.added.length > 0 || result.removed.length > 0
              return (
                <div className="space-y-4">
                  <p className="text-label text-muted-foreground">
                    {vendor.label} 当前返回 {result.liveCount} 个模型
                    {hasChange ? '' : '，与本地清单一致'}
                  </p>

                  {result.added.length > 0 && (
                    <div>
                      <p className="text-label font-medium text-surface-foreground">
                        新上线 {result.added.length} 个
                      </p>
                      <ul className="mt-1.5 space-y-0.5">
                        {result.added.map((id) => (
                          <li key={id} className="flex items-center gap-2 text-label text-muted-foreground">
                            <span className="size-1.5 shrink-0 rounded-full bg-success" aria-hidden />
                            <span className="truncate font-mono">{id}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {result.removed.length > 0 && (
                    <div>
                      <p className="text-label font-medium text-surface-foreground">
                        本地有、官方已没有 {result.removed.length} 个
                      </p>
                      <ul className="mt-1.5 space-y-0.5">
                        {result.removed.map((id) => (
                          <li key={id} className="flex items-center gap-2 text-label text-muted-foreground">
                            <span className="size-1.5 shrink-0 rounded-full bg-warning" aria-hidden />
                            <span className="truncate font-mono line-through">{id}</span>
                          </li>
                        ))}
                      </ul>
                      <p className="mt-1.5 text-caption text-muted-foreground">
                        已从本地清单隐藏，之前选中的模型会自动回落到该服务商的第一个
                      </p>
                    </div>
                  )}

                  {result.added.length > 0 && (
                    <Button
                      block
                      onClick={() => {
                        addExtraModels(vendor.id, result.added)
                        toast({
                          title: `已加入 ${result.added.length} 个新模型`,
                          description: '在「分析模型」里就能选到',
                          tone: 'success',
                        })
                      }}
                    >
                      <Check className="size-4" aria-hidden />
                      加入这 {result.added.length} 个新模型
                    </Button>
                  )}
                </div>
              )
            })()
          )}
        </div>
        <div className="mt-3 border-t border-hairline border-border pt-3">
          <Button
            variant="outline"
            block
            loading={checkingModels}
            onClick={() => void onCheckModels()}
          >
            {!checkingModels && <RefreshCw className="size-4" aria-hidden />}
            重新检查
          </Button>
        </div>
      </Dialog>

      <Dialog
        open={vendorPickerOpen}
        onClose={() => setVendorPickerOpen(false)}
        title="选择 API 服务商"
        description="都是 OpenAI 兼容的接口；换服务商后模型清单与 Key 标签会跟着变"
        className="flex max-h-[85dvh] flex-col"
      >
        <div className="scroll-y max-h-[60dvh]">
          <ul className="stagger-list">
            {listVendors().map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => {
                    setVendorId(item.id)
                    setVendorPickerOpen(false)
                    // 换服务商后旧选择大概率不适用：模型回到该服务商的第一个，自定义模型清空
                    setCustomModel('')
                    setModel(item.models[0]?.id ?? '')
                    toast({
                      title: `已切换到 ${item.label}`,
                      description: item.keyHint,
                      tone: 'success',
                    })
                  }}
                  className={cn(
                    'relative flex w-full items-center gap-3 border-b border-hairline border-border py-2.5 text-left last:border-b-0',
                    getVendorId() === item.id ? 'bg-muted/60' : 'active:bg-accent',
                  )}
                >
                  <span className="min-w-0 flex-1">
                    <span
                      className={cn(
                        'block text-body text-surface-foreground',
                        getVendorId() === item.id && 'font-medium',
                      )}
                    >
                      {item.label}
                    </span>
                    <span className="mt-0.5 block text-label text-muted-foreground">
                      {item.models.length > 0
                        ? `${item.models.length} 个模型 · ${item.models[0].label} 等`
                        : '模型众多，选中后用「自定义模型」填写'}
                    </span>
                  </span>
                  {getVendorId() === item.id && <Check className="size-4 shrink-0 text-primary" aria-hidden />}
                </button>
              </li>
            ))}
          </ul>
        </div>
      </Dialog>

      {/* 接入方式：两条路——开放平台 API（已落地）/ 系统模型 · AMOO（预留位） */}
      <Dialog
        open={providerPickerOpen}
        onClose={() => setProviderPickerOpen(false)}
        title="选择接入方式"
        description="决定 AI 请求走哪一路后端：开放平台 API 按你的账户计费；系统模型走 STEPX Neo 生态的赠送额度"
        className="flex max-h-[85dvh] flex-col"
      >
        <div className="scroll-y max-h-[55dvh]">
          <ul className="stagger-list">
            {listProviders().map((item) => {
              const status = item.available()
              const selected = getProviderId() === item.id
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setProviderId(item.id as ProviderId)
                      setProviderPickerOpen(false)
                      toast({
                        title:
                          item.id === 'step-plan'
                            ? '已切换到开放平台 API'
                            : `已切到${item.label}（这一路暂未开放）`,
                        description: status.ok ? undefined : status.reason,
                        tone: status.ok ? 'success' : 'warning',
                      })
                    }}
                    className={cn(
                      'relative flex w-full items-center gap-3 border-b border-hairline border-border py-2.5 text-left last:border-b-0',
                      selected ? 'bg-muted/60' : 'active:bg-accent',
                    )}
                  >
                    <span className="min-w-0 flex-1">
                      <span
                        className={cn(
                          'block text-body text-surface-foreground',
                          selected && 'font-medium',
                        )}
                      >
                        {item.label}
                      </span>
                      <span className="mt-0.5 block text-label text-muted-foreground">{item.hint}</span>
                      {/* 预留位：不可用原因直接说清，不让人选完才发现调不通 */}
                      {!status.ok && (
                        <span className="mt-1 block text-caption leading-relaxed text-warning">
                          {status.reason}
                        </span>
                      )}
                    </span>
                    {selected && <Check className="size-4 shrink-0 text-primary" aria-hidden />}
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      </Dialog>

      {/* 计费与 Key 说明：完整信息（从首屏下沉到这里） */}
      <Dialog
        open={billingOpen}
        onClose={() => setBillingOpen(false)}
        title="计费与 Key 说明"
        description="两套体系额度不相通，别充错地方"
      >
        {/* 弹层是聚焦阅读场景：五段说明用 body（15px）+ 依次入场 */}
        <ul className="stagger-list space-y-2.5 text-body leading-relaxed text-muted-foreground">
          <li>
            这里接入的是阶跃星辰开放平台的 Step API（api.stepfun.com），从你的
            <strong className="font-medium text-surface-foreground">开放平台账户</strong>
            扣费（账户余额或单独订阅的套餐）。
          </li>
          <li>
            注意：购买 STEPX Neo 赠送的 Token Plan 是另一套体系，只能在手机系统内使用
            （Amoo 办事、Step Studio 开发的应用），不能用于本 App，两套额度不相通。
          </li>
          <li>获取 Key：登录阶跃星辰开放平台 → 控制台创建 API Key（形如 sk-...），填到上方即可。</li>
          <li>Key 只保存在当前标签页的会话存储（sessionStorage），关掉页面即清除，不写入 localStorage。</li>
          <li>
            联网检索用同一个 Key 调用官方 StepSearch 服务：web_search 每次约 0.04 元、
            web_fetch 免费，均从开放平台账户的 Credit 额度扣减。
          </li>
          <li>在线预览环境无法直连模型服务，AI 洞察请在真机（App 壳）里使用。</li>
        </ul>
      </Dialog>
    </div>
  )
}
