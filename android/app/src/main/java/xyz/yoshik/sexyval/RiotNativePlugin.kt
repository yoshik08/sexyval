package xyz.yoshik.sexyval

import android.content.Intent
import android.content.pm.ApplicationInfo
import android.webkit.CookieManager
import androidx.activity.result.ActivityResult
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * Riot sign-in and Riot HTTP for the web app (docs/android-port.md B3 RiotAuth + RiotHttp, B4):
 *  - signIn: Riot's page in [RiotSignInActivity]; the redirect (tokens) goes back to JS, the SSO cookies go into
 *    [SsoStore] and never to JS.
 *  - http: requests the WebView can't make (Riot sends no CORS headers). With `cookiesFrom`, the account's saved
 *    cookies are attached (auth.riotgames.com only) and Riot's Set-Cookie answers are merged back, unseen by JS.
 *    That is the cookie-only re-auth the desktop and the yoshik.xyz/val Worker run.
 *  - forget: deletes an account's saved sign-in.
 * Nothing here logs headers, bodies, cookies or URLs with tokens (CLAUDE.md rule 4).
 */
@CapacitorPlugin(name = "RiotNative")
class RiotNativePlugin : Plugin() {

    private val io = Executors.newFixedThreadPool(4)
    // Only the WebView sign-in currently being verified. Never overwrite a saved jar on a failed login.
    private val pending = java.util.concurrent.ConcurrentHashMap<String, Map<String, String>>()
    private val store by lazy { SsoStore(File(context.filesDir, "sso")) }
    private val debug by lazy { context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0 }

    @PluginMethod
    fun signIn(call: PluginCall) {
        val url = call.getString("url")
        val account = call.getString("account")
        val cookieUrl = call.getString("cookieUrl")
        if (url == null || cookieUrl == null || !RiotWeb.validAccountId(account)) return call.reject("Missing sign-in details", "bad_request")
        if (!urlAllowed(url) || !cookieUrlAllowed(cookieUrl)) return call.reject("That sign-in page is not allowed", "bad_request")
        val intent = Intent(context, RiotSignInActivity::class.java)
            .putExtra(RiotSignInActivity.EXTRA_URL, url)
            .putExtra(RiotSignInActivity.EXTRA_UA, call.getString("userAgent"))
        RiotSignInActivity.result = null
        activity.runOnUiThread {
            // Every sign-in starts from an empty jar, like desktop's fresh partition per account: no account mixing.
            CookieManager.getInstance().removeAllCookies { startActivityForResult(call, intent, "signInDone") }
        }
    }

    @ActivityCallback
    private fun signInDone(call: PluginCall?, result: ActivityResult) {
        val redirect = RiotSignInActivity.result
        RiotSignInActivity.result = null
        val cookies = CookieManager.getInstance()
        if (call == null) {
            cookies.removeAllCookies(null)
            return
        }
        try {
            if (result.resultCode != android.app.Activity.RESULT_OK || redirect == null) {
                cookies.removeAllCookies(null)
                call.reject("Sign-in was closed", "cancelled")
                return
            }
            val account = call.getString("account")!!
            val sso = RiotWeb.ssoFromCookieHeader(cookies.getCookie(call.getString("cookieUrl")))
            // Then out of the shared WebView jar, so the next account's sign-in starts clean (B4 step 3).
            cookies.removeAllCookies { cookies.flush() }
            io.execute {
                try {
                    if (call.getBoolean("replacement", false) == true) {
                        pending[account] = sso
                    } else if (sso.isNotEmpty()) store.save(account, sso) else store.delete(account)
                    call.resolve(JSObject().put("redirect", redirect).put("cookies", sso.size))
                } catch (e: Exception) {
                    call.reject("Could not save the sign-in on this phone", "storage")
                }
            }
        } finally {
            bridge.releaseCall(call)
        }
    }

    @PluginMethod
    fun http(call: PluginCall) {
        val url = call.getString("url") ?: return call.reject("Missing URL", "bad_request")
        if (!urlAllowed(url)) return call.reject("That host is not allowed", "bad_request")
        val cookiesFrom = call.getString("cookiesFrom")
        if (cookiesFrom != null && (!RiotWeb.validAccountId(cookiesFrom) || !cookieUrlAllowed(url))) return call.reject("Cookies only go to Riot's sign-in", "bad_request")
        val method = (call.getString("method") ?: "GET").uppercase()
        val headers = call.getObject("headers", JSObject())!!
        val body = call.getString("body")
        val follow = call.getString("redirect") != "manual"
        val asBase64 = call.getString("as") == "base64"
        val timeout = (call.getInt("timeoutMs") ?: 20_000).coerceIn(1_000, 60_000)
        io.execute {
            // With cookies: one request at a time per account, shared with the widget's background refresh
            // (RiotCookies), so neither saves cookies Riot already rotated for the other.
            if (cookiesFrom != null) synchronized(RiotCookies.lockFor(cookiesFrom)) { request(call, url, method, headers, body, follow, asBase64, timeout, cookiesFrom) }
            else request(call, url, method, headers, body, follow, asBase64, timeout, null)
        }
    }

