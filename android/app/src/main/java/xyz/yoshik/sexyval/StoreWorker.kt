package xyz.yoshik.sexyval

import android.content.Context
import android.content.pm.ApplicationInfo
import android.util.Log
import androidx.work.Constraints
import androidx.work.Data
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.TimeUnit

/**
 * The Store widget's background refresh (docs/android-port.md B8 `StoreWorker`): with the app closed, shortly after the
 * daily reset (and every 3 hours as a safety net), it signs in the active account with its saved cookies, reads the
 * store like the app does (entitlement, storefront v3 then v2), redraws the widget, and says when a watchlist skin is
 * in the new store. Tokens live only in this run's memory (rule 4). Riot's login page never signs the account out
 * (rule 6): the widget just says to sign in again, and the app decides as always. Every request goes to Riot's hosts
 * (or, in a debug build, the PC's mock server).
 */
class StoreWorker(context: Context, params: WorkerParameters) : Worker(context, params) {

    override fun doWork(): Result {
        val ctx = applicationContext
        val force = inputData.getBoolean(KEY_FORCE, false)
        val renderOnly = inputData.getBoolean(KEY_RENDER_ONLY, false)
        val cfg = WidgetData.config(ctx)
        val now = System.currentTimeMillis()
        val saved = WidgetData.store(ctx)?.takeIf { cfg != null && it.puuid == cfg.puuid }
        if (cfg == null || renderOnly) return done(ctx, saved?.endsAt, refreshed = !renderOnly)
        val current = saved != null && !saved.signInNeeded && (saved.endsAt ?: 0) > now + 60_000
        val justFetched = saved != null && now - saved.fetchedAt < 60_000
        if ((current && !force) || justFetched) return done(ctx, saved?.endsAt)

        return when (val r = StoreFetcher(ctx, cfg).fetch()) {
            is StoreFetcher.Outcome.Store -> {
                WidgetData.saveStreak(ctx, cfg.puuid, null) // a success ends any login-page streak
                // The whole answer goes to the app's store history first, whatever the widget makes of it.
                try {
                    WidgetData.addCapture(ctx, cfg.puuid, cfg.label, now, r.storefront)
                } catch (e: IOException) {
                    Log.w(TAG, "refresh: capture not saved (${e.javaClass.simpleName})")
                }
                val daily = WidgetRules.parseStorefront(r.storefront, now)
                if (daily == null) {
                    Log.w(TAG, "refresh: no daily offers in the answer")
                    return done(ctx, saved?.endsAt)
                }
                val index = WidgetData.skinIndex(ctx)
                val items = daily.offers.take(4).map { o ->
                    index[o.levelId]?.copy(cost = o.cost) ?: WidgetData.Item(o.levelId, null, "New skin", null, o.cost, emptyList())
                }
                var store = WidgetData.Store(cfg.puuid, cfg.label, daily.endsAt, now, items, notifiedFor = saved?.notifiedFor, source = "refresh", night = saved?.night)
                store = notifyWatchlist(ctx, cfg, store)
                WidgetData.saveStore(ctx, store)
                Log.i(TAG, "refresh: store updated (${items.size} offers)")
                done(ctx, store.endsAt)
            }
            is StoreFetcher.Outcome.SignInNeeded -> {
                // Hard rule 6, as in the app (ReauthRules): only the third login page in a row, hours apart, says
                // "Sign in again"; before that it's one more failed refresh.
                val v = ReauthRules.onLoginForm(WidgetData.streak(ctx, cfg.puuid), now)
                WidgetData.saveStreak(ctx, cfg.puuid, v.streak)
                Log.i(TAG, "refresh: Riot's login page (${v.streak.strikes} of ${ReauthRules.STRIKES_TO_EXPIRE}); the account is kept")
                if (!v.expire) {
                    StoreWidget.refreshing = 0
                    StoreWidget.renderAll(ctx, fetchImages = true)
                    return Result.success()
                }
                if (saved != null && !saved.signInNeeded && cfg.notifications) {
                    Notify.post(ctx, "account", "Sign in again", "Riot asked ${cfg.label} to sign in again. Your account and its data are kept.", "settings:accounts", "account")
                }
                saved?.let { WidgetData.saveStore(ctx, it.copy(signInNeeded = true)) }
                done(ctx, null)
            }
            is StoreFetcher.Outcome.Failed -> {
                Log.i(TAG, "refresh: ${r.why}")
                StoreWidget.refreshing = 0
                StoreWidget.renderAll(ctx, fetchImages = true)
                if (runAttemptCount < 2) Result.retry() else Result.success()
            }
        }
    }

