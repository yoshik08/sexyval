package xyz.yoshik.sexyval

import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

/**
 * SexyVal's notifications (docs/android-design.md C8): one channel per kind so each can be turned off in Android's
 * settings, the wordmark glyph as the small icon, and a tap that opens the screen the notification is about
 * (a desktop `nav` string, handed to the web app by SvNotifyPlugin).
 */
object Notify {
    const val EXTRA_NAV = "xyz.yoshik.sexyval.NAV"

    /** Ids never change: Android keeps the user's per-channel choices by id. Only kinds the app sends today. */
    private class Channel(val id: String, val name: String, val description: String, val importance: Int)

    private val CHANNELS = listOf(
        Channel("store", "Store & watchlist", "A skin on your watchlist is in your store, or a new bundle is out", NotificationManager.IMPORTANCE_DEFAULT),
        Channel("friends", "Friends", "A friend you watch comes online or starts a match", NotificationManager.IMPORTANCE_DEFAULT),
        Channel("updates", "Updates", "A new version of SexyVal is ready to install", NotificationManager.IMPORTANCE_LOW),
        Channel("account", "Account", "Riot asked an account to sign in again", NotificationManager.IMPORTANCE_DEFAULT),
        Channel("match", "Match found", "Your match was found on the PC", NotificationManager.IMPORTANCE_HIGH),
        Channel("live", "Agent select and match", "What's happening in your current match", NotificationManager.IMPORTANCE_LOW),
        Channel("watch", "Live watch", "Shown while SexyVal watches for your match on the PC", NotificationManager.IMPORTANCE_MIN),
    )

    fun channelKnown(id: String?): Boolean = CHANNELS.any { it.id == id }

    fun createChannels(context: Context) {
        val nm = context.getSystemService(NotificationManager::class.java) ?: return
        for (c in CHANNELS) {
            nm.createNotificationChannel(NotificationChannel(c.id, c.name, c.importance).apply { description = c.description })
        }
    }

