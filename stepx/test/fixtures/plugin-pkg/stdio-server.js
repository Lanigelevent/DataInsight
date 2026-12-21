/* 夹具用的 stdio 启动器：模拟插件发行包里的 MCP 桥进程入口。
 * 真正的插件入口是 java -cp .../lib/* com.stragent.host.HostMainKt --transport stdio；
 * 这里复用宿主的 stdio mock，让「读插件自带清单 → 拉起进程」这条链路可在无插件时验证。
 */
require('../../mock-mcp-stdio.js')