    private fun done(ctx: Context, endsAt: Long?, refreshed: Boolean = true): Result {
        // A refresh ends the "Updating…" note whatever it found; a redraw for missing pictures doesn't.
        if (refreshed) StoreWidget.refreshing = 0
        StoreWidget.renderAll(ctx, fetchImages = true)
        StoreScheduler.scheduleReset(ctx, endsAt)
        return Result.success()
    }

    /** One notification per rotation for watchlist skins, like the app's (core/app.ts onWishlistHit). */
    private fun notifyWatchlist(ctx: Context, cfg: WidgetData.Config, store: WidgetData.Store): WidgetData.Store {
        if (!cfg.notifications || cfg.wishlist.isEmpty() || store.endsAt == null || store.notifiedFor == store.endsAt) return store
        val hits = store.items.filter { it.skinId != null && it.skinId in cfg.wishlist }
        if (hits.isEmpty()) return store
        // One skin: its sheet opens, and its art shows on its tier's glow (C8).
        val first = hits.first()
        val picture = try {
            Notify.skinPicture(ctx, first.images.firstOrNull(), first.color)
        } catch (_: Exception) {
            null
        }
        val nav = if (hits.size == 1 && first.skinId != null) "skin:${first.skinId}" else "shop"
        Notify.post(ctx, "store", "Wishlist skin in your store", hits.joinToString(", ") { it.name }, nav, "wishlist", Notify.Live(picture = picture))
        return store.copy(notifiedFor = store.endsAt)
    }

    companion object {
        const val TAG = "SvStore"
        const val KEY_FORCE = "force"
        const val KEY_RENDER_ONLY = "renderOnly"
    }
}

/**
 * When the refresh runs: only while there is something to refresh for (a widget on the home screen, a watchlist, or
 * the store history, which keeps every day even when the app isn't opened).
 */
object StoreScheduler {
    private const val PERIODIC = "sv-store-periodic"
    private const val RESET_TAG = "sv-store-reset"
    private const val NOW = "sv-store-now"
    private const val RENDER = "sv-store-render"

    private val network = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()

    fun wanted(context: Context): Boolean {
        val cfg = WidgetData.config(context) ?: return false
        return StoreWidget.count(context) > 0 || (cfg.notifications && cfg.wishlist.isNotEmpty()) || cfg.history
    }

    /** Called whenever the settings, the widgets or the store change. */
    fun sync(context: Context) {
        val wm = WorkManager.getInstance(context)
        if (!wanted(context)) {
            wm.cancelUniqueWork(PERIODIC)
            wm.cancelAllWorkByTag(RESET_TAG)
            return
        }
        wm.enqueueUniquePeriodicWork(
            PERIODIC,
            ExistingPeriodicWorkPolicy.KEEP,
            PeriodicWorkRequestBuilder<StoreWorker>(3, TimeUnit.HOURS).setConstraints(network).build(),
        )
        scheduleReset(context, WidgetData.store(context)?.endsAt)
    }

    /** A run just after the daily reset (+90 s for Riot's side to turn over). One per rotation. */
    fun scheduleReset(context: Context, endsAt: Long?) {
        if (endsAt == null || !wanted(context)) return
        val delay = endsAt + 90_000 - System.currentTimeMillis()
        if (delay <= 0) return
        WorkManager.getInstance(context).enqueueUniqueWork(
            "$RESET_TAG-$endsAt",
            ExistingWorkPolicy.KEEP,
            OneTimeWorkRequestBuilder<StoreWorker>().setInitialDelay(delay, TimeUnit.MILLISECONDS).setConstraints(network).addTag(RESET_TAG).build(),
        )
    }

