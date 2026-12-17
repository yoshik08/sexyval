package xyz.yoshik.sexyval

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RadialGradient
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import android.os.Bundle
import android.os.SystemClock
import android.text.TextPaint
import android.text.TextUtils
import android.widget.RemoteViews
import java.io.File
import java.io.FileOutputStream
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * The home-screen Store widget (docs/android-design.md C8; the look of the separate Store widget app): a black
 * rounded card with today's four skins on their tier's glow and their names in Archivo, a refresh circle top right.
 * 4×2 shows names, 2×2 and a row of four show the pictures only. Tap opens the Store; refresh asks StoreWorker for a
 * new copy. Drawn into one bitmap so the font and glows look the same on every launcher.
 */
class StoreWidgetProvider : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        StoreWidget.render(context, ids, fetchImages = false)
        StoreScheduler.sync(context)
        // Pictures the cache doesn't have yet are fetched off the main thread, then everything is redrawn.
        StoreScheduler.renderSoon(context)
    }

    override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: Bundle) {
        StoreWidget.render(context, intArrayOf(id), fetchImages = false)
    }

    override fun onEnabled(context: Context) {
        StoreScheduler.sync(context)
        StoreScheduler.refreshNow(context)
    }

    override fun onDisabled(context: Context) {
        StoreScheduler.sync(context)
    }

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == ACTION_REFRESH) {
            StoreWidget.refreshing = System.currentTimeMillis()
            StoreWidget.renderAll(context, fetchImages = false)
            StoreScheduler.refreshNow(context)
            return
        }
        super.onReceive(context, intent)
    }

    companion object {
        const val ACTION_REFRESH = "xyz.yoshik.sexyval.WIDGET_REFRESH"
    }
}

/** The Night Market widget: the same drawing with the six night offers (StoreWidget.render night = true). */
class NightWidgetProvider : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        StoreWidget.render(context, ids, fetchImages = false, night = true)
        StoreScheduler.renderSoon(context)
    }

    override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: Bundle) {
        StoreWidget.render(context, intArrayOf(id), fetchImages = false, night = true)
    }
}

object StoreWidget {
    /** When the refresh button was last tapped (an "Updating…" note until the refresh lands or 2 minutes pass). */
    @Volatile
    var refreshing = 0L

    fun ids(context: Context): IntArray =
        AppWidgetManager.getInstance(context).getAppWidgetIds(ComponentName(context, StoreWidgetProvider::class.java))

    fun count(context: Context): Int = ids(context).size

    /** `fetchImages` downloads missing pictures: only off the main thread (StoreWorker, SvWidgetPlugin's executor). */
    fun renderAll(context: Context, fetchImages: Boolean) {
        val ids = ids(context)
        if (ids.isNotEmpty()) render(context, ids, fetchImages)
        val nights = AppWidgetManager.getInstance(context).getAppWidgetIds(ComponentName(context, NightWidgetProvider::class.java))
        if (nights.isNotEmpty()) render(context, nights, fetchImages, night = true)
        if (context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) writePreviews(context, fetchImages)
    }

    private val CELLS = intArrayOf(R.id.cell0, R.id.cell1, R.id.cell2, R.id.cell3)
    private val NIGHT_CELLS = intArrayOf(R.id.cell0, R.id.cell1, R.id.cell2, R.id.cell3, R.id.cell4, R.id.cell5)

