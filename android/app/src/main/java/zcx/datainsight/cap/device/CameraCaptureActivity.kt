package zcx.datainsight.cap.device

import android.util.Log

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.widget.Button
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.ImageCapture
import androidx.camera.core.ImageCaptureException
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import zcx.datainsight.platform.DeviceCapWording
import zcx.datainsight.platform.ExportShare
import java.io.File
import java.util.concurrent.Executor

/**
 * CameraX 直拍供给（D-061 DC-1，用户拍板修订 D-056）。拍一张→回 FileProvider Uri→喂现有 OCR 预览确认链。
 * 只申请 CAMERA；不申请存储/读媒体。临时件落 files/capture/（窄 FileProvider 路径），识别后由 OCR 链留存纪律处理。
 */
class CameraCaptureActivity : ComponentActivity() {

    private lateinit var imageCapture: ImageCapture
    private lateinit var previewView: PreviewView

    private val permission =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            if (granted) startCamera() else deny()
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        previewView = PreviewView(this)
        val shoot = Button(this).apply { text = DeviceCapWording.Camera.ENTRY }
        val root = FrameLayout(this).apply {
            addView(previewView, FrameLayout.LayoutParams(-1, -1))
            addView(shoot, FrameLayout.LayoutParams(-2, -2, android.view.Gravity.BOTTOM or android.view.Gravity.CENTER_HORIZONTAL))
        }
        setContentView(root)
        shoot.setOnClickListener { takePicture() }

        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            startCamera()
        } else {
            permission.launch(Manifest.permission.CAMERA)
        }
    }

    private fun deny() {
        Toast.makeText(this, DeviceCapWording.Camera.DENIED, Toast.LENGTH_LONG).show()
        setResult(RESULT_CANCELED)
        finish()
    }

    private fun startCamera() {
        val future = ProcessCameraProvider.getInstance(this)
        future.addListener({
            try {
                val provider = future.get()
                val preview = Preview.Builder().build().also { it.setSurfaceProvider(previewView.surfaceProvider) }
                imageCapture = ImageCapture.Builder().build()
                provider.unbindAll()
                provider.bindToLifecycle(this, androidx.camera.core.CameraSelector.DEFAULT_BACK_CAMERA, preview, imageCapture)
            } catch (e: Exception) {
                Log.w("DataInsight", "camera start failed", e)
                Toast.makeText(this, DeviceCapWording.Camera.NO_CAMERA, Toast.LENGTH_LONG).show()
                setResult(RESULT_CANCELED)
                finish()
            }
        }, mainExecutor())
    }

    private fun mainExecutor(): Executor = ContextCompat.getMainExecutor(this)

    private fun takePicture() {
        if (!::imageCapture.isInitialized) return
        val dir = File(filesDir, "capture").apply { mkdirs() }
        val target = File(dir, "di-cam-${System.currentTimeMillis()}.jpg")
        val options = ImageCapture.OutputFileOptions.Builder(target).build()
        imageCapture.takePicture(options, mainExecutor(), object : ImageCapture.OnImageSavedCallback {
            override fun onImageSaved(output: ImageCapture.OutputFileResults) {
                val uri = ExportShare.uriOf(this@CameraCaptureActivity, target)
                setResult(RESULT_OK, Intent().setData(uri))
                finish()
            }

            override fun onError(exception: ImageCaptureException) {
                target.delete()
                Toast.makeText(this@CameraCaptureActivity, DeviceCapWording.Camera.CANCELLED, Toast.LENGTH_SHORT).show()
                setResult(RESULT_CANCELED)
                finish()
            }
        })
    }

    override fun onBackPressed() {
        setResult(RESULT_CANCELED)
        super.onBackPressed()
    }
}
