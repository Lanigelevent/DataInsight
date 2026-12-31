package zcx.datainsight

import android.app.Application
import android.content.Context
import android.content.SharedPreferences
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import zcx.datainsight.cap.device.KeystoreProtector
import zcx.datainsight.cap.device.KeystoreStudioSecretCodec
import zcx.datainsight.platform.LocalServices
import zcx.datainsight.platform.agent.CredentialStore
import zcx.datainsight.platform.agent.FilePrefsStore
import zcx.datainsight.platform.agent.KeyProfiles
import zcx.datainsight.platform.agent.ModelCredential
import zcx.datainsight.platform.analysis.AgentHostAnalysisRunPort
import zcx.datainsight.platform.analysis.AnalysisRunPort
import zcx.datainsight.platform.dataset.DatasetSandbox
import zcx.datainsight.platform.domain.usecase.access.ModelChannelUseCase
import zcx.datainsight.platform.domain.usecase.export.RenderReportExportUseCase

/**
 * P2.8：手写依赖装配（不引 Hilt/Koin）。
 *
 * 只有应用级叶子依赖进这里；ViewModel 持有的状态（`stateFlow`、轮次账本、运行协调器）仍在构造器内建。
 * 测试可继承本类覆写任一 `open` 成员注入替身，再用 `AppViewModel(container)` 构造。
 */
open class AppContainer(val application: Application) {
    open val localServices: LocalServices by lazy {
        LocalServices(application.filesDir, KeystoreStudioSecretCodec())
    }

    open val prefs: SharedPreferences by lazy {
        application.getSharedPreferences("datainsight.ui", Context.MODE_PRIVATE)
    }

    open val accessPrefs: FilePrefsStore by lazy {
        FilePrefsStore(File(application.filesDir, "agent/prefs"))
    }

    open val sandbox: DatasetSandbox by lazy {
        DatasetSandbox(File(application.filesDir.canonicalPath, AppViewModel.SANDBOX_DIR))
    }

    /* I-6（2026-12-29）：凭据槽会被主线程与 IO 协程同时取用（各档案保存/测试/状态读取），
     * HashMap.getOrPut 并发写可能丢条目或抛内部异常；改 ConcurrentHashMap.computeIfAbsent。 */
    open val credentialSlots = ConcurrentHashMap<String, CredentialStore>()

    open fun storeFor(profileId: String): CredentialStore = credentialSlots.computeIfAbsent(profileId) {
        CredentialStore(
            File(application.filesDir, ModelCredential.DIR),
            KeystoreProtector(),
            KeyProfiles.credentialFile(profileId),
        )
    }

    open val modelChannelUseCase = ModelChannelUseCase()

    internal open val renderReportExportUseCase = RenderReportExportUseCase()

    internal open val analysisRunPort: AnalysisRunPort = AgentHostAnalysisRunPort()
}