    private fun request(call: PluginCall, url: String, method: String, headers: JSObject, body: String?, follow: Boolean, asBase64: Boolean, timeout: Int, cookiesFrom: String?) {
        var conn: HttpURLConnection? = null
        try {
            conn = (URL(url).openConnection() as HttpURLConnection).apply {
                requestMethod = method
                instanceFollowRedirects = follow
                connectTimeout = timeout.coerceAtMost(15_000)
                readTimeout = timeout
                useCaches = false
                for (k in headers.keys()) setRequestProperty(k, headers.getString(k))
            }
            val saved = cookiesFrom?.let { store.load(it) } ?: emptyMap()
            if (saved.isNotEmpty()) conn.setRequestProperty("Cookie", RiotWeb.cookieHeader(saved))
            if (body != null && method != "GET") {
                conn.doOutput = true
                conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            }
            val status = conn.responseCode
            val bytes = (if (status >= 400) conn.errorStream else conn.inputStream)?.use { readCapped(it) } ?: ByteArray(0)
            val text = if (asBase64) android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP) else bytes.toString(Charsets.UTF_8)
            val out = JSObject()
            for ((k, v) in conn.headerFields) {
                if (k == null) continue
                // Riot's cookies stay native: merged into the store below, never handed to JS.
                if (k.equals("set-cookie", true)) continue
                out.put(k.lowercase(), v.joinToString(", "))
            }
            if (cookiesFrom != null) {
                val set = conn.headerFields.entries.filter { it.key?.equals("set-cookie", true) == true }.flatMap { it.value }
                val merged = RiotWeb.mergeSetCookies(saved, set)
                if (merged != saved && merged.isNotEmpty()) store.save(cookiesFrom, merged)
            }
            call.resolve(
                JSObject()
                    .put("status", status)
                    .put("url", conn.url.toString())
                    .put("headers", out)
                    .put("body", text)
                    .put("sentCookies", saved.size),
            )
        } catch (e: IOException) {
            call.reject(e.javaClass.simpleName, "network")
        } catch (e: Exception) {
            call.reject(e.javaClass.simpleName, "error")
        } finally {
            conn?.disconnect()
        }
    }

    /** Riot's and valorant-api's biggest answers are a few MB; anything past this is not something the app asked for. */
    private fun readCapped(input: java.io.InputStream): ByteArray {
        val out = java.io.ByteArrayOutputStream()
        val buf = ByteArray(64 * 1024)
        var total = 0
        while (true) {
            val n = input.read(buf)
            if (n < 0) break
            total += n
            if (total > MAX_BODY) throw IOException("response too large")
            out.write(buf, 0, n)
        }
        return out.toByteArray()
    }

    /**
     * An account's saved Riot cookies, for one purpose only: the yoshik.xyz/val upload the user consented to in
     * Settings › Network (core/services/valWebSync.ts; CLAUDE.md rule 4). Nothing else in the app asks for them.
     */
    @PluginMethod
    fun ssoCookies(call: PluginCall) {
        val account = call.getString("account")
        if (!RiotWeb.validAccountId(account)) return call.reject("Missing account", "bad_request")
        io.execute {
            val list = com.getcapacitor.JSArray()
            for ((name, value) in store.load(account!!) ?: emptyMap()) list.put(JSObject().put("name", name).put("value", value))
            call.resolve(JSObject().put("cookies", list))
        }
    }

    @PluginMethod
    fun finishSignIn(call: PluginCall) {
        val account = call.getString("account") ?: return call.reject("Missing account", "bad_request")
        if (!RiotWeb.validAccountId(account)) return call.reject("Invalid account", "bad_request")
        io.execute {
            try {
                synchronized(RiotCookies.lockFor(account)) {
                    val replacement = pending.remove(account)
                    if (call.getBoolean("commit", false) == true) {
                        check(!replacement.isNullOrEmpty())
                        store.save(account, replacement)
                    }
                }
                call.resolve()
            } catch (e: Exception) {
                call.reject("Could not replace the saved sign-in. Try again.", "storage")
            }
        }
    }

    @PluginMethod
    fun forget(call: PluginCall) {
        val account = call.getString("account") ?: return call.reject("Missing account", "bad_request")
        if (!RiotWeb.validAccountId(account)) return call.reject("Missing account", "bad_request")
        io.execute {
            synchronized(RiotCookies.lockFor(account)) {
                pending.remove(account)
                store.delete(account)
            }
            call.resolve()
        }
    }

    private fun urlAllowed(url: String): Boolean {
        val u = try {
            URL(url)
        } catch (_: Exception) {
            return false
        }
        val local = debug && u.host in RiotWeb.LOCAL_HOSTS
        return (u.protocol == "https" || (local && u.protocol == "http")) && RiotWeb.hostAllowed(u.host, debug)
    }

    /** The saved cookies belong to Riot's sign-in host (or the mock server's, in a debug build) and go nowhere else. */
    private fun cookieUrlAllowed(url: String): Boolean {
        val u = try {
            URL(url)
        } catch (_: Exception) {
            return false
        }
        return (u.protocol == "https" && u.host == RiotWeb.AUTH_HOST) || (debug && u.host in RiotWeb.LOCAL_HOSTS)
    }

    override fun handleOnDestroy() {
        io.shutdown()
    }

    private companion object {
        const val MAX_BODY = 32 * 1024 * 1024
    }
}
