package xyz.yoshik.sexyval

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.activity.result.ActivityResult
import androidx.core.content.IntentCompat
import androidx.core.content.pm.PackageInfoCompat
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.Executors

/**
 * The in-app updater (docs/android-port.md B3 "Updater"; the desktop has electron-updater). The web app decides
 * when to check and what to show (mobile/live/updater.ts, shared/androidUpdate.ts); this plugin does what JS can't:
 *  - manifest: reads latest-android.json from the latest GitHub release (fixed URL, GitHub hosts only).
 *  - download: fetches the APK it names into the app's cache, checks its size and SHA-256, that it is this app,
 *    newer than the installed one and signed with the same key.
 *  - install: hands the checked APK to Android's PackageInstaller. Android shows its own confirmation unless it
 *    lets SexyVal update itself (Android 12+, once SexyVal installed the previous update).
 * A debug build never updates from GitHub: the release APK is a different app (xyz.yoshik.sexyval vs .debug). It
 * can update from a test feed on the PC (`feedUrl`, scripts/android-update-feed.mjs), the Android twin of desktop's
 * SEXYVAL_UPDATE_FEED_URL; CI uses that to run a real update on an emulator.
 */
@CapacitorPlugin(name = "SvUpdate")
class SvUpdatePlugin : Plugin() {

    private val io = Executors.newSingleThreadExecutor()
    private val debug by lazy { context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0 }
    private val dir by lazy { File(context.cacheDir, "updates") }

    override fun load() {
        instance = this
        // Leftovers of an update that is installed by now (or of an older one) only take space.
        io.execute { cleanup(installedCode()) }
    }

    @PluginMethod
    fun info(call: PluginCall) {
        val pkg = installed(0)
        call.resolve(
            JSObject()
                .put("versionName", pkg.versionName ?: "")
                .put("versionCode", PackageInfoCompat.getLongVersionCode(pkg))
                .put("debug", debug)
                .put("sdk", Build.VERSION.SDK_INT)
                .put("canInstall", canInstall()),
        )
    }

    /** The feed's text, or `status: 404` when the latest release has no Android build. */
    @PluginMethod
    fun manifest(call: PluginCall) {
        val testFeed = call.getString("feedUrl")
        if (testFeed != null && !(debug && UpdateRules.localTestUrl(testFeed))) return call.reject("Test feeds are for debug builds", "bad_request")
        io.execute {
            var conn: HttpURLConnection? = null
            try {
                conn = connect(testFeed ?: UpdateRules.FEED_URL, 15_000)
                val status = conn.responseCode
                if (status == 404) return@execute call.resolve(JSObject().put("status", 404))
                if (status != 200) return@execute call.reject("GitHub answered $status", "http")
                val body = conn.inputStream.use { readCapped(it, MAX_MANIFEST) }
                call.resolve(JSObject().put("status", 200).put("body", body.toString(Charsets.UTF_8)))
            } catch (e: IOException) {
                call.reject(e.javaClass.simpleName, "network")
            } catch (e: Exception) {
                call.reject(e.javaClass.simpleName, "error")
            } finally {
                conn?.disconnect()
            }
        }
    }

    /** Downloads and checks the APK. Emits `progress` ({ percent }) while it runs. */
    @PluginMethod
    fun download(call: PluginCall) {
        val url = call.getString("url")
        val sha = call.getString("sha256")?.lowercase()
        val size = call.num("size")
        val code = call.num("versionCode")
        val local = debug && UpdateRules.localTestUrl(url)
        if (!(UpdateRules.apkUrlAllowed(url) || local) || !UpdateRules.validSha256(sha) || size == null || size <= 0 || size > MAX_APK || code == null) {
            return call.reject("That update is not from SexyVal's releases", "bad_request")
        }
        if (debug && !local) return call.reject("Debug builds don't update from GitHub", "debug")
        if (code <= installedCode()) return call.reject("That version is already installed", "not_newer")
        io.execute {
            val target = apkFile(code)
            val part = File(dir, "${target.name}.part")
            var conn: HttpURLConnection? = null
            try {
                if (target.isFile && target.length() == size && sha256(target) == sha) {
                    verify(target, code)
                    return@execute call.resolve(JSObject().put("versionCode", code).put("cached", true))
                }
                dir.mkdirs()
                cleanup(installedCode())
                conn = connect(url!!, 30_000)
                if (conn.responseCode != 200) return@execute call.reject("GitHub answered ${conn.responseCode}", "http")
                val digest = MessageDigest.getInstance("SHA-256")
                var total = 0L
                var lastPercent = -1
                conn.inputStream.use { input ->
                    FileOutputStream(part).use { out ->
                        val buf = ByteArray(64 * 1024)
                        while (true) {
                            val n = input.read(buf)
                            if (n < 0) break
                            total += n
                            if (total > size) throw IOException("longer than announced")
                            digest.update(buf, 0, n)
                            out.write(buf, 0, n)
                            val percent = (total * 100 / size).toInt()
                            if (percent >= lastPercent + 2) {
                                lastPercent = percent
                                notifyListeners("progress", JSObject().put("percent", percent))
                            }
                        }
                        out.fd.sync()
                    }
                }
                if (total != size) throw IOException("shorter than announced")
                if (UpdateRules.hex(digest.digest()) != sha) {
                    part.delete()
                    return@execute call.reject("The download didn't match the release (SHA-256)", "checksum")
                }
                if (!part.renameTo(target)) throw IOException("rename failed")
                verify(target, code)
                call.resolve(JSObject().put("versionCode", code).put("cached", false))
            } catch (e: UpdateRejected) {
                target.delete()
                call.reject(e.message, e.code)
            } catch (e: IOException) {
                part.delete()
                call.reject(e.javaClass.simpleName, "network")
            } catch (e: Exception) {
                part.delete()
                call.reject(e.javaClass.simpleName, "error")
            } finally {
                conn?.disconnect()
            }
        }
    }

