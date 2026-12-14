package xyz.yoshik.sexyval

import android.graphics.Color
import android.os.Bundle
import android.view.View
import android.webkit.CookieManager
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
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
        // Android's font size setting, clamped so layouts made for 360 dp still hold (design spec C1).
        web.settings.textZoom = (resources.configuration.fontScale * 100).roundToInt().coerceIn(85, 130)
        bridge.setWebViewClient(SvWebViewClient(bridge, SvMedia(cacheDir)))
        onBackPressedDispatcher.addCallback(this, back)
        // Riot's cookies live only in the encrypted store between sign-ins (docs/android-port.md B14). A sign-in cut
        // short by a killed process could leave some in the WebView jar, so a fresh start empties it. Not on a
        // re-creation: a sign-in may be finishing right then and still needs its cookies.
        if (savedInstanceState == null) CookieManager.getInstance().removeAllCookies(null)
    }

    /** Back closes the newest web layer (sheet, then tab: renderer/src/shell/back.ts); with none left, Android's default runs. */
    private val back = object : OnBackPressedCallback(true) {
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
