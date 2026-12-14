package xyz.yoshik.sexyval

import java.net.URI

/**
 * Pure rules for the in-app updater (SvUpdatePlugin), free of Android types so the JVM unit tests cover them.
 * The TypeScript side (shared/androidUpdate.ts) has the same feed URL and hosts; tests/androidParity.test.ts keeps
 * them equal.
 */
object UpdateRules {
    /** Each GitHub release carries this file next to SexyVal-Android.apk (written by the release workflow). */
    const val FEED_URL = "https://github.com/yoshik08/sexyval/releases/latest/download/latest-android.json"

    /** Everything the updater downloads is under this repository's releases on github.com... */
    private const val RELEASES_PATH = "/yoshik08/sexyval/releases/"

    /** ...which GitHub serves from these hosts after a redirect. */
    val ASSET_HOSTS = setOf("objects.githubusercontent.com", "release-assets.githubusercontent.com", "github-releases.githubusercontent.com")

    /** The APK a feed may point at: a file of one of this repository's releases. */
    fun apkUrlAllowed(url: String?): Boolean {
        val u = parse(url) ?: return false
        val path = u.rawPath ?: return false
        return u.scheme == "https" && u.host == "github.com" && u.port == -1 && path.startsWith("${RELEASES_PATH}download/") &&
            path.endsWith(".apk") && !path.contains("..") && u.rawQuery == null
    }

    /** Every hop of a download (the feed, the APK and GitHub's redirects) stays on GitHub, over HTTPS. */
    fun fetchAllowed(url: String?): Boolean {
        val u = parse(url) ?: return false
        if (u.scheme != "https" || u.port != -1) return false
        val host = u.host ?: return false
        return (host == "github.com" && (u.rawPath ?: "").startsWith(RELEASES_PATH) && !(u.rawPath ?: "").contains("..")) || host in ASSET_HOSTS
    }

    /**
     * Debug builds only (the caller checks the debuggable flag): a test feed on the PC, plain HTTP to the emulator's
     * host alias or a USB phone's `adb reverse` port (scripts/android-update-feed.mjs; shared/androidUpdate.ts
     * localTestUrl). The debug network config allows cleartext to exactly these hosts.
     */
    fun localTestUrl(url: String?): Boolean {
        val u = parse(url) ?: return false
        return u.scheme == "http" && u.host in setOf("10.0.2.2", "127.0.0.1", "localhost") && u.port > 0
    }

    fun validSha256(hex: String?): Boolean = hex != null && Regex("^[0-9a-f]{64}$").matches(hex)

    fun hex(bytes: ByteArray): String = bytes.joinToString("") { "%02x".format(it) }

    /**
     * Whether a downloaded APK is signed like the installed app. Android refuses a different key anyway; checking
     * first gives a clear message instead of the system's "App not installed". Unknown (empty) sets don't block:
     * the system still checks.
     */
    fun sameSigners(installed: Set<String>, update: Set<String>): Boolean? =
        if (installed.isEmpty() || update.isEmpty()) null else installed == update

    private fun parse(url: String?): URI? {
        if (url.isNullOrEmpty() || url.length > 2048) return null
        return try {
            URI(url)
        } catch (_: Exception) {
            null
        }
    }
}