    /** The widget's refresh button. */
    fun refreshNow(context: Context) {
        WorkManager.getInstance(context).enqueueUniqueWork(
            NOW,
            ExistingWorkPolicy.REPLACE,
            OneTimeWorkRequestBuilder<StoreWorker>().setConstraints(network).setInputData(Data.Builder().putBoolean(StoreWorker.KEY_FORCE, true).build()).build(),
        )
    }

    /** Redraw off the main thread, fetching pictures the cache doesn't have yet. No Riot calls. */
    fun renderSoon(context: Context) {
        WorkManager.getInstance(context).enqueueUniqueWork(
            RENDER,
            ExistingWorkPolicy.REPLACE,
            OneTimeWorkRequestBuilder<StoreWorker>().setInputData(Data.Builder().putBoolean(StoreWorker.KEY_RENDER_ONLY, true).build()).build(),
        )
    }

    fun cancelAll(context: Context) {
        val wm = WorkManager.getInstance(context)
        wm.cancelUniqueWork(PERIODIC)
        wm.cancelUniqueWork(NOW)
        wm.cancelAllWorkByTag(RESET_TAG)
    }
}

/** The app's Riot calls for one store, made natively (no WebView in a background job). */
class StoreFetcher(private val context: Context, private val cfg: WidgetData.Config) {
    sealed class Outcome {
        class Store(val storefront: JSONObject) : Outcome()
        object SignInNeeded : Outcome()
        class Failed(val why: String) : Outcome()
    }

    private val debug = context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0
    private val sso by lazy { SsoStore(File(context.filesDir, "sso")) }

    /** Fresh tokens from the saved cookies (memory only, rule 4); shared with LiveWatchService. */
    sealed class Auth {
        class Ok(val token: String, val entitlement: String) : Auth()
        object SignInNeeded : Auth()
        class Failed(val why: String) : Auth()
    }

    fun auth(): Auth {
        val token = when (val v = reauth()) {
            is WidgetRules.Authorize.Ok -> v.accessToken
            is WidgetRules.Authorize.Session -> return Auth.SignInNeeded
            is WidgetRules.Authorize.Network -> return Auth.Failed(v.detail)
            is WidgetRules.Authorize.Refused -> return Auth.Failed(v.detail)
        }
        return try {
            val r = send(cfg.entitlements, "POST", mapOf("Authorization" to "Bearer $token", "Content-Type" to "application/json"), "{}")
            val ent = JSONObject(r.body).optString("entitlements_token").takeIf { r.status == 200 && it.isNotEmpty() } ?: return Auth.Failed("entitlement HTTP ${r.status}")
            Auth.Ok(token, ent)
        } catch (e: IOException) {
            Auth.Failed("entitlement: ${e.javaClass.simpleName}")
        } catch (e: Exception) {
            Auth.Failed("entitlement unreadable")
        }
    }

    /** One Riot request with the same host rules and size limit as the store fetch; (status, body). */
    fun request(url: String, method: String, headers: Map<String, String>, body: String? = null): Pair<Int, String> {
        val a = send(url, method, headers, body)
        return a.status to a.body
    }

    fun fetch(): Outcome {
        val (token, entitlement) = when (val a = auth()) {
            is Auth.Ok -> a.token to a.entitlement
            is Auth.SignInNeeded -> return Outcome.SignInNeeded
            is Auth.Failed -> return Outcome.Failed(a.why)
        }
        val headers = cfg.riotHeaders + mapOf("Authorization" to "Bearer $token", "X-Riot-Entitlements-JWT" to entitlement)
        val path = "/store/v3/storefront/${cfg.puuid}"
        return try {
            // v3 POST first, v2 GET as the fallback: the app's order (core/riot/api.ts storefrontFor).
            val v3 = send(cfg.pd.trimEnd('/') + path, "POST", headers + ("Content-Type" to "application/json"), "{}")
            if (v3.status == 200) return Outcome.Store(JSONObject(v3.body))
            val v2 = send(cfg.pd.trimEnd('/') + "/store/v2/storefront/${cfg.puuid}", "GET", headers, null)
            if (v2.status == 200) Outcome.Store(JSONObject(v2.body)) else Outcome.Failed("storefront HTTP ${v3.status}/${v2.status}")
        } catch (e: IOException) {
            Outcome.Failed("storefront: ${e.javaClass.simpleName}")
        } catch (e: Exception) {
            Outcome.Failed("storefront unreadable")
        }
    }

