package com.tappay

import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.os.Build
import android.provider.Settings
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class DeviceAuthModule(reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  override fun getName(): String = "DeviceAuth"

  @ReactMethod
  fun openBiometricSettings(promise: Promise) {
    try {
      val action = if (Build.VERSION.SDK_INT >= 30) Settings.ACTION_BIOMETRIC_ENROLL else Settings.ACTION_SECURITY_SETTINGS
      val intent = Intent(action).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      reactApplicationContext.startActivity(intent)
      promise.resolve(true)
    } catch (error: Exception) {
      promise.reject("DEVICE_AUTH_UNAVAILABLE", "Open your phone Settings to enroll fingerprint or face unlock", error)
    }
  }

  @ReactMethod
  fun isDeviceSecure(promise: Promise) {
    try {
      val keyguard = reactApplicationContext.getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager
      promise.resolve(keyguard.isDeviceSecure)
    } catch (error: Exception) {
      promise.reject("DEVICE_AUTH_UNAVAILABLE", "Could not check device authentication", error)
    }
  }
}
