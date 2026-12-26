package com.tappay.qr

import android.app.Activity
import android.content.Intent
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.*
import com.facebook.react.uimanager.ViewManager

/** A single native activity owns preview, analysis and permission for a scan. */
class PaymentQrScannerModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context), ActivityEventListener {
  private var pending: Promise? = null
  init { context.addActivityEventListener(this) }
  override fun getName() = "PaymentQrScanner"

  @ReactMethod
  fun startScan(promise: Promise) { UiThreadUtil.runOnUiThread {
    val activity = reactApplicationContext.currentActivity
    if (activity == null) {
      promise.reject("scanner/no-activity", "Return to TapPay and open the scanner again.")
    } else if (pending != null) {
      promise.reject("scanner/busy", "A scan is already open.")
    } else {
      pending = promise
      try {
        activity.startActivityForResult(Intent(activity, PaymentQrScannerActivity::class.java), REQUEST)
      } catch (error: Exception) {
        pending = null
        promise.reject("scanner/start-failed", "Could not open the scanner.", error)
      }
    }
  } }

  @ReactMethod
  fun cancelScan() { UiThreadUtil.runOnUiThread { PaymentQrScannerActivity.closeActive() } }

  override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
    if (requestCode != REQUEST) return
    val promise = pending ?: return
    pending = null
    val value = data?.getStringExtra("qr")
    if (resultCode == Activity.RESULT_OK && value != null) promise.resolve(value)
    else promise.reject("scanner/cancelled", "Scan closed")
  }
  override fun onNewIntent(intent: Intent) = Unit
  override fun invalidate() {
    reactApplicationContext.removeActivityEventListener(this)
    pending?.reject("scanner/cancelled", "Scanner closed")
    pending = null
    cancelScan()
    super.invalidate()
  }
  companion object { const val REQUEST = 29071 }
}

class PaymentQrScannerPackage : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> = listOf(PaymentQrScannerModule(context))
  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}