    /**
     * Installs a downloaded update. Asks for "Install unknown apps" first when SexyVal doesn't have it (Android's
     * own settings page; the result comes back to [unknownSourcesDone]). Resolves once Android has the APK; the
     * outcome arrives as an `install` event (or the app restarts as the new version).
     */
    @PluginMethod
    fun install(call: PluginCall) {
        val code = call.num("versionCode") ?: return call.reject("Missing version", "bad_request")
        // Only download() puts files here, and a debug build only downloads from a local test feed.
        if (!apkFile(code).isFile) return call.reject("Download the update first", "missing")
        if (!canInstall()) {
            val intent = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}"))
            return startActivityForResult(call, intent, "unknownSourcesDone")
        }
        commit(call, code)
    }

    @ActivityCallback
    private fun unknownSourcesDone(call: PluginCall?, @Suppress("UNUSED_PARAMETER") result: ActivityResult) {
        call ?: return
        bridge.releaseCall(call)
        if (!canInstall()) return call.reject("Allow SexyVal to install apps, then try again", "needs_permission")
        commit(call, call.num("versionCode") ?: return call.reject("Missing version", "bad_request"))
    }

    private fun commit(call: PluginCall, code: Long) {
        io.execute {
            try {
                val apk = apkFile(code)
                verify(apk, code)
                val installer = context.packageManager.packageInstaller
                val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
                    setAppPackageName(context.packageName)
                    setSize(apk.length())
                    // Android 12+: no confirmation when SexyVal installed the current version itself. Otherwise
                    // Android asks anyway (STATUS_PENDING_USER_ACTION below).
                    if (Build.VERSION.SDK_INT >= 31) setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
                }
                val id = installer.createSession(params)
                installer.openSession(id).use { session ->
                    session.openWrite("base.apk", 0, apk.length()).use { out ->
                        apk.inputStream().use { it.copyTo(out, 64 * 1024) }
                        session.fsync(out)
                    }
                    val status = Intent(context, UpdateInstallReceiver::class.java).setAction(UpdateInstallReceiver.ACTION)
                    // Mutable: the installer fills in the status extras. Explicit, so nothing else can receive it.
                    val flags = PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
                    session.commit(PendingIntent.getBroadcast(context, id, status, flags).intentSender)
                }
                call.resolve(JSObject().put("started", true))
            } catch (e: UpdateRejected) {
                call.reject(e.message, e.code)
            } catch (e: Exception) {
                call.reject(e.javaClass.simpleName, "install")
            }
        }
    }

    /** Called by [UpdateInstallReceiver]: Android's confirmation screen, or the result for the web app. */
    internal fun onInstallStatus(intent: Intent) {
        val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            val confirm = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_INTENT, Intent::class.java) ?: return
            val host = activity
            if (host != null) host.startActivity(confirm) else context.startActivity(confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            notifyListeners("install", JSObject().put("status", "confirm"))
            return
        }
        val ok = status == PackageInstaller.STATUS_SUCCESS
        // STATUS_FAILURE_ABORTED is the user tapping Cancel on Android's screen: not an error.
        val state = if (ok) "installed" else if (status == PackageInstaller.STATUS_FAILURE_ABORTED) "cancelled" else "failed"
        notifyListeners("install", JSObject().put("status", state).put("code", status))
    }

    /** The checks Android would make anyway, done first so the message is ours and plain. */
    @Suppress("DEPRECATION") // GET_SIGNATURES: the only way to read an APK's signer before Android 9
    private fun verify(apk: File, code: Long) {
        val flags = if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES
        val archive = archive(apk, flags) ?: throw UpdateRejected("The download isn't a valid app", "invalid")
        if (archive.packageName != context.packageName) throw UpdateRejected("That download is a different app", "invalid")
        if (PackageInfoCompat.getLongVersionCode(archive) != code) throw UpdateRejected("The download is a different version than announced", "invalid")
        if (code <= installedCode()) throw UpdateRejected("That version is already installed", "not_newer")
        if (UpdateRules.sameSigners(signers(installed(flags)), signers(archive)) == false) {
            throw UpdateRejected("This update isn't signed with SexyVal's key", "signature")
        }
    }

    /** One manual redirect at a time, so every hop is checked against GitHub's hosts. */
    private fun connect(start: String, readTimeoutMs: Int): HttpURLConnection {
        var url = start
        repeat(MAX_REDIRECTS + 1) {
            if (!UpdateRules.fetchAllowed(url) && !(debug && UpdateRules.localTestUrl(url))) throw IOException("blocked host")
            val conn = (URL(url).openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                connectTimeout = 15_000
                readTimeout = readTimeoutMs
                useCaches = false
                setRequestProperty("User-Agent", "SexyVal-Android")
                setRequestProperty("Accept", "application/octet-stream, application/json")
            }
            val status = conn.responseCode
            if (status in 300..399) {
                val location = conn.getHeaderField("Location")
                conn.disconnect()
                url = URL(URL(url), location ?: throw IOException("redirect without location")).toString()
            } else {
                return conn
            }
        }
        throw IOException("too many redirects")
    }

    private fun canInstall(): Boolean = context.packageManager.canRequestPackageInstalls()

    @Suppress("DEPRECATION") // the Int-flags overload is the only one before Android 13
    private fun installed(flags: Int): PackageInfo =
        if (Build.VERSION.SDK_INT >= 33) {
            context.packageManager.getPackageInfo(context.packageName, PackageManager.PackageInfoFlags.of(flags.toLong()))
        } else {
            context.packageManager.getPackageInfo(context.packageName, flags)
        }

    @Suppress("DEPRECATION")
    private fun archive(file: File, flags: Int): PackageInfo? =
        if (Build.VERSION.SDK_INT >= 33) {
            context.packageManager.getPackageArchiveInfo(file.path, PackageManager.PackageInfoFlags.of(flags.toLong()))
        } else {
            context.packageManager.getPackageArchiveInfo(file.path, flags)
        }

    private fun installedCode(): Long = PackageInfoCompat.getLongVersionCode(installed(0))

    @Suppress("DEPRECATION")
    private fun signers(info: PackageInfo?): Set<String> {
        val certs = if (Build.VERSION.SDK_INT >= 28) info?.signingInfo?.apkContentsSigners else info?.signatures
        return certs?.map { UpdateRules.hex(MessageDigest.getInstance("SHA-256").digest(it.toByteArray())) }?.toSet() ?: emptySet()
    }

    private fun apkFile(code: Long) = File(dir, "SexyVal-$code.apk")

    private fun cleanup(installedCode: Long) {
        dir.listFiles()?.forEach { f ->
            val code = Regex("^SexyVal-(\\d+)\\.apk(\\.part)?$").find(f.name)?.groupValues?.get(1)?.toLongOrNull()
            if (code == null || code <= installedCode || f.name.endsWith(".part")) f.delete()
        }
    }

    private fun sha256(file: File): String {
        val d = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buf = ByteArray(64 * 1024)
            while (true) {
                val n = input.read(buf)
                if (n < 0) break
                d.update(buf, 0, n)
            }
        }
        return UpdateRules.hex(d.digest())
    }

    private fun readCapped(input: java.io.InputStream, max: Int): ByteArray {
        val out = java.io.ByteArrayOutputStream()
        val buf = ByteArray(16 * 1024)
        while (true) {
            val n = input.read(buf)
            if (n < 0) break
            if (out.size() + n > max) throw IOException("response too large")
            out.write(buf, 0, n)
        }
        return out.toByteArray()
    }

    /** JS numbers arrive as Integer or Long (or Double) depending on size. */
    private fun PluginCall.num(name: String): Long? = (data.opt(name) as? Number)?.toLong()

    override fun handleOnDestroy() {
        if (instance === this) instance = null
        io.shutdown()
    }

    private class UpdateRejected(message: String, val code: String) : Exception(message)

    companion object {
        /** The live plugin, for [UpdateInstallReceiver]; null while the app isn't running. */
        @Volatile
        internal var instance: SvUpdatePlugin? = null
        private const val MAX_MANIFEST = 64 * 1024
        private const val MAX_APK = 200L * 1024 * 1024
        private const val MAX_REDIRECTS = 5
    }
}

/** PackageInstaller's answers about an update session (not exported; only our own PendingIntent reaches it). */
class UpdateInstallReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ACTION) return
        val plugin = SvUpdatePlugin.instance
        if (plugin != null) return plugin.onInstallStatus(intent)
        // The app went away while Android was busy: still show its confirmation screen.
        if (intent.getIntExtra(PackageInstaller.EXTRA_STATUS, -1) == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            IntentCompat.getParcelableExtra(intent, Intent.EXTRA_INTENT, Intent::class.java)?.let { context.startActivity(it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
        }
    }

    companion object {
        const val ACTION = "xyz.yoshik.sexyval.UPDATE_STATUS"
    }
}
