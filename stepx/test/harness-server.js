/* =============================================================================
 * 测试脚手架：起了**自己 owned** 的 mock 能力服务器（D5-T-013 的结构化修法）
 *
 * 为什么要有这个文件：四个验收脚本原先各写一份 ensureServer()，逻辑是
 * "先探 7788，探活就复用"。端口上留着上一轮起的、跑旧代码的服务时，
 * 这套逻辑会安安静静地在那个体外进程上跑完整套断言——全绿，但测的不是当前代码。
 *
 * 现在的规则：**验收只测自己起的进程**，一条都不落在别人的服务上。
 *   1) 端口现取（listen 0 让系统分配空闲端口），不抢 7788，也不复用 7788；
 *      人肉开控制台用的 7788 因此可以和门禁同时在跑，互不干扰。
 *   2) 起来后读 /health 的进程身份，**pid 必须等于自己 spawn 的那个孩子**；
 *      不等就当场抛错并收尸——"端口上有人在听"永远不构成"可以拿它验收"。
 *
 * 用法：
 *   const { ensureServer } = require('./harness-server');
 *   const srv = await ensureServer();      // { base, child, pid }
 *   ... 用 srv.base 发请求 ...
 *   srv.child.kill();
 * =============================================================================
 */

const { spawn } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');

// 起服务的那个进程会写数据集目录，所以隔离在本文件里也兜一层：
// 调用方一般已 require 过 tmp-store（同一进程内是幂等的，不会多开一个目录），
// 万一没做，这里也不会把用户的表格明文写进仓库（D3-D-021 的隐私前提）。
require('./tmp-store');

const SERVER_JS = path.join(__dirname, '..', 'server.js');

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const port = probe.address().port;
      probe.close(() => resolve(port));
    });
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function health(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/health`);
    if (!res.ok) return null;
    const body = await res.json();
    return body && body.ok ? body.result : null;
  } catch {
    return null;
  }
}

/** 起一个只属于本次验收的服务实例；失败/身份不符都抛错，不降级复用。
 *  opts.port：钉住端口用（判据自证的冒名场景用得到）——钉住时不重试。 */
async function ensureServer(opts = {}) {
  const attempts = [];
  const maxTries = opts.port ? 1 : 3;
  for (let i = 0; i < maxTries; i++) {
    const port = opts.port ?? (await freePort());
    attempts.push(port);
    const child = spawn(process.execPath, [SERVER_JS], {
      // quiet：只在"故意让起不来"的判据自证里用，正常验收要把 stderr 透出来
      stdio: opts.quiet ? 'ignore' : ['ignore', 'ignore', 'inherit'],
      /* opts.env 让调用方能加环境变量（如鉴权门禁要传 STEPX_HOST_TOKEN / ..._VALUE）。
       * 合并顺序是刻意的：opts.env 先铺开、**STEPX_PORT 最后**作权威——调用方永远
       * 覆盖不了端口，端口由上面的 freePort() 现取，D5-T-013 的"我打到的就是我
       * 刚起的那个进程"才立得住（端口若能被覆盖，就可能打到体外已有服务）。 */
      /* I-4（2026-12-29）：server.js 缺省鉴权已改为 sign；测试脚手架默认显式 off
       * 保持既有断言的请求形状不变。要测 sign/token/缺省模式的门禁在 opts.env 里显式传
       * STEPX_HOST_TOKEN（传空串测"未设时的缺省"）。 */
      env: { ...process.env, STEPX_HOST_TOKEN: 'off', ...(opts.env || {}), STEPX_PORT: String(port) },
    });
    let info = null;
    for (let t = 0; t < 50; t++) {
      await sleep(100);
      info = await health(port);
      if (info) break;
      // 自己起的孩子退出了（多半是端口冲突）——但**退出 ≠ 端口上没人应答**：
      // 冒名者正听着的时候，必须继续看清楚是谁在答，才能给出"拒绝的理由"。
      if (child.exitCode !== null) {
        await sleep(300);
        info = await health(port);
        break;
      }
    }
    if (!info) {
      child.kill();
      continue; // 换下一个空闲端口重试
    }
    if (info.pid !== child.pid) {
      child.kill();
      throw new Error(
        `端口 ${port} 上应答的进程 pid=${info.pid}，不是本次起的子进程 pid=${child.pid}——` +
          `拒绝在体外的服务上验收（D5-T-013）。请先结束它，或让脚手架取别的端口。`,
      );
    }
    return { base: `http://127.0.0.1:${port}`, port, child, pid: info.pid, startedAt: info.startedAt, dataDir: info.dataDir };
  }
  throw new Error(`mock 能力服务器起不来（试过的端口：${attempts.join(', ')}）`);
}

module.exports = { ensureServer, freePort };
