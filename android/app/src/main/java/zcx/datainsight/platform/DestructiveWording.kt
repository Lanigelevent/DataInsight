package zcx.datainsight.platform

/**
 * 破坏性动作在**按下之前**就该把代价说出来（D7 `T-UI-DESTRUCTIVE-1`，走查报告 B-2 / P0-②）。
 *
 * 为什么住纯层：这三句话是**对用户的承诺**，不是排版——同族先例是 `AuditWording`（EX-11 第 8 步）
 * 与 `ModelVerifyWording`：一句话分叉成两份，早晚有一份会说谎。留在 Composable 里，JVM 单测问不到它；
 * 而"确认框里到底写没写份数"这种形状，恰恰是走查那天唯一没能自动复查的东西（走查靠人眼看 XML 帧）。
 *
 * 三条纪律：
 * ① **每处各有各的一句**，但同一件事在各处必须来自同一张表——数据集删除那句（名字 + id + 同步后果 +
 *    唯一恢复途径）是走查里唯一已经合格的形状，收进来当标杆，另外两处向它对齐，而不是各写各的；
 * ② 份数 / 名字**读不到就说读不到**，不许折成 `0` 或空字符串（`null ≠ 0` 那一族，**C-079**）：
 *    「清空全部 0 份」会把"我没数清"说成"本来就没东西"，而用户正要按下去；
 * ③ 确认句必须同时给出**范围**（多少份 / 哪一条）与**可逆性**（不可恢复），少一样就不算预告。
 */
object DestructiveWording {

    /** 份数读不到时的那半句：宁可难看，不要好看而假。 */
    const val UnknownCount = "份数没读到"

    /** 时刻读不到时的那半句。 */
    const val UnknownTime = "最近一份的时刻没读到"

    /**
     * 列表底部那颗清空按钮本身。
     *
     * 份数写在**按钮上**而不是只写在确认框里：走查那条 ① 要的是"按下去之前看得见代价"，
     * 而确认框已经是"按下去之后"了。`count == null` 时不猜数字，明说没读到。
     */
    fun clearReportsButton(count: Int?): String =
        if (count == null) "清空历史（$UnknownCount）" else "清空历史（$count 份）"

    /**
     * 点下清空按钮之后的那句确认。
     *
     * 三种空法各有各的话：没份数（读不到）/ 零份（本来就没东西，这一步不删任何东西）/ 有份数。
     * 有份数那一档必须带"最近一份"的时刻——只说"14 份"仍然看不见**代价是谁**。
     */
    fun clearReports(count: Int?, latestLabel: String?): String {
        val whenPart = if (latestLabel.isNullOrBlank()) UnknownTime else "最近一份是 $latestLabel"
        return when {
            count == null -> "清空全部报告历史？（$UnknownCount）$whenPart。清空后不可恢复。"
            count == 0 -> "报告历史已经是空的（0 份），这一步不会删除任何东西。"
            else -> "清空全部 $count 份报告历史？$whenPart。清空后不可恢复。"
        }
    }

    /**
     * 会话删除的确认句：点名是哪一条。
     *
     * 旧句是「确认删除？删除后不可恢复。」——同一屏一排会话，光说"确认删除"等于让用户自己猜
     * 按下去会没哪一条（走查 ③ 要的就是这一处与数据集那处对齐）。
     * 标题为空是**真形状**（会话没命名时列表本来就显示 id 前缀），所以这里按 id 认，
     * 而不是把空标题洗成"某条会话"。
     */
    fun deleteSession(title: String?, sessionId: String?): String {
        val who = when {
            !title.isNullOrBlank() -> "会话「$title」"
            !sessionId.isNullOrBlank() -> "这条会话（id ${sessionId.take(8)}，标题为空）"
            else -> "这条会话（标题与 id 都没读到）"
        }
        return "确认删除$who？删除后不可恢复。"
    }

