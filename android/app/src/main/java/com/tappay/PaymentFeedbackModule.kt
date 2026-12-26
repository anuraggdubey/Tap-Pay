package com.tappay

import android.speech.tts.TextToSpeech
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.util.Locale

/** Optional offline speech. Failure never changes payment state. */
class PaymentFeedbackModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  private var engine: TextToSpeech? = null
  private var ready = false
  private var pending: String? = null
  override fun getName() = "PaymentFeedback"

  @ReactMethod
  fun speak(message: String) {
    if (message.length > 160) return
    reactApplicationContext.runOnUiQueueThread {
      pending = message
      if (engine == null) {
        engine = TextToSpeech(reactApplicationContext) { status ->
          if (status == TextToSpeech.SUCCESS) {
            val offline = engine?.voices?.firstOrNull { !it.isNetworkConnectionRequired && it.locale.language == Locale.ENGLISH.language }
            if (offline != null) { engine?.voice = offline; ready = true; playPending() }
          }
        }
      } else playPending()
    }
  }
  private fun playPending() {
    if (!ready) return
    val message = pending ?: return
    pending = null
    engine?.speak(message, TextToSpeech.QUEUE_FLUSH, null, "tappay-verified-payment")
  }
  override fun invalidate() { engine?.stop(); engine?.shutdown(); engine = null; pending = null; ready = false; super.invalidate() }
}
