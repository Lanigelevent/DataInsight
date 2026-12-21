/* 视频播放器：六条"错了不报错、只是包变大 / 内存泄漏 / 页面失控"的纪律
 *
 * 为什么要有这个套件：`VideoPlayer`（1.4KB）零测试，而它是本工程里**唯一
 * 动态 import 第三方库**的地方。它的每一条配置都对应一个具体故障：
 *
 *   a) **动态 import xgplayer，不静态引入**。静态引入会让播放器（几百 KB）
 *      进主包——而这个 App 的绝大多数用户从不播放视频。
 *   b) **卸载时 player.destroy()**。不 destroy 会留着实例、事件监听与
 *      解码资源；反复进出页面就是反复泄漏。
 *   c) **cancelled 防竞态**：动态 import 可能在组件已卸载后才 resolve，
 *      此时不能再创建播放器（否则建出来就没人 destroy）。
 *   d) **disableGesture: true**：不让播放器接管页面级手势（进度条仍可拖）。
 *   e) **禁用内建全屏与旋转**（ignores + cssFullscreen + rotate）：
 *      页面负责方向与返回，播放器自己转屏会和壳的方向锁打架。
 *   f) **皮肤色用 token**（`rgb(var(--primary))`）而不是写死色值——
 *      写死的话改主题时播放器不跟着变。
 *
 * 另外加载失败时要在容器里给用户一句人话，而不是留一片空白。
 *
 * 静态渲染只能验占位容器（播放器实例是 effect 里建的），其余从源码验。
 */
import fs from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement as h } from 'react'

import { VideoPlayer } from '@/shared/ui/VideoPlayer'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

const src = fs.readFileSync('src/shared/ui/VideoPlayer.tsx', 'utf8')

say('== ① 占位容器 ==')
{
  // **不要用带协议头的假地址**：门禁 G35 会扫工程里所有外部静态资源引用，
  // 测试文件也算（第一版写了一个 https 地址就被拦了）。用相对路径即可——
  // 播放器实例在 effect 里建，SSR 下根本不会去加载它。
  const html = renderToStaticMarkup(h(VideoPlayer, { src: 'demo.mp4', className: 'h-48' }))
  ok('渲染一个 div 作为挂载点', /^<div[^>]*><\/div>$/.test(html), html.slice(0, 80))
  ok('透传 className（尺寸由调用方定）', html.includes('h-48'), '')
  ok('**不在渲染期创建播放器**（播放器要在 effect 里建）',
    !html.includes('<video'), html.slice(0, 80))
}

say('== ② 动态 import：播放器不进主包 ==')
{
  ok('**用 import() 动态加载**', /void import\('xgplayer'\)/.test(src), '')
  ok('**没有静态 import xgplayer**',
    !/^import .*from 'xgplayer'/m.test(src) && !/^import Player from 'xgplayer'/m.test(src), '')
  ok('只静态 import 样式（CSS 很小，且要在首屏生效）',
    /^import 'xgplayer\/dist\/index\.min\.css'$/m.test(src), '')
}

say('\n== ③ 卸载时销毁实例（否则反复进出页面就泄漏） ==')
{
  ok('**dispose 里调 player.destroy()**', /dispose = \(\) => player\.destroy\(\)/.test(src), '')
  ok('清理函数里调 dispose', /return \(\) => \{\s*\n\s*cancelled = true\s*\n\s*dispose\?\.\(\)/.test(src), '')
  ok('用 let dispose 保存（import 可能还没 resolve）',
    /let dispose: \(\(\) => void\) \| undefined/.test(src), '')
}

say('\n== ④ 防竞态：卸载后不再创建播放器 ==')
{
  ok('有 cancelled 标志', /let cancelled = false/.test(src), '')
  ok('**resolve 后先检查 cancelled**', /if \(cancelled\) return/.test(src), '')
  ok('卸载时置 true', /cancelled = true/.test(src), '')
  ok('依赖 src 与 poster（换片要重建）', /\}, \[src, poster\]\)/.test(src), '')
}

say('\n== ⑤ 播放器配置：不接管页面，不自己转屏 ==')
{
  ok('**disableGesture: true**（不接管页面级手势）', /disableGesture: true/.test(src), '')
  ok('**ignores 掉内建全屏**', /ignores: \['fullscreen', 'cssfullscreen'\]/.test(src), '')
  ok('**cssFullscreen: false**', /cssFullscreen: false/.test(src), '')
  ok('**rotate: false**（播放器自己转屏会和壳的方向锁打架）', /rotate: false/.test(src), '')
  ok('注释写明了"页面负责方向与返回"', /页面负责方向与返回/.test(src), '')
  ok('playsinline（iOS 不强制全屏播放）', /playsinline: true/.test(src), '')
  ok('**不自动播放**（用户没点就出声是最糟的体验之一）', /autoplay: false/.test(src), '')
  ok('中文界面', /lang: 'zh-cn'/.test(src), '')
  ok('等比缩放不裁切（videoFillMode: contain）', /videoFillMode: 'contain'/.test(src), '')
}

say('\n== ⑥ 皮肤色用 token，不写死 ==')
{
  ok('**进度条色用 rgb(var(--primary))**',
    /progressColor: 'rgb\(var\(--primary\)\)'/.test(src), '')
  ok('已播放段同色', /playedColor: 'rgb\(var\(--primary\)\)'/.test(src), '')
  ok('**源码里没有 #hex 色值**', !/#[0-9a-fA-F]{3,6}/.test(src), '')
  // 写死 rgb(47 94 170) 这类具体数字也会绕过主题
  ok('**没有写死具体 rgb 数字**',
    !/rgb\(\s*\d/.test(src), (/rgb\([^)]*\)/.exec(src) ?? ['无'])[0])
}

say('\n== ⑦ 加载失败要给用户一句人话 ==')
{
  ok('**catch 里写失败提示**',
    /mount\.textContent = '播放器加载失败，请重试'/.test(src), '')
  ok('失败提示只在未卸载时写（不往已卸载的节点写）',
    /if \(!cancelled\) mount\.textContent/.test(src), '')
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