    /** Android 13+ asks for the permission; older versions only have the app-wide switch in settings. */
    fun allowed(context: Context): Boolean {
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return false
        return Build.VERSION.SDK_INT < 33 || ContextCompat.checkSelfPermission(context, android.Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
    }

    /**
     * Posts (or replaces, with the same `tag`) a notification. Returns false when notifications are off. `nav` is
     * one of the app's own destinations (NotifyRules.navAllowed); anything else just opens the app.
     */
    @SuppressLint("MissingPermission") // allowed() checks POST_NOTIFICATIONS first; a late revoke is caught below
    /** Extras for the match notices (shared/liveNotify.ts): ongoing, a countdown to `countdownTo`, an accent colour. */
    data class Live(val ongoing: Boolean = false, val countdownTo: Long? = null, val color: Int? = null, val picture: android.graphics.Bitmap? = null)

    fun post(context: Context, channel: String, title: String, body: String, nav: String?, tag: String?, live: Live = Live()): Boolean {
        if (!allowed(context) || !channelKnown(channel)) return false
        createChannels(context)
        val key = tag ?: "$channel:$title"
        val id = key.hashCode()
        val open = Intent(context, MainActivity::class.java)
            .setAction(Intent.ACTION_MAIN)
            .addCategory(Intent.CATEGORY_LAUNCHER)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        if (nav != null && NotifyRules.navAllowed(nav)) open.putExtra(EXTRA_NAV, nav)
        val tap = PendingIntent.getActivity(context, id, open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val b = NotificationCompat.Builder(context, channel)
            .setSmallIcon(R.drawable.ic_stat_sexyval)
            .setColor(live.color ?: 0xFFF5F5F7.toInt())
            .setContentTitle(title.take(120))
            .setContentText(body.take(400))
            .setStyle(NotificationCompat.BigTextStyle().bigText(body.take(1000)))
            .setContentIntent(tap)
            .setAutoCancel(!live.ongoing)
            .setOnlyAlertOnce(true)
        live.picture?.let { b.setStyle(NotificationCompat.BigPictureStyle().bigPicture(it).setSummaryText(body.take(200))) }
        if (channel == "match") b.setCategory(NotificationCompat.CATEGORY_EVENT).setPriority(NotificationCompat.PRIORITY_HIGH)
        if (live.ongoing) {
            // Android 16+ may show it as a Live Update (status-bar chip, top of the shade): it asks, the system
            // decides (POST_PROMOTED_NOTIFICATIONS in the manifest). Everywhere else it's a plain ongoing notification.
            // The request is Notification.EXTRA_REQUEST_PROMOTED_ONGOING (API 36.1); set as its string key because the
            // androidx.core this app resolves predates NotificationCompat.Builder.setRequestPromotedOngoing.
            b.setOngoing(true).setCategory(NotificationCompat.CATEGORY_STATUS).addExtras(Bundle().apply { putBoolean("android.requestPromotedOngoing", true) })
            val end = live.countdownTo
            if (end != null && end > System.currentTimeMillis()) {
                b.setWhen(end).setShowWhen(true).setUsesChronometer(true).setChronometerCountDown(true)
            }
        }
        val n = b.build()
        return try {
            NotificationManagerCompat.from(context).notify(key, 1, n)
            true
        } catch (_: SecurityException) {
            false // the permission was revoked between the check and the post
        }
    }
}

/** Removes a notification posted with this tag (the match notice once the game is back in the menus). */
fun Notify.cancel(context: Context, tag: String) {
    NotificationManagerCompat.from(context).cancel(tag, 1)
}

/**
 * The watchlist notification's picture (design spec C8): the skin's art on its tier's glow, on black, 2:1. Off the
 * main thread only (it may download the art; the same cache, hosts and grey-X guard as the widget).
 */
fun Notify.skinPicture(context: Context, image: String?, colorHex: String?): android.graphics.Bitmap? {
    val url = WidgetRules.remoteImage(image) ?: return null
    val bytes = SvMedia(context.cacheDir).imageBytes(url, true) ?: return null
    val art = android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: return null
    val w = 1024
    val h = 512
    val out = android.graphics.Bitmap.createBitmap(w, h, android.graphics.Bitmap.Config.ARGB_8888)
    val c = android.graphics.Canvas(out)
    c.drawColor(android.graphics.Color.BLACK)
    val glow = WidgetRules.color(colorHex) ?: 0xFF5A2A4A.toInt()
    val paint = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply {
        shader = android.graphics.RadialGradient(w / 2f, h / 2f, h * 0.9f, android.graphics.Color.argb(120, android.graphics.Color.red(glow), android.graphics.Color.green(glow), android.graphics.Color.blue(glow)), android.graphics.Color.TRANSPARENT, android.graphics.Shader.TileMode.CLAMP)
    }
    c.drawRect(0f, 0f, w.toFloat(), h.toFloat(), paint)
    val scale = minOf(w * 0.78f / art.width, h * 0.7f / art.height)
    val dw = art.width * scale
    val dh = art.height * scale
    c.drawBitmap(art, null, android.graphics.RectF((w - dw) / 2, (h - dh) / 2, (w + dw) / 2, (h + dh) / 2), android.graphics.Paint(android.graphics.Paint.FILTER_BITMAP_FLAG or android.graphics.Paint.ANTI_ALIAS_FLAG))
    art.recycle()
    return out
}

/** The atk/def accents (tailwind.config.cjs) for the match notice. */
fun Notify.accent(side: String?): Int? = when (side) {
    "atk" -> 0xFFFF6B61.toInt()
    "def" -> 0xFF5AD8C6.toInt()
    else -> null
}

/** A service's own ongoing notification, updated in place (no permission check: Android shows it or hides it). */
@SuppressLint("MissingPermission")
fun Notify.notifyRaw(context: Context, id: Int, n: android.app.Notification) {
    try {
        NotificationManagerCompat.from(context).notify(id, n)
    } catch (_: SecurityException) {
        // notifications off: the service keeps running, its line just isn't shown
    }
}

/** Pure rules for notifications, free of Android types (JVM unit tests). */
object NotifyRules {
    /** The desktop's nav strings (App.tsx onNav): a view, optionally ":" and a tab or a PUUID. */
    fun navAllowed(nav: String?): Boolean = nav != null && nav.length <= 80 && Regex("^[a-z]{2,16}(:[A-Za-z0-9-]{1,64})?$").matches(nav)
}
