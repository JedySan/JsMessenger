// Приём push-уведомлений: шлюз присылает только ID события и комнаты, остальное — с Matrix-сервера.
package io.github.jedysan.jsmessenger

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

class JsmPushService : FirebaseMessagingService() {
  companion object {
    const val CHANNEL = "jsm_messages"
    const val CHANNEL_CALLS = "jsm_calls"
  }

  override fun onNewToken(token: String) {
    JsmPush.prefs(this).edit().putString("token", token).apply()
  }

  override fun onMessageReceived(msg: RemoteMessage) {
    val d = msg.data
    val roomId = d["room_id"] ?: return
    val unread = d["unread"]?.toIntOrNull()
    val eventId = d["event_id"]
    // всё прочитано (на другом устройстве) — убрать уведомление чата
    if (eventId.isNullOrEmpty()) {
      if (unread == 0) NotificationManagerCompat.from(this).cancel(roomId.hashCode())
      return
    }
    if (JsmPush.isForeground()) return
    val user = d["jsm_user"]
    val acc = JsmPush.account(this, user)

    var title = getString(R.string.app_name)
    var text = "Новое сообщение"
    var call = false
    if (acc != null) {
      val (hs, token) = acc
      val ev = get(hs, token, "/_matrix/client/v3/rooms/${JsmPush.enc(roomId)}/event/${JsmPush.enc(eventId)}")
      if (ev != null) {
        val sender = ev.optString("sender")
        val senderName = get(hs, token, "/_matrix/client/v3/rooms/${JsmPush.enc(roomId)}/state/m.room.member/${JsmPush.enc(sender)}")
          ?.optString("displayname")?.takeIf { it.isNotEmpty() } ?: sender.removePrefix("@").substringBefore(":")
        val roomName = get(hs, token, "/_matrix/client/v3/rooms/${JsmPush.enc(roomId)}/state/m.room.name/")
          ?.optString("name")?.takeIf { it.isNotEmpty() }
        val type = ev.optString("type")
        val content = ev.optJSONObject("content") ?: JSONObject()
        call = type == "m.call.invite" || type.endsWith("rtc.notification") || type == "m.rtc.notification"
        text = when {
          call -> "Входящий звонок"
          type == "m.room.encrypted" -> "Новое сообщение"
          type == "m.room.message" -> when (content.optString("msgtype")) {
            "m.image" -> "Фото"
            "m.video" -> "Видео"
            "m.audio" -> "Голосовое сообщение"
            "m.file" -> "Файл"
            else -> content.optString("body").take(300).ifEmpty { "Новое сообщение" }
          }
          type == "m.room.member" -> "Приглашение в чат"
          else -> "Новое сообщение"
        }
        if (roomName != null && roomName != senderName) {
          title = roomName
          text = "$senderName: $text"
        } else {
          title = senderName
        }
      }
    }
    show(roomId, user, title, text, unread, call)
  }

  private fun get(hs: String, token: String, path: String): JSONObject? = try {
    val c = URL(hs + path).openConnection() as HttpURLConnection
    c.connectTimeout = 7000
    c.readTimeout = 7000
    c.setRequestProperty("Authorization", "Bearer $token")
    try {
      if (c.responseCode == 200) JSONObject(c.inputStream.bufferedReader().readText()) else null
    } finally {
      c.disconnect()
    }
  } catch (_: Throwable) { null }

  private fun show(roomId: String, user: String?, title: String, text: String, unread: Int?, call: Boolean) {
    val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (Build.VERSION.SDK_INT >= 26) {
      nm.createNotificationChannel(NotificationChannel(CHANNEL, "Сообщения", NotificationManager.IMPORTANCE_HIGH))
      nm.createNotificationChannel(NotificationChannel(CHANNEL_CALLS, "Звонки", NotificationManager.IMPORTANCE_HIGH))
    }
    val open = Intent(this, MainActivity::class.java).apply {
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
      putExtra(JsmPush.EXTRA_ROOM, roomId)
      putExtra(JsmPush.EXTRA_USER, user ?: "")
    }
    val pi = PendingIntent.getActivity(this, roomId.hashCode(), open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    val n = NotificationCompat.Builder(this, if (call) CHANNEL_CALLS else CHANNEL)
      .setSmallIcon(applicationInfo.icon)
      .setContentTitle(title)
      .setContentText(text)
      .setStyle(NotificationCompat.BigTextStyle().bigText(text))
      .setCategory(if (call) NotificationCompat.CATEGORY_CALL else NotificationCompat.CATEGORY_MESSAGE)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setAutoCancel(true)
      .setContentIntent(pi)
      .apply { if (unread != null && unread > 1) setNumber(unread) }
      .build()
    try {
      NotificationManagerCompat.from(this).notify(roomId.hashCode(), n)
    } catch (_: SecurityException) {
      // уведомления запрещены в настройках телефона
    }
  }
}
