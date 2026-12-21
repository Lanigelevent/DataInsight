package zcx.datainsight.platform.amoo

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** D3-D-063 ⑤ 的纯层规则：输入框 / 发送键 / 答案提取 / 稳定判定 / 标记拆弹。 */
class AmooUiTreeTest {

    private fun node(
        text: String = "",
        desc: String = "",
        click: Boolean = false,
        edit: Boolean = false,
        box: IntArray,
    ) = AmooUiNode(text, desc, click, edit, box)

    private fun edit(text: String = "") = node(text = text, edit = true, box = intArrayOf(40, 1800, 1040, 1960))

    @Test
    fun `输入框：找得到；空串与占位都算空，真草稿不算`() {
        val e = edit()
        assertEquals(e, AmooUiTree.findEdit(listOf(node(text = "hi", box = intArrayOf(0, 0, 10, 10)), e)))
        assertTrue(AmooUiTree.inputIsEmpty(edit("")))
        assertTrue(AmooUiTree.inputIsEmpty(edit("发消息或按住说话")))
        assertTrue(AmooUiTree.inputIsEmpty(edit("给 Amoo 发送消息")))
        assertFalse(AmooUiTree.inputIsEmpty(edit("我没发出去的草稿")))
    }

    @Test
    fun `发送键：输入框旁的小图标才选；包住输入框的容器与带字按钮都不选`() {
        val e = edit()
        val container = node(click = true, box = intArrayOf(20, 1780, 1060, 1980))
        val icon = node(click = true, box = intArrayOf(940, 1860, 1020, 1940))
        val texted = node(text = "发送", click = true, box = intArrayOf(900, 1860, 1040, 1940))
        val far = node(click = true, box = intArrayOf(940, 900, 1020, 980))
        assertEquals(icon, AmooUiTree.pickSendButton(listOf(container, texted, far, icon, e), e))
    }

    @Test
    fun `答案：取用户消息之后、输入框之前；欢迎语与思考中不算`() {
        val e = edit()
        val prompt = node(text = "问题 DATINSIGHT:abc", box = intArrayOf(80, 600, 900, 700))
        val welcome = node(text = "有什么可以帮你的？", box = intArrayOf(80, 300, 900, 360))
        val thinking = node(text = "思考中…", box = intArrayOf(80, 760, 900, 820))
        val a1 = node(text = "第一段答案", box = intArrayOf(80, 900, 900, 960))
        val a2 = node(text = "第二段答案", box = intArrayOf(80, 1000, 900, 1060))
        val afterInput = node(text = "输入框下面的东西", box = intArrayOf(80, 2100, 900, 2160))
        val nodes = listOf(welcome, prompt, thinking, a1, a2, afterInput, e)
        assertEquals("第一段答案\n第二段答案", AmooUiTree.extractAnswerText(nodes, "DATINSIGHT:abc"))
        assertEquals("", AmooUiTree.extractAnswerText(nodes, "DATINSIGHT:没有的标记"))
    }

    @Test
    fun `答案：相邻重复节点去重`() {
        val e = edit()
        val prompt = node(text = "问 DATINSIGHT:x", box = intArrayOf(80, 600, 900, 700))
        val a = node(text = "同一段", box = intArrayOf(80, 900, 900, 960))
        val dup = node(text = "同一段", box = intArrayOf(80, 970, 900, 1030))
        assertEquals("同一段", AmooUiTree.extractAnswerText(listOf(prompt, a, dup, e), "DATINSIGHT:x"))
    }

    @Test
    fun `稳定判定：变了就清零，不变满 2 秒才算落定`() {
        assertEquals(1000L, AmooUiTree.trackStability("abc", "abc", 0L, 1000L))
        assertEquals(0L, AmooUiTree.trackStability("abcd", "abc", 1000L, 1500L))
        assertEquals(0L, AmooUiTree.trackStability("", "", 1000L, 1500L))
        assertEquals(1000L, AmooUiTree.trackStability("abc", "abc", 1000L, 1500L))
        assertFalse(AmooUiTree.isSettled("abc", 1000L, 2999L))
        assertTrue(AmooUiTree.isSettled("abc", 1000L, 3000L))
        assertFalse(AmooUiTree.isSettled("", 1000L, 9999L))
        assertFalse(AmooUiTree.isSettled("abc", 0L, 9999L))
    }

    @Test
    fun `标记拆弹：出站里的标记形状写全角，长度不变；普通文本逐字节不动`() {
        val out = AmooUiTree.defuse("上文 DATINSIGHT:abcd 下文")
        assertEquals("上文 DATINSIGHT:abcd 下文".length, out.length)
        assertFalse("出力里不许再有半角标记", out.contains("DATINSIGHT:"))
        assertTrue("应写成全角", out.contains("\uFF24\uFF21\uFF34\uFF29\uFF2E\uFF33\uFF29\uFF27\uFF28\uFF34\uFF1A"))
        val plain = "没有标记的正文，含：中文冒号"
        assertEquals(plain, AmooUiTree.defuse(plain))
        assertTrue(AmooUiTree.hasMarkerTag("老对话 DATINSIGHT:x"))
        assertTrue(AmooUiTree.hasMarkerTag(out))
        assertFalse(AmooUiTree.hasMarkerTag("干净对话"))
    }

    @Test
    fun `答案清洗：标记之后取新内容；只有标记时取标记之前`() {
        assertEquals("新答案", AmooUiTree.stripAnswer("DATINSIGHT:abc 新答案", "DATINSIGHT:abc"))
        assertEquals("旧内容", AmooUiTree.stripAnswer("旧内容 DATINSIGHT:abc", "DATINSIGHT:abc"))
        assertEquals("原样", AmooUiTree.stripAnswer("原样", "DATINSIGHT:abc"))
    }

    @Test
    fun `侧栏：新聊天或历史会话任一在场即展开；左上角无字小方块是触发键`() {
        val newChat = node(text = "新聊天", box = intArrayOf(40, 400, 400, 480))
        val history = node(text = "历史会话", box = intArrayOf(40, 520, 400, 600))
        assertTrue(AmooChatUi.drawerOpen(listOf(newChat)))
        assertTrue(AmooChatUi.drawerOpen(listOf(history)))
        assertFalse(AmooChatUi.drawerOpen(listOf(edit())))

        val trigger = node(click = true, box = intArrayOf(30, 120, 140, 230))
        val textedLeft = node(text = "菜单", click = true, box = intArrayOf(30, 120, 140, 230))
        val tooLow = node(click = true, box = intArrayOf(30, 1500, 140, 1610))
        assertEquals(trigger, AmooChatUi.pickDrawerTrigger(listOf(textedLeft, tooLow, trigger)))
        assertNull(AmooChatUi.pickDrawerTrigger(listOf(textedLeft)))
    }
}
