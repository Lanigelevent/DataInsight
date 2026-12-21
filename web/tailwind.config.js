/**
 * Tailwind 只负责把「语义 token」暴露成原子类，颜色字面值一律写在 src/shared/styles/tokens.css。
 * 新增颜色时先加 token，再在这里挂一次，禁止在组件里写死色值（如 bg-[#1a1a1a]）。
 *
 * 注：`svh` / `lvh` / `dvh` 这三档高度（Tailwind 默认自带）不需要在这里特化——它们在
 * 构建期由 postcss.config.js 的 viewport-unit 插件统一重写成老内核可用的 calc(var(--1…))，
 * 所以 `h-dvh`、`h-[33dvh]`、`min-h-[50dvh]` 等任意倍数值都自动兜底（口径见 references/07-mobile-adaptation.md §1）。
 */
/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './admin.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        background: 'rgb(var(--background) / <alpha-value>)',
        foreground: 'rgb(var(--foreground) / <alpha-value>)',
        surface: {
          DEFAULT: 'rgb(var(--surface) / <alpha-value>)',
          foreground: 'rgb(var(--surface-foreground) / <alpha-value>)',
          muted: 'rgb(var(--surface-muted) / <alpha-value>)',
          subtle: 'rgb(var(--surface-subtle) / <alpha-value>)',
        },
        muted: {
          DEFAULT: 'rgb(var(--muted) / <alpha-value>)',
          foreground: 'rgb(var(--muted-foreground) / <alpha-value>)',
        },
        toast: {
          DEFAULT: 'rgb(var(--toast) / <alpha-value>)',
          foreground: 'rgb(var(--toast-foreground) / <alpha-value>)',
        },
        disabled: {
          DEFAULT: 'rgb(var(--disabled) / <alpha-value>)',
          foreground: 'rgb(var(--disabled-foreground) / <alpha-value>)',
        },
        primary: {
          DEFAULT: 'rgb(var(--primary) / <alpha-value>)',
          foreground: 'rgb(var(--primary-foreground) / <alpha-value>)',
          soft: 'rgb(var(--primary-soft) / <alpha-value>)',
        },
        secondary: {
          DEFAULT: 'rgb(var(--secondary) / <alpha-value>)',
          foreground: 'rgb(var(--secondary-foreground) / <alpha-value>)',
        },
        accent: {
          DEFAULT: 'rgb(var(--accent) / <alpha-value>)',
          foreground: 'rgb(var(--accent-foreground) / <alpha-value>)',
        },
        success: {
          DEFAULT: 'rgb(var(--success) / <alpha-value>)',
          foreground: 'rgb(var(--success-foreground) / <alpha-value>)',
          surface: 'rgb(var(--success-surface) / <alpha-value>)',
        },
        warning: {
          DEFAULT: 'rgb(var(--warning) / <alpha-value>)',
          foreground: 'rgb(var(--warning-foreground) / <alpha-value>)',
          // surface 档：浅米色。深色 hero 底上的警示文字用它（深橙棕在炭黑上只有 3.5:1）
          surface: 'rgb(var(--warning-surface) / <alpha-value>)',
        },
        danger: {
          DEFAULT: 'rgb(var(--danger) / <alpha-value>)',
          foreground: 'rgb(var(--danger-foreground) / <alpha-value>)',
          surface: 'rgb(var(--danger-surface) / <alpha-value>)',
        },
        border: 'rgb(var(--border) / <alpha-value>)',
        input: 'rgb(var(--input) / <alpha-value>)',
        ring: 'rgb(var(--ring) / <alpha-value>)',
        overlay: 'rgb(var(--overlay) / <alpha-value>)',
        // 图表分类色（fixed order，不循环）：单系列图表用 series-1，多系列按序取。
        // 色值只在 tokens.css；文字/图例/轴标仍用 text token，不穿系列色。
        series: {
          1: 'rgb(var(--series-1) / <alpha-value>)',
          2: 'rgb(var(--series-2) / <alpha-value>)',
          3: 'rgb(var(--series-3) / <alpha-value>)',
          4: 'rgb(var(--series-4) / <alpha-value>)',
          5: 'rgb(var(--series-5) / <alpha-value>)',
          6: 'rgb(var(--series-6) / <alpha-value>)',
        },
        // 仪表盘头图（深色渐变卡）：bg-gradient-to-br from-hero-from to-hero-to + text-hero-foreground
        hero: {
          DEFAULT: 'rgb(var(--hero-to) / <alpha-value>)',
          from: 'rgb(var(--hero-from) / <alpha-value>)',
          to: 'rgb(var(--hero-to) / <alpha-value>)',
          foreground: 'rgb(var(--hero-foreground) / <alpha-value>)',
          muted: 'rgb(var(--hero-muted) / <alpha-value>)',
        },
      },
      borderRadius: {
        sm: 'var(--radius-sm)',
        md: 'var(--radius-md)',
        lg: 'var(--radius-lg)',
        xl: 'var(--radius-xl)',
        full: 'var(--radius-full)',
      },
      borderWidth: {
        // 发丝线：App UI 的分隔线用它（`border-hairline` / `border-b-hairline`），见 tokens.css 的 --hairline
        hairline: 'var(--hairline)',
      },
      boxShadow: {
        sm: 'var(--shadow-sm)',
        md: 'var(--shadow-md)',
        lg: 'var(--shadow-lg)',
        // 内容卡片默认落影（纸感底 + 白卡浮起，不配描边）
        card: 'var(--shadow-card)',
      },
      fontFamily: {
        sans: 'var(--font-sans)',
        // 标题族（衬线）：只给 display / title 两档标题用，正文仍走 sans
        display: 'var(--font-display)',
        mono: 'var(--font-mono)',
      },
      fontSize: {
        caption: ['var(--text-caption)', { lineHeight: 'var(--leading-caption)' }],
        label: ['var(--text-label)', { lineHeight: 'var(--leading-label)' }],
        body: ['var(--text-body)', { lineHeight: 'var(--leading-body)' }],
        title: ['var(--text-title)', { lineHeight: 'var(--leading-title)' }],
        display: ['var(--text-display)', { lineHeight: 'var(--leading-display)' }],
      },
      spacing: {
        'safe-top': 'var(--safe-top)',
        'safe-bottom': 'var(--safe-bottom)',
        'safe-left': 'var(--safe-left)',
        'safe-right': 'var(--safe-right)',
        'navbar': 'var(--navbar-height)',
        'tabbar': 'var(--tabbar-height)',
      },
      minHeight: {
        tap: 'var(--tap-min)',
      },
      minWidth: {
        tap: 'var(--tap-min)',
      },
      screens: {
        xs: '375px',
      },
      transitionDuration: {
        fast: '120ms',
        base: '200ms',
      },
    },
  },
  plugins: [],
}
