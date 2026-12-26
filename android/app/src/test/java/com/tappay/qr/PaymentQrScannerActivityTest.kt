package com.tappay.qr

import android.app.Application
import android.widget.Button
import androidx.camera.core.CameraState
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, application = Application::class, sdk = [28])
class PaymentQrScannerActivityTest {
  class TestActivity : PaymentQrScannerActivity() {
    var opens = 0
    override fun onCreate(savedInstanceState: android.os.Bundle?) {
      setTheme(androidx.appcompat.R.style.Theme_AppCompat)
      super.onCreate(savedInstanceState)
    }
    override fun openCamera() { opens++ }
  }

  @Test fun nativeScreenOpensOnceAndCloseDoesNotReturnAPayment() {
    val controller = Robolectric.buildActivity(TestActivity::class.java).setup()
    val activity = controller.get()
    assertEquals(1, activity.opens)
    val root = activity.window.decorView
    fun buttons(view: android.view.View): List<Button> = when (view) {
      is Button -> listOf(view)
      is android.view.ViewGroup -> (0 until view.childCount).flatMap { buttons(view.getChildAt(it)) }
      else -> emptyList()
    }
    buttons(root).first { it.text == "Retry camera" }.performClick()
    assertEquals(2, activity.opens)
    buttons(root).first { it.text == "Close / paste payment link" }.performClick()
    assertTrue(activity.isFinishing)
    controller.pause().stop().destroy()
  }

  @Test fun unrelatedAndOversizedCodesAreRejectedBeforeReturningToReact() {
    assertFalse(PaymentQrScannerActivity.isPaymentCandidate("https://unrelated.example"))
    assertFalse(PaymentQrScannerActivity.isPaymentCandidate("solana:" + "a".repeat(9000)))
    assertTrue(PaymentQrScannerActivity.isPaymentCandidate("11111111111111111111111111111111"))
    assertTrue(PaymentQrScannerActivity.isPaymentCandidate("solana:11111111111111111111111111111111?cluster=devnet"))
  }

  @Test fun onlyActualCameraContentionIsLabeledBusy() {
    assertTrue(PaymentQrScannerActivity.cameraErrorMessage(CameraState.ERROR_CAMERA_IN_USE).contains("busy"))
    assertFalse(PaymentQrScannerActivity.cameraErrorMessage(CameraState.ERROR_STREAM_CONFIG).contains("busy"))
    assertTrue(PaymentQrScannerActivity.cameraErrorMessage(CameraState.ERROR_CAMERA_DISABLED).contains("disabled"))
  }
}
