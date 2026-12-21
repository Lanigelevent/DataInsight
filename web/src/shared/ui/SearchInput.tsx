import { useRef } from 'react'
import { Search, X } from 'lucide-react'

import { Input } from '@/shared/ui/Input'

/**
 * 搜索框：列表数据量增长后的必需件（项目 / 数据集都会越用越多）。
 * 左侧放大镜 + 右侧清空（有内容才出现）；样式跟随工程的 Input token。
 */
export function SearchInput({
  value,
  onChange,
  placeholder,
}: {
  value: string
  onChange: (value: string) => void
  placeholder: string
}) {
  // 点「清空」只清内容、不抢走焦点：否则键盘收起，用户还要再点一次输入框才能继续输入
  const inputRef = useRef<HTMLInputElement>(null)
  return (
    <div className="relative flex items-center">
      <Search className="pointer-events-none absolute left-3 size-4 text-muted-foreground" aria-hidden />
      <Input
        ref={inputRef}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className="px-9"
      />
      {value !== '' && (
        <button
          type="button"
          onClick={() => {
            onChange('')
            inputRef.current?.focus()
          }}
          aria-label="清空搜索"
          // 28px 的视觉，44px 的命中区（伪元素外扩）——小圆形按钮最容易点不中
          className="absolute right-2 flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors duration-fast after:absolute after:-inset-2 after:content-[''] active:bg-accent"
        >
          <X className="size-4" />
        </button>
      )}
    </div>
  )
}