    /**
     * 识别原图的清除确认（批 CC 补的第四处，走查 ③ 说的就是"一处改了别处仍同权重"）。
     *
     * 这一处原来**一按就删光**，比报告历史那句"先变一句确认再点一次"还轻——而它删的是
     * 用户拍下的原始图片（隐私控制，D3-D-056 第 5 条）。张数在按下那一瞬间现数：
     * 数不出来就说"张数没读到"，不折成 0（0 张另有自己的一句：那一步本来就没东西可删）。
     */
    fun clearImages(count: Int?): String {
        val scope = "这些图只留在本机 files/ocr/ 下（带 di-ocr- 前缀那一份），从不进引擎与诊断包。"
        return when {
            count == null -> "清除我们自己存下的全部识别原图（张数没读到）？清除后不能恢复。$scope"
            count == 0 -> "本机没有存着的识别原图（0 张），这一步不会删除任何东西。"
            else -> "清除全部 $count 张识别原图？清除后不能恢复。$scope"
        }
    }

    /**
     * 报告历史里**逐行**删除的确认句（D7 `T-UI-ROW-DELETE-1`：批 CC 现读补的第五处）。
     *
     * 这一处原来是"一按就删"，而同一屏的「清空历史」反而有两步确认——**同一张列表里，删一条比删全部
     * 更容易**，且两处都不说会没哪一份。现在与其余几处走同一套形状：先点名（标题 + 保存时刻），
     * 再说不可恢复。两个读数各有各的缺法：标题为空 ⇒ 按时刻认那一份；时刻没读到（清单还没从磁盘
     * 读回来时界面传 null）⇒ 明说没读到，不折成空串、也不写成"某份报告"（**C-079**）。
     */
    fun deleteReport(title: String?, savedLabel: String?): String {
        val who = when {
            !title.isNullOrBlank() && !savedLabel.isNullOrBlank() -> "这份报告「$title」（$savedLabel 存的那一份）"
            !title.isNullOrBlank() -> "这份报告「$title」（保存时刻没读到）"
            !savedLabel.isNullOrBlank() -> "保存于 $savedLabel 的那一份（标题没读到）"
            else -> "这一份报告（标题与保存时刻都没读到）"
        }
        return "确认删除$who？删除后不可恢复，只能重新跑一轮分析再存一份。"
    }

    /**
     * 数据集删除的确认正文（走查里唯一已经合格的形状，逐字收进表里，只补"读不到"那一档）。
     *
     * 名字与 id 各自可能读不到：只缺一个时把缺的那个说明白，两个都缺时不编一个。
     */
    fun deleteDataset(name: String?, datasetId: String?): String {
        val who = when {
            !name.isNullOrBlank() && !datasetId.isNullOrBlank() -> "$name（$datasetId）"
            !name.isNullOrBlank() -> "$name（id 没读到）"
            !datasetId.isNullOrBlank() -> "名字没读到（$datasetId）"
            else -> "名字与 id 都没读到"
        }
        return "$who\n\n删除是同步动作：调用返回时它已经不在本机数据集清单里，" +
            "盘上的文件也已经消失。唯一恢复途径是重新导入同一份数据。"
    }

    /**
     * 清掉一件**读不出或不安全**的记录的确认正文（D7 `T-SANDBOX-ORPHAN-DEADEND-1` 的出路）。
     *
     * 与上面那句的区别要说清：这一件的内容**读不出来**，所以确认句里不许写名字、行数或"重新导入同一份"
     * 这种我们其实不知道能不能做到的承诺——只能说"盘上属于这一枚编号的三件都会消失、不可恢复"，
     * 以及"清掉之后导入恢复"这一条能兑现的后果。
     */
    fun clearProblemRecord(datasetId: String?, reason: String?): String {
        val who = if (datasetId.isNullOrBlank()) "编号没读到的那一件" else datasetId
        val why = if (reason.isNullOrBlank()) "原因没读回来" else reason
        return "$who\n\n这一件现在读不出内容（$why）。清掉它会把盘上属于这个编号的三件（记录 / 原件 / 元数据）" +
            "一起删掉，不可恢复——它读不出，所以也没有别的办法把它留着继续用。\n\n" +
            "清掉之后新的导入才会恢复。"
    }
}
