package xyz.yoshik.sexyval

import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import android.view.View
import android.webkit.CookieManager
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import androidx.activity.BackEventCompat
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import com.getcapacitor.Bridge
import com.getcapacitor.BridgeActivity
import com.getcapacitor.BridgeWebViewClient
import kotlin.math.roundToInt

/**
 * The native shell around the shared renderer (docs/android-port.md B3, B7; docs/android-design.md C1, C2):
 * black and edge to edge with light bar icons, text size from Android's font setting, system Back routed to the
 * web layers first, and the /_sv/ media paths served natively.
 */
class MainActivity : BridgeActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        // Android re-created us after killing the process in the background: the web side puts the user back where
        // they were (SvSystem.launchInfo), instead of starting on Home.
        restored = savedInstanceState != null
        installSplashScreen()
        // App plugins register before the bridge starts (Capacitor reads them in BridgeActivity.onCreate).
        registerPlugin(RiotNativePlugin::class.java)
        registerPlugin(SvSystemPlugin::class.java)
        registerPlugin(SvSocketPlugin::class.java)
        registerPlugin(SvNotifyPlugin::class.java)
        registerPlugin(SvUpdatePlugin::class.java)
        registerPlugin(SvWidgetPlugin::class.java)
        super.onCreate(savedInstanceState)
        // Light status and navigation bar icons over the black UI, whatever the system theme is.
        enableEdgeToEdge(SystemBarStyle.dark(Color.TRANSPARENT), SystemBarStyle.dark(Color.TRANSPARENT))
        val web = bridge.webView
        web.setBackgroundColor(Color.BLACK)
        // Pull-to-refresh is the app's own; the stretch/glow edge effect would fight it.
        web.overScrollMode = View.OVER_SCROLL_NEVER
        // No scrollbars anywhere (owner, 2.3): the WebView's own and, via CSS scrollbar-width, every inner scroller's.
        web.isVerticalScrollBarEnabled = false
        web.isHorizontalScrollBarEnabled = false
        // Android's font size setting, clamped so layouts made for 360 dp still hold (design spec C1).
        web.settings.textZoom = (resources.configuration.fontScale * 100).roundToInt().coerceIn(85, 130)
        bridge.setWebViewClient(SvWebViewClient(bridge, SvMedia(cacheDir)))
        onBackPressedDispatcher.addCallback(this, back)
        // Riot's cookies live only in the encrypted store between sign-ins (docs/android-port.md B14). A sign-in cut
        // short by a killed process could leave some in the WebView jar, so a fresh start empties it. Not on a
        // re-creation: a sign-in may be finishing right then and still needs its cookies.
        if (savedInstanceState == null) CookieManager.getInstance().removeAllCookies(null)
        if (savedInstanceState == null) publishShortcuts()
        // The daily store capture for History runs with the app closed (StoreWorker). Re-arm it on every start too,
        // not only when the app's settings change, so an update or a cleared job list never leaves days unsaved.
        if (savedInstanceState == null) StoreScheduler.sync(applicationContext)
    }

    /**
     * Long-press the launcher icon (design spec C3): Store, Night Market, Live, Career. Each opens the app with the
     * same nav string a tapped notification carries (SvNotifyPlugin.opened). Dynamic, so the debug build's own
     * package id works too.
     */
    private fun publishShortcuts() {
        val icon = IconCompat.createWithResource(this, R.mipmap.ic_launcher)
        fun shortcut(id: String, label: String, nav: String) = ShortcutInfoCompat.Builder(this, id)
            .setShortLabel(label)
            .setIcon(icon)
            .setIntent(
                Intent(this, MainActivity::class.java)
                    .setAction(Intent.ACTION_VIEW)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                    .putExtra(Notify.EXTRA_NAV, nav),
            )
            .build()
        try {
            ShortcutManagerCompat.setDynamicShortcuts(
                this,
                listOf(shortcut("store", "Store", "shop"), shortcut("night", "Night Market", "shop:night"), shortcut("live", "Live", "live"), shortcut("career", "Career", "career")),
            )
        } catch (_: Exception) {
            // A launcher that refuses shortcuts (rate limit, none supported) changes nothing else.
        }
    }

    companion object {
        @Volatile var restored = false
    }

    override fun onStart() {
        super.onStart()
        AppVisibility.foreground = true
    }

    override fun onStop() {
        AppVisibility.foreground = false
        super.onStop()
    }

    /**
     * The web side says whether it has a layer to close (renderer/src/shell/back.ts, through SvSystem.setBack). With
     * none, the callback is off and Android plays its own predictive back-to-home animation (design spec C7).
     */
    fun setBackEnabled(enabled: Boolean) {
        runOnUiThread { back.isEnabled = enabled }
    }

    private fun js(code: String) = bridge.webView.evaluateJavascript(code, null)

    /**
     * Back closes the newest web layer (sheet, then screen, then tab: renderer/src/shell/back.ts); with none left,
     * Android's default runs. On Android 14+ the gesture's progress goes to the web layer so it follows the finger.
     * Enabled until the web side first reports, so Back works the old way if it never does.
     */
    private val back = object : OnBackPressedCallback(true) {
        override fun handleOnBackStarted(backEvent: BackEventCompat) = js("window.__svBackProgress && window.__svBackProgress(0)")

        override fun handleOnBackProgressed(backEvent: BackEventCompat) = js("window.__svBackProgress && window.__svBackProgress(${backEvent.progress})")

        override fun handleOnBackCancelled() = js("window.__svBackProgress && window.__svBackProgress(-1)")

        override fun handleOnBackPressed() {
            bridge.webView.evaluateJavascript("(window.__svBack && window.__svBack()) === true") { handled ->
                if (handled != "true") {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                    isEnabled = true
                }
            }
        }
    }
}

/** Capacitor's client, plus the /_sv/ paths on the app's own origin (https://localhost). */
class SvWebViewClient(bridge: Bridge, private val media: SvMedia) : BridgeWebViewClient(bridge) {
    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
        val url = request.url
        if (url.host == "localhost" && url.path?.startsWith("/_sv/") == true) {
            return media.serve(url.pathSegments, request.requestHeaders)
        }
        return super.shouldInterceptRequest(view, request)
    }
}
