package zcx.datainsight.platform.evidence

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class EvalComparerTest {
    private fun result(
        id: String,
        status: EvalStatus,
        detail: String = "$id-ok",
        split: EvalSplit = EvalSplit.TUNE,
    ) = EvalTaskResult(id, split, status, detail)

    private fun summary(digest: String, vararg results: EvalTaskResult) = EvalSummary(
        results = results.toList(),
        tunePassed = results.count { it.split == EvalSplit.TUNE && it.status == EvalStatus.PASS },
        tuneFailed = results.count { it.split == EvalSplit.TUNE && it.status == EvalStatus.FAIL },
        holdoutPassed = results.count { it.split == EvalSplit.HOLDOUT && it.status == EvalStatus.PASS },
        holdoutFailed = results.count { it.split == EvalSplit.HOLDOUT && it.status == EvalStatus.FAIL },
        skipped = results.count { it.status == EvalStatus.SKIP },
        digest = digest,
    )

    @Test
    fun `同一摘要对比为 unchanged 且报告 digest 可复现`() {
        val base = summary("a".repeat(64), result("tune-csv", EvalStatus.PASS))
        val first = EvalComparer.compare(base, base)
        val second = EvalComparer.compare(base, base)
        assertEquals(EvalComparisonVerdict.UNCHANGED, first.verdict)
        assertEquals(EvalDeltaKind.UNCHANGED, first.deltas.single().kind)
        assertEquals(first.reportDigest, second.reportDigest)
    }

    @Test
    fun `通过变失败判回归失败变通过判改善`() {
        val pass = summary("a".repeat(64), result("tune-csv", EvalStatus.PASS))
        val fail = summary("b".repeat(64), result("tune-csv", EvalStatus.FAIL, "rows 期望 24 实得 23"))
        assertEquals(EvalComparisonVerdict.REGRESSED, EvalComparer.compare(pass, fail).verdict)
        assertEquals(EvalComparisonVerdict.IMPROVED, EvalComparer.compare(fail, pass).verdict)
    }

    @Test
    fun `跳过变通过是改善通过变跳过是回归`() {
        val skip = summary("a".repeat(64), result("holdout-ocr", EvalStatus.SKIP, "NO_OCR_IMAGE_FIXTURE", EvalSplit.HOLDOUT))
        val pass = summary("b".repeat(64), result("holdout-ocr", EvalStatus.PASS, "rows=5", EvalSplit.HOLDOUT))
        assertEquals(EvalComparisonVerdict.IMPROVED, EvalComparer.compare(skip, pass).verdict)
        assertEquals(EvalComparisonVerdict.REGRESSED, EvalComparer.compare(pass, skip).verdict)
    }

    @Test
    fun `同状态不同读数为 changed 不是 unchanged`() {
        val base = summary("a".repeat(64), result("tune-csv", EvalStatus.PASS, "rows=24"))
        val current = summary("b".repeat(64), result("tune-csv", EvalStatus.PASS, "rows=25"))
        val comparison = EvalComparer.compare(base, current)
        assertEquals(EvalComparisonVerdict.CHANGED, comparison.verdict)
        assertEquals(EvalDeltaKind.CHANGED, comparison.deltas.single().kind)
    }

    @Test
    fun `任务集合增减或分档变化不可比不洗成通过`() {
        val base = summary("a".repeat(64), result("tune-csv", EvalStatus.PASS))
        val added = summary("b".repeat(64), result("tune-csv", EvalStatus.PASS), result("tune-json", EvalStatus.PASS))
        val moved = summary("c".repeat(64), result("tune-csv", EvalStatus.PASS, split = EvalSplit.HOLDOUT))
        assertEquals(EvalComparisonVerdict.INCOMPARABLE, EvalComparer.compare(base, added).verdict)
        assertEquals(EvalComparisonVerdict.INCOMPARABLE, EvalComparer.compare(base, moved).verdict)
    }

    @Test
    fun `报告只含摘要字段不泄漏失败原文`() {
        val base = summary("a".repeat(64), result("tune-csv", EvalStatus.PASS, "secret-canary"))
        val current = summary("b".repeat(64), result("tune-csv", EvalStatus.FAIL, "secret-canary"))
        val report = EvalComparer.compare(base, current).report
        assertFalse(report.contains("secret-canary"))
        assertFalse(report.contains("期望"))
        assertTrue(report.contains("tune-csv|TUNE|PASS->FAIL|REGRESSED"))
    }
}
