package xyz.yoshik.sexyval

import android.annotation.SuppressLint
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.ImageButton
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import kotlin.math.roundToInt

/**
 * Riot's own sign-in page in a native screen (docs/android-port.md B4 step 1, docs/android-design.md C6 "Riot's
 * page"): a black 56 dp bar with a close X and "Riot sign-in", the Stay-signed-in tip, a 2 dp progress line, then
 * the page. SexyVal never sees the password; it only catches the playvalorant.com/opt_in redirect at the end, the
 * same one desktop catches (main/auth/accounts.ts capture()).
 */
class RiotSignInActivity : AppCompatActivity() {

    private lateinit var web: WebView
    private var done = false

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge(SystemBarStyle.dark(Color.TRANSPARENT), SystemBarStyle.dark(Color.TRANSPARENT))
        val url = intent.getStringExtra(EXTRA_URL)
        if (url == null) {
            finish()
            return
        }

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.BLACK)
        }

        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(px(4), 0, px(16), 0)
        }
        val close = ImageButton(this).apply {
            setImageResource(R.drawable.ic_close)
            contentDescription = "Close"
            val ripple = TypedValue()
            theme.resolveAttribute(android.R.attr.selectableItemBackgroundBorderless, ripple, true)
            setBackgroundResource(ripple.resourceId)
            setOnClickListener { cancel() }
        }
        bar.addView(close, LinearLayout.LayoutParams(px(48), px(48)))
        bar.addView(
            TextView(this).apply {
                text = "Riot sign-in"
                setTextColor(INK)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 17f)
                typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
                setPadding(px(8), 0, 0, 0)
            },
            LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f),
        )
        root.addView(bar, LinearLayout.LayoutParams(MATCH_PARENT, px(56)))

        // The desktop's window-title hint, as the design's Note: without "Stay signed in" Riot's cookie lasts a session.
        root.addView(
            TextView(this).apply {
                text = "Tick “Stay signed in” so SexyVal can keep you signed in."
                setTextColor(MUTED)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
                setLineSpacing(0f, 1.25f)
                background = GradientDrawable().apply {
                    cornerRadius = px(16).toFloat()
                    setColor(Color.argb(13, 255, 255, 255))
                }
                setPadding(px(16), px(12), px(16), px(12))
            },
            LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { setMargins(px(16), 0, px(16), px(12)) },
        )

        val progress = View(this).apply {
            setBackgroundColor(Color.WHITE)
            pivotX = 0f
            scaleX = 0f
        }
        root.addView(progress, LinearLayout.LayoutParams(MATCH_PARENT, px(2)))

        web = WebView(this).apply { setBackgroundColor(Color.BLACK) }
        root.addView(web, LinearLayout.LayoutParams(MATCH_PARENT, 0, 1f))
        setContentView(root)

        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val b = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            v.setPadding(b.left, b.top, b.right, b.bottom)
            WindowInsetsCompat.CONSUMED
        }

        // Riot's page needs JS, DOM storage and third-party cookies (hCaptcha). Nothing of the app is exposed to it:
        // no JS interface, no file access, its own WebView.
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            setSupportMultipleWindows(false)
            // S1 fallback knob: Chrome's own UA without the "; wv" WebView marker, if Riot ever refuses WebViews.
            if (intent.getStringExtra(EXTRA_UA) == "chrome") userAgentString = userAgentString.replace("; wv)", ")").replace(Regex(" Version/[\\d.]+"), "")
        }
        CookieManager.getInstance().apply {
            setAcceptCookie(true)
            setAcceptThirdPartyCookies(web, true)
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView, newProgress: Int) {
                progress.animate().cancel()
                if (newProgress >= 100) {
                    progress.animate().scaleX(1f).alpha(0f).setDuration(220).start()
                } else {
                    progress.alpha = 1f
                    progress.animate().scaleX(newProgress / 100f).setDuration(160).start()
                }
            }
        }
        web.webViewClient = object : WebViewClient() {
            // Server redirects come through here too (request.isRedirect), so the opt_in hop is caught before it loads.
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val target = request.url.toString()
                if (RiotWeb.isAuthRedirect(target)) {
                    finishWith(target)
                    return true
                }
                // intent:, market:, mailto: and the like never leave the sign-in screen.
                val scheme = request.url.scheme?.lowercase()
                return scheme != "https" && scheme != "http"
            }

            // Fallback for navigations that skip shouldOverrideUrlLoading (desktop listens to did-navigate likewise).
            override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
                if (RiotWeb.isAuthRedirect(url)) {
                    view.stopLoading()
                    finishWith(url!!)
                }
            }
        }
        onBackPressedDispatcher.addCallback(
            this,
            object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    // Back walks Riot's own pages first (a captcha step, the 2FA page), then closes the screen.
                    if (web.canGoBack()) web.goBack() else cancel()
                }
            },
        )
        web.loadUrl(url)
    }

    private fun finishWith(redirect: String) {
        if (done) return
        done = true
        result = redirect
        setResult(RESULT_OK)
        finish()
    }

    private fun cancel() {
        if (done) return
        done = true
        result = null
        setResult(RESULT_CANCELED)
        finish()
    }

    override fun onDestroy() {
        if (::web.isInitialized) {
            web.stopLoading()
            web.destroy()
        }
        super.onDestroy()
    }

    private fun px(dp: Int): Int = (dp * resources.displayMetrics.density).roundToInt()

    companion object {
        const val EXTRA_URL = "url"
        const val EXTRA_UA = "ua"
        private val INK = Color.rgb(0xF5, 0xF5, 0xF7)
        private val MUTED = Color.rgb(0xA1, 0xA1, 0xA6)

        /**
         * The caught redirect. It carries the tokens, so it is handed to the plugin in memory, in this process, and
         * never through the result Intent (which passes through the system).
         */
        @Volatile
        var result: String? = null
    }
}
