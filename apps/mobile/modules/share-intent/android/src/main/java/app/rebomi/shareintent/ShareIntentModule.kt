package app.rebomi.shareintent

import android.content.Intent
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * 다른 앱이 공유 메뉴로 넘긴 글을 자바스크립트로 건넨다 (capture.md CAP-4).
 *
 * 글을 해석하고 저장하는 것은 자바스크립트가 한다 — 여기는 인텐트를 읽고, 다 끝났을 때
 * 앱을 뒤로 보내 원래 앱으로 돌아가게 하는 일만 한다.
 */
class ShareIntentModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("RebomiShareIntent")

    Events("onShare")

    // 앱을 띄운 공유. 한 번 읽으면 비운다 — 화면을 다시 그려도 같은 것을 또 저장하지 않는다.
    Function("takePending") {
      val activity = appContext.currentActivity
      val share = read(activity?.intent)
      if (share != null) activity?.intent = Intent(Intent.ACTION_MAIN)
      share
    }

    // 앱을 끝내지 않고 뒤로 보낸다. 공유를 시작한 앱이 다시 앞에 온다.
    Function("leave") {
      val activity = appContext.currentActivity
      activity?.runOnUiThread { activity.moveTaskToBack(true) }
      Unit
    }

    // 앱이 이미 떠 있을 때 들어온 공유.
    OnNewIntent { intent ->
      val share = read(intent)
      if (share != null) sendEvent("onShare", share)
    }
  }

  private fun read(intent: Intent?): Map<String, String?>? {
    if (intent?.action != Intent.ACTION_SEND) return null
    if (intent.type?.startsWith("text/") != true) return null
    val text = intent.getStringExtra(Intent.EXTRA_TEXT) ?: return null
    return mapOf("text" to text, "subject" to intent.getStringExtra(Intent.EXTRA_SUBJECT))
  }
}
