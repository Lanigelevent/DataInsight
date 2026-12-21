package zcx.datainsight

import android.app.Application
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import java.io.File
import org.junit.Assert.assertSame
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import zcx.datainsight.platform.agent.FilePrefsStore
import zcx.datainsight.platform.domain.usecase.access.ModelChannelUseCase

@RunWith(AndroidJUnit4::class)
@Config(sdk = [34])
class AppContainerTest {
    @Test
    fun 替身容器可在构造时注入ViewModel() {
        val app = ApplicationProvider.getApplicationContext<Application>()
        val markerChannelUseCase = ModelChannelUseCase()
        val container = object : AppContainer(app) {
            override val modelChannelUseCase = markerChannelUseCase
            override val accessPrefs = FilePrefsStore(File(app.filesDir, "test-agent/prefs"))
        }

        val vm = AppViewModel(container)

        assertSame(markerChannelUseCase, vm.modelChannelUseCase)
        assertSame(container.accessPrefs, vm.accessPrefs)
        assertSame(container.sandbox, vm.sandbox)
        assertSame(container.localServices, vm.localServices)
    }
}