    /** GET authorize with the saved cookies, redirects not followed; Riot's new cookies go back into the store. */
    private fun reauth(): WidgetRules.Authorize {
        if (!cookieUrlAllowed(cfg.authorize)) return WidgetRules.Authorize.Refused("authorize host not allowed")
        synchronized(RiotCookies.lockFor(cfg.accountId)) {
            val saved = sso.load(cfg.accountId)
            if (saved.isNullOrEmpty()) return WidgetRules.Authorize.Session("no saved sign-in")
            var conn: HttpURLConnection? = null
            return try {
                conn = open(cfg.authorize, "GET", cfg.authorizeHeaders + ("Cookie" to RiotWeb.cookieHeader(saved)), follow = false)
                val status = conn.responseCode
                val location = conn.getHeaderField("Location")
                val set = conn.headerFields.entries.filter { it.key?.equals("set-cookie", true) == true }.flatMap { it.value }
                val merged = RiotWeb.mergeSetCookies(saved, set)
                if (merged != saved && merged.isNotEmpty()) sso.save(cfg.accountId, merged)
                WidgetRules.classifyAuthorize(status, location).also { Log.i(StoreWorker.TAG, "re-auth: ${it.javaClass.simpleName} (${WidgetRules.redirectTarget(location)})") }
            } catch (e: IOException) {
                WidgetRules.Authorize.Network("authorize: ${e.javaClass.simpleName}")
            } finally {
                conn?.disconnect()
            }
        }
    }

    private class Answer(val status: Int, val body: String)

    private fun send(url: String, method: String, headers: Map<String, String>, body: String?): Answer {
        if (!urlAllowed(url)) throw IOException("host not allowed")
        val conn = open(url, method, headers, follow = true)
        try {
            if (body != null) {
                conn.doOutput = true
                conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            }
            val status = conn.responseCode
            val text = (if (status >= 400) conn.errorStream else conn.inputStream)?.use { input ->
                val out = java.io.ByteArrayOutputStream()
                val buf = ByteArray(16 * 1024)
                while (true) {
                    val n = input.read(buf)
                    if (n < 0) break
                    if (out.size() + n > MAX_BODY) throw IOException("answer too large")
                    out.write(buf, 0, n)
                }
                out.toString("UTF-8")
            } ?: ""
            return Answer(status, text)
        } finally {
            conn.disconnect()
        }
    }

    private fun open(url: String, method: String, headers: Map<String, String>, follow: Boolean): HttpURLConnection =
        (URL(url).openConnection() as HttpURLConnection).apply {
            requestMethod = method
            instanceFollowRedirects = follow
            connectTimeout = 15_000
            readTimeout = 20_000
            useCaches = false
            for ((k, v) in headers) setRequestProperty(k, v)
        }

    /** RiotNativePlugin's rules: Riot's hosts over https; the PC's mock server only in a debug build. */
    private fun urlAllowed(url: String): Boolean {
        val u = try {
            URL(url)
        } catch (_: Exception) {
            return false
        }
        val local = debug && u.host in RiotWeb.LOCAL_HOSTS
        return (u.protocol == "https" || (local && u.protocol == "http")) && RiotWeb.hostAllowed(u.host, debug)
    }

    /** The saved cookies go to Riot's sign-in host only (or the mock server in a debug build). */
    private fun cookieUrlAllowed(url: String): Boolean {
        val u = try {
            URL(url)
        } catch (_: Exception) {
            return false
        }
        return (u.protocol == "https" && u.host == RiotWeb.AUTH_HOST) || (debug && u.host in RiotWeb.LOCAL_HOSTS)
    }

    private companion object {
        const val MAX_BODY = 4 * 1024 * 1024
    }
}
