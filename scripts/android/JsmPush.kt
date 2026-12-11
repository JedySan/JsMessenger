// Push-уведомления JsMessenger на Android (Firebase Cloud Messaging + шлюз Sygnal на jsmessenger.ru).
// Копируется в сгенерированный проект скриптом scripts/android-patch.mjs, только если есть google-services.json.
package io.github.jedysan.jsmessenger

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.webkit.WebView
import androidx.core.app.NotificationManagerCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ProcessLifecycleOwner
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.google.firebase.messaging.FirebaseMessaging
import org.json.JSONObject

object JsmPush {
  private const val PREFS = "jsm_push"
  const val EXTRA_ROOM = "jsm_room"
  const val EXTRA_USER = "jsm_user"

  fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  /** Приложение на экране — уведомления показывает оно само (из синхронизации), а не push. */
  fun isForeground(): Boolean =
    ProcessLifecycleOwner.get().lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)

  /** Запросить токен FCM (при первом запуске и если он сменился). */
  fun refreshToken(ctx: Context) {
    try {
      FirebaseMessaging.getInstance().token.addOnCompleteListener { t ->
        if (t.isSuccessful && t.result != null) prefs(ctx).edit().putString("token", t.result).apply()
      }
    } catch (_: Throwable) {
      // Firebase не настроен — уведомления только при открытом приложении
    }
  }

  /** Нажали на уведомление — запомнить, какой чат открыть (приложение заберёт через мост). */
  fun onIntent(ctx: Context, intent: Intent?) {
    val room = intent?.getStringExtra(EXTRA_ROOM) ?: return
    prefs(ctx).edit()
      .putString("open_room", room)
      .putString("open_user", intent.getStringExtra(EXTRA_USER) ?: "")
      .apply()
  }

  fun clearAll(ctx: Context) {
    NotificationManagerCompat.from(ctx).cancelAll()
  }

  /**
   * Мост для приложения: JsmPushNative.postMessage(JSON) → ответ тем же JSON с полем id.
   * Только для страниц самого приложения (http(s)://tauri.localhost) — виджеты и плагины в iframe
   * с других адресов до него не дотянутся.
   */
  fun attach(activity: Activity, webView: WebView) {
    if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return
    val ctx = activity.applicationContext
    WebViewCompat.addWebMessageListener(
      webView,
      "JsmPushNative",
      setOf("http://tauri.localhost", "https://tauri.localhost"),
    ) { _, message, _, isMainFrame, reply ->
      if (!isMainFrame) return@addWebMessageListener
      val req = try { JSONObject(message.data ?: "{}") } catch (_: Throwable) { return@addWebMessageListener }
      val out = JSONObject().put("id", req.optString("id"))
      val p = prefs(ctx)
      when (req.optString("op")) {
        "token" -> {
          if (p.getString("token", null) == null) refreshToken(ctx)
          out.put("token", p.getString("token", "") ?: "")
        }
        "setAccount" -> {
          val user = req.optString("user")
          if (user.startsWith("@")) {
            p.edit().putString(
              "acc:$user",
              JSONObject().put("hs", req.optString("hs")).put("token", req.optString("accessToken")).toString(),
            ).apply()
          }
          out.put("ok", true)
        }
        "removeAccount" -> {
          p.edit().remove("acc:${req.optString("user")}").apply()
          out.put("ok", true)
        }
        "takeOpenRoom" -> {
          out.put("room", p.getString("open_room", "") ?: "").put("user", p.getString("open_user", "") ?: "")
          p.edit().remove("open_room").remove("open_user").apply()
        }
        "clear" -> {
          clearAll(ctx)
          out.put("ok", true)
        }
        else -> out.put("error", "unknown op")
      }
      reply.postMessage(out.toString())
    }
  }

  fun account(ctx: Context, user: String?): Pair<String, String>? {
    if (user.isNullOrEmpty()) return null
    val raw = prefs(ctx).getString("acc:$user", null) ?: return null
    return try {
      val j = JSONObject(raw)
      j.getString("hs").trimEnd('/') to j.getString("token")
    } catch (_: Throwable) { null }
  }

  fun enc(s: String): String = Uri.encode(s)
}
