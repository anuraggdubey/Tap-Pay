package com.tappay.qr

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.view.Gravity
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.camera.core.CameraSelector
import androidx.camera.core.CameraState
import androidx.camera.core.ExperimentalGetImage
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.camera.core.Preview
import androidx.core.content.ContextCompat
import com.google.mlkit.vision.barcode.BarcodeScannerOptions
import com.google.mlkit.vision.barcode.BarcodeScanning
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.common.InputImage
import com.tappay.BuildConfig
import java.lang.ref.WeakReference
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/** Plain CameraX preview + bundled QR analysis, independent of React view/session lifetimes. */
open class PaymentQrScannerActivity : AppCompatActivity() {
  private lateinit var preview: PreviewView
  private lateinit var status: TextView
  private lateinit var retry: Button
  private var provider: ProcessCameraProvider? = null
  private var analysis: ImageAnalysis? = null
  private var previewUseCase: Preview? = null
  private val executor = Executors.newSingleThreadExecutor()
  private val completed = AtomicBoolean(false)
  private val scannerDelegate = lazy { BarcodeScanning.getClient(BarcodeScannerOptions.Builder().setBarcodeFormats(Barcode.FORMAT_QR_CODE).build()) }
  private val scanner by scannerDelegate
  @Volatile private var scanGeneration = 0
  private fun dp(value: Int) = (value * resources.displayMetrics.density).toInt()

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    active = WeakReference(this)
    if (!BuildConfig.DEBUG) window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
    setResult(Activity.RESULT_CANCELED)
    val root = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setBackgroundColor(Color.rgb(13, 15, 17))
      setPadding(dp(24), dp(48), dp(24), dp(32))
    }
    root.addView(TextView(this).apply { text = "Scan payment QR"; textSize = 22f; setTextColor(Color.WHITE); setPadding(dp(8), dp(8), dp(8), dp(24)) })
    preview = PreviewView(this).apply { implementationMode = PreviewView.ImplementationMode.COMPATIBLE; scaleType = PreviewView.ScaleType.FILL_CENTER }
    root.addView(preview, LinearLayout.LayoutParams(-1, 0, 1f))
    status = TextView(this).apply { textSize = 15f; setTextColor(Color.WHITE); gravity = Gravity.CENTER; setPadding(dp(12), dp(24), dp(12), dp(20)) }
    root.addView(status)
    retry = Button(this).apply { text = "Retry camera"; setOnClickListener { openCamera() } }
    root.addView(retry)
    root.addView(Button(this).apply { text = "Close / paste payment link"; setOnClickListener { finish() } })
    setContentView(root)
    openCamera()
  }

  protected open fun openCamera() {
    if (isFinishing || isDestroyed) return
    if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
      status.text = "Allow camera access to scan a payment."
      requestPermissions(arrayOf(Manifest.permission.CAMERA), PERMISSION)
      return
    }
    val generation = ++scanGeneration
    releaseCamera()
    status.text = "Starting camera…"
    retry.isEnabled = false
    val future = ProcessCameraProvider.getInstance(this)
    future.addListener({
      if (generation != scanGeneration || isFinishing || isDestroyed) return@addListener
      try {
        val cameraProvider = future.get()
        provider = cameraProvider
        val selector = when {
          cameraProvider.hasCamera(CameraSelector.DEFAULT_BACK_CAMERA) -> CameraSelector.DEFAULT_BACK_CAMERA
          cameraProvider.hasCamera(CameraSelector.DEFAULT_FRONT_CAMERA) -> CameraSelector.DEFAULT_FRONT_CAMERA
          else -> throw IllegalStateException("No camera is available on this device")
        }
        val previewOutput = Preview.Builder().build().also { it.surfaceProvider = preview.surfaceProvider }
        val analyzer = ImageAnalysis.Builder().setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST).build()
        analyzer.setAnalyzer(executor) { frame -> analyzeFrame(frame, generation) }
        analysis = analyzer
        previewUseCase = previewOutput
        val camera = cameraProvider.bindToLifecycle(this, selector, previewOutput, analyzer)
        camera.cameraInfo.cameraState.observe(this) { state ->
          if (generation != scanGeneration || completed.get()) return@observe
          state.error?.let { status.text = cameraErrorMessage(it.code) }
          if (state.type == CameraState.Type.OPEN) status.text = "Point the camera at a TapPay payment QR."
        }
        retry.isEnabled = true
      } catch (error: Exception) {
        releaseCamera()
        status.text = "Camera setup failed (${error.javaClass.simpleName}). Tap Retry camera."
        retry.isEnabled = true
      }
    }, ContextCompat.getMainExecutor(this))
  }

  @androidx.annotation.OptIn(ExperimentalGetImage::class)
  private fun analyzeFrame(frame: ImageProxy, generation: Int) {
    val image = frame.image
    if (image == null || completed.get() || generation != scanGeneration) { frame.close(); return }
    try {
      scanner.process(InputImage.fromMediaImage(image, frame.imageInfo.rotationDegrees))
        .addOnSuccessListener { codes ->
          if (generation != scanGeneration || isFinishing || isDestroyed) return@addOnSuccessListener
          val value = codes.mapNotNull { it.rawValue }.firstOrNull { isPaymentCandidate(it) }
          if (value != null && completed.compareAndSet(false, true)) {
            setResult(Activity.RESULT_OK, Intent().putExtra("qr", value))
            releaseCamera()
            finish()
          } else if (codes.isNotEmpty()) status.text = "This QR is not a Solana payment. Try a TapPay wallet or payment QR."
        }
        .addOnFailureListener {
          if (generation == scanGeneration && !isFinishing && !isDestroyed) status.text = "QR reader could not process this frame. Hold the code steady or retry."
        }
        .addOnCompleteListener { frame.close() }
    } catch (_: Exception) { frame.close() }
  }

  private fun releaseCamera() {
    analysis?.clearAnalyzer()
    val outputs = listOfNotNull(analysis, previewUseCase).toTypedArray()
    if (outputs.isNotEmpty()) provider?.unbind(*outputs)
    analysis = null
    previewUseCase = null
  }

  override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
    super.onRequestPermissionsResult(requestCode, permissions, grantResults)
    if (requestCode != PERMISSION) return
    if (grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED) openCamera()
    else {
      status.text = "Camera access is off. Allow it in TapPay app settings, then retry."
      retry.text = "Open camera settings"
      retry.setOnClickListener { startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName"))) }
    }
  }

  override fun onResume() {
    super.onResume()
    if (::retry.isInitialized && retry.text == "Open camera settings" && ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
      retry.text = "Retry camera"
      retry.setOnClickListener { openCamera() }
      openCamera()
    }
  }

  override fun onDestroy() {
    scanGeneration++
    releaseCamera()
    if (scannerDelegate.isInitialized()) scanner.close()
    executor.shutdown()
    if (active?.get() === this) active = null
    super.onDestroy()
  }

  companion object {
    private const val PERMISSION = 29072
    private var active: WeakReference<PaymentQrScannerActivity>? = null
    fun closeActive() { active?.get()?.finish() }
    fun isPaymentCandidate(value: String): Boolean = value.length <= 8192 && (value.startsWith("solana:") || value.matches(Regex("^[1-9A-HJ-NP-Za-km-z]{32,44}$")))
    fun cameraErrorMessage(code: Int): String = when (code) {
      CameraState.ERROR_CAMERA_IN_USE, CameraState.ERROR_MAX_CAMERAS_IN_USE -> "The camera is busy. Close another camera app or wait, then retry. (camera/$code)"
      CameraState.ERROR_CAMERA_DISABLED -> "Camera access is disabled in your phone's privacy or administrator settings. (camera/$code)"
      else -> "Camera session error (camera/$code). Tap Retry camera."
    }
  }
}