    fun render(context: Context, ids: IntArray, fetchImages: Boolean, night: Boolean = false) {
        val manager = AppWidgetManager.getInstance(context)
        val cfg = WidgetData.config(context)
        val store = WidgetData.store(context)?.takeIf { cfg != null && it.puuid == cfg.puuid }
        val media = Pictures(SvMedia(context.cacheDir), fetchImages)
        for (id in ids) {
            val o = manager.getAppWidgetOptions(id)
            // The smallest size the launcher reports is the portrait one: draw for it so nothing is cut off.
            val w = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 250).takeIf { it > 0 } ?: 250
            val h = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 180).takeIf { it > 0 } ?: 180
            val layout = WidgetRules.layoutFor(w, h)
            val views = RemoteViews(context.packageName, if (night) R.layout.widget_night else if (layout == WidgetRules.Layout.ROW) R.layout.widget_store_row else R.layout.widget_store)
            views.setImageViewBitmap(R.id.widget_content, draw(context, cfg, store, w, h, media, night))
            views.setContentDescription(R.id.widget_content, describe(cfg, store, night))
            views.setOnClickPendingIntent(R.id.widget_root, open(context, if (night) "shop:night" else "shop", if (night) 7003 else 7001))
            if (!night) views.setOnClickPendingIntent(R.id.widget_refresh, refresh(context))
            // Each skin opens its own sheet (nav "skin:<id>"); a cell without a skin opens the Store.
            val items = (if (night) store?.night?.items else store?.items).orEmpty()
            val cells = if (night) NIGHT_CELLS else CELLS
            for ((i, cell) in cells.withIndex()) {
                val skin = items.getOrNull(i)?.skinId
                views.setOnClickPendingIntent(cell, open(context, if (skin != null) "skin:$skin" else if (night) "shop:night" else "shop", 7100 + (if (night) 10 else 0) + i))
            }
            // "Resets in 5:12:03": a countdown the launcher ticks itself, in the roomy layouts only.
            val endsAt = if (night) store?.night?.endsAt else store?.endsAt
            val now = System.currentTimeMillis()
            val roomy = night || layout == WidgetRules.Layout.GRID
            if (roomy && endsAt != null && endsAt > now && store?.signInNeeded != true) {
                views.setChronometer(R.id.widget_reset, SystemClock.elapsedRealtime() + (endsAt - now), if (night) "Ends in %s" else "Resets in %s", true)
                views.setChronometerCountDown(R.id.widget_reset, true)
                views.setViewVisibility(R.id.widget_reset, android.view.View.VISIBLE)
            } else if (roomy) {
                views.setViewVisibility(R.id.widget_reset, android.view.View.GONE)
            }
            manager.updateAppWidget(id, views)
        }
    }

    private fun describe(cfg: WidgetData.Config?, store: WidgetData.Store?, night: Boolean): String = when {
        cfg == null -> "SexyVal Store. Sign in to SexyVal."
        night -> store?.night?.takeIf { it.items.isNotEmpty() && (it.endsAt ?: Long.MAX_VALUE) > System.currentTimeMillis() }?.let { n -> "Night Market: " + n.items.joinToString(", ") { i -> i.name } } ?: "No Night Market right now."
        store == null || store.items.isEmpty() -> "SexyVal Store. Open SexyVal to load your store."
        else -> "Today's store: " + store.items.joinToString(", ") { it.name }
    }

    private fun open(context: Context, nav: String, code: Int): PendingIntent {
        val intent = Intent(context, MainActivity::class.java)
            .setAction(Intent.ACTION_MAIN)
            .addCategory(Intent.CATEGORY_LAUNCHER)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra(Notify.EXTRA_NAV, nav)
        return PendingIntent.getActivity(context, code, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    private fun refresh(context: Context): PendingIntent {
        val intent = Intent(context, StoreWidgetProvider::class.java).setAction(StoreWidgetProvider.ACTION_REFRESH)
        return PendingIntent.getBroadcast(context, 7002, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    // ---- drawing ----

    private var archivo: Typeface? = null

    /** Archivo as the app's titles use it (weight 650, width 112%: renderer/src/styles.css .t-head). */
    private fun font(context: Context): Typeface {
        archivo?.let { return it }
        val face = try {
            Typeface.Builder(context.assets, "widget/Archivo.ttf").setFontVariationSettings("'wght' 650, 'wdth' 112").build()
        } catch (_: Exception) {
            null
        } ?: Typeface.DEFAULT_BOLD
        archivo = face
        return face
    }

    fun draw(context: Context, cfg: WidgetData.Config?, store: WidgetData.Store?, widthDp: Int, heightDp: Int, media: Pictures, night: Boolean = false): Bitmap {
        val dm = context.resources.displayMetrics
        // Big enough to be sharp, small enough for RemoteViews' bitmap budget.
        val density = min(dm.density, 900f / maxOf(widthDp, heightDp, 1))
        val w = (widthDp * density).roundToInt().coerceAtLeast(40)
        val h = (heightDp * density).roundToInt().coerceAtLeast(40)
        val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        val c = Canvas(bmp)
        val dp = { v: Float -> v * density }
        val card = RectF(0f, 0f, w.toFloat(), h.toFloat())
        c.drawRoundRect(card, dp(22f), dp(22f), Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.BLACK })

        val text = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.WHITE
            typeface = font(context)
            textAlign = Paint.Align.CENTER
        }
        val nightOn = store?.night?.takeIf { it.items.isNotEmpty() && (it.endsAt ?: Long.MAX_VALUE) > System.currentTimeMillis() }
        if (cfg == null || store == null || store.items.isEmpty() || (night && nightOn == null)) {
            val title = when {
                cfg == null -> "Sign in to SexyVal"
                night && store != null && store.items.isNotEmpty() -> "No Night Market right now"
                else -> "Open SexyVal to load your store"
            }
            text.textSize = dp(15f)
            c.drawText(TextUtils.ellipsize(title, text, w - dp(32f), TextUtils.TruncateAt.END).toString(), w / 2f, h / 2f, text)
            return bmp
        }

        val layout = WidgetRules.layoutFor(widthDp, heightDp)
        val (cols, rows) = when {
            night -> 3 to 2
            layout == WidgetRules.Layout.ROW -> 4 to 1
            else -> 2 to 2
        }
        val names = !night && layout == WidgetRules.Layout.GRID
        val shown = if (night) nightOn!!.items.take(6) else store.items.take(4)
        val pad = dp(10f)
        val cw = (w - pad * 2) / cols
        val ch = (h - pad * 2) / rows
        val stale = !night && (store.signInNeeded || (store.endsAt ?: Long.MAX_VALUE) <= System.currentTimeMillis())
        for ((i, item) in shown.withIndex()) {
            val x = pad + (i % cols) * cw
            val y = pad + (i / cols) * ch
            val imageBottom = if (names) y + ch * 0.68f else y + ch
            val cx = x + cw / 2
            val cy = (y + imageBottom) / 2
            // The tier's glow, like the app's tiles (Premium pink, Exclusive orange, Deluxe teal…).
            val glow = WidgetRules.color(item.color) ?: 0xFF5A2A4A.toInt()
            val r = min(cw, ch) * 0.62f
            c.drawCircle(cx, cy, r, Paint(Paint.ANTI_ALIAS_FLAG).apply {
                shader = RadialGradient(cx, cy, r, Color.argb(if (stale) 40 else 92, Color.red(glow), Color.green(glow), Color.blue(glow)), Color.TRANSPARENT, Shader.TileMode.CLAMP)
            })
            media.picture(item, (cw * 0.86f).roundToInt(), ((imageBottom - y) * 0.78f).roundToInt())?.let { art ->
                val scale = min(cw * 0.86f / art.width, (imageBottom - y) * 0.78f / art.height)
                val dw = art.width * scale
                val dh = art.height * scale
                val p = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG).apply { if (stale) alpha = 110 }
                c.drawBitmap(art, null, RectF(cx - dw / 2, cy - dh / 2, cx + dw / 2, cy + dh / 2), p)
                art.recycle()
            }
            if (names) {
                text.textSize = min(dp(15f), ch * 0.13f).coerceAtLeast(dp(10f))
                text.alpha = if (stale) 140 else 255
                val label = TextUtils.ellipsize(item.name, text, cw - dp(8f), TextUtils.TruncateAt.END).toString()
                c.drawText(label, cx, y + ch * 0.86f, text)
            }
        }

        // What's off about the four shown, in a small pill top left: nothing in the usual case.
        val note = when {
            store.signInNeeded -> "Sign in again in SexyVal"
            refreshing > 0 && System.currentTimeMillis() - refreshing < 120_000 -> "Updating…"
            stale -> "Yesterday's store"
            else -> null
        }.takeIf { !night }
        if (note != null) {
            val small = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
                color = Color.argb(230, 255, 255, 255)
                typeface = font(context)
                textSize = dp(9.5f)
            }
            val tw = small.measureText(note)
            val box = RectF(dp(8f), dp(8f), dp(8f) + tw + dp(14f), dp(8f) + dp(18f))
            c.drawRoundRect(box, dp(9f), dp(9f), Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.argb(215, 28, 28, 30) })
            c.drawText(note, box.left + dp(7f), box.centerY() + dp(3.4f), small)
        }
        return bmp
    }

    /**
     * Pictures for one redraw: each URL is downloaded at most once per pass (a slow host costs one timeout, not one per
     * size), and only when the pass may download at all (never on the main thread).
     */
    class Pictures(private val media: SvMedia, private val download: Boolean) {
        private val tried = HashSet<String>()

        fun bytes(url: String): ByteArray? = media.imageBytes(url, download && tried.add(url))

        /** The first picture that loads and isn't Riot's grey X (rule 10), scaled near the size it's drawn at. */
        fun picture(item: WidgetData.Item, maxW: Int, maxH: Int): Bitmap? = StoreWidget.picture(item, this, maxW, maxH)
    }

    private fun picture(item: WidgetData.Item, media: Pictures, maxW: Int, maxH: Int): Bitmap? {
        for (ref in item.images) {
            val url = WidgetRules.remoteImage(ref) ?: continue
            val bytes = media.bytes(url) ?: continue
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
            var sample = 1
            while (bounds.outWidth / (sample * 2) >= maxW && bounds.outHeight / (sample * 2) >= maxH) sample *= 2
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })?.let { return it }
        }
        return null
    }

    /** Debug builds: the three sizes as PNGs in the cache, for the emulator check to show (scripts/android-widget-e2e.mjs). */
    private fun writePreviews(context: Context, fetchImages: Boolean) {
        try {
            val cfg = WidgetData.config(context)
            val store = WidgetData.store(context)?.takeIf { cfg != null && it.puuid == cfg.puuid }
            val media = Pictures(SvMedia(context.cacheDir), fetchImages)
            for ((name, size) in listOf("4x2" to (320 to 170), "2x2" to (160 to 160), "4x1" to (320 to 80))) {
                val bmp = draw(context, cfg, store, size.first, size.second, media)
                FileOutputStream(File(context.cacheDir, "widget-$name.png")).use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
                bmp.recycle()
            }
        } catch (_: Exception) {
            // A preview is a test aid only.
        }
    }
}
