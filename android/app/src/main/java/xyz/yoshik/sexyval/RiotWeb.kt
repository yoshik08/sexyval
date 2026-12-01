package xyz.yoshik.sexyval

import java.net.URI

/**
 * Pure rules for Riot's sign-in on Android (docs/android-port.md B4), kept free of Android types so the JVM unit
 * tests cover them. The TypeScript side has the same rules: shared/valWeb.ts (cookie names) and
 * shared/connection.ts parseAuthRedirect (the redirect); tests/androidParity.test.ts keeps them equal.
 */
object RiotWeb {
    /** shared/valWeb.ts RIOT_SSO_COOKIE_NAMES: the cookies that keep a Riot sign-in alive. Nothing else is kept. */
    val SSO_COOKIE_NAMES = listOf("ssid", "clid", "csid", "ccid", "tdid", "sub", "asid")

    /** Riot's own sign-in host: the only place the saved cookies are ever sent. */
    const val AUTH_HOST = "auth.riotgames.com"

    /** The page Riot's sign-in ends on, carrying the tokens in the fragment (parseAuthRedirect). */
    fun isAuthRedirect(url: String?): Boolean {
        if (url.isNullOrEmpty()) return false
        val u = try {
            URI(url)
        } catch (_: Exception) {
            return false
        }
        if (!u.scheme.equals("https", true) || !u.host.equals("playvalorant.com", true)) return false
        if (!(u.rawPath ?: "").startsWith("/opt_in")) return false
        val fragment = u.rawFragment ?: return false
        return fragment.split('&').any { it.startsWith("access_token=") && it.length > "access_token=".length }
    }

    /** CookieManager.getCookie() gives "a=b; c=d": keep only the SSO cookies. */
    fun ssoFromCookieHeader(header: String?): Map<String, String> {
        if (header.isNullOrBlank()) return emptyMap()
        val out = LinkedHashMap<String, String>()
        for (part in header.split(';')) {
            val eq = part.indexOf('=')
            if (eq <= 0) continue
            val name = part.substring(0, eq).trim()
            val value = part.substring(eq + 1).trim()
            if (name in SSO_COOKIE_NAMES && value.isNotEmpty()) out[name] = value
        }
        return out
    }

    /**
     * Applies the Set-Cookie headers of a re-auth answer to the saved SSO cookies. A fresh value replaces the old
     * one; an empty value or Max-Age <= 0 deletes it (Riot clearing a cookie). Other cookies are ignored.
     */
    fun mergeSetCookies(current: Map<String, String>, setCookies: List<String>): Map<String, String> {
        if (setCookies.isEmpty()) return current
        val out = LinkedHashMap(current)
        for (line in setCookies) {
            val attrs = line.split(';')
            val first = attrs.first()
            val eq = first.indexOf('=')
            if (eq <= 0) continue
            val name = first.substring(0, eq).trim()
            if (name !in SSO_COOKIE_NAMES) continue
            val value = first.substring(eq + 1).trim()
            val maxAge = attrs.drop(1).map { it.trim() }.firstOrNull { it.startsWith("max-age=", true) }?.substringAfter('=')?.trim()?.toLongOrNull()
            if (value.isEmpty() || (maxAge != null && maxAge <= 0)) out.remove(name) else out[name] = value
        }
        return out
    }

    fun cookieHeader(cookies: Map<String, String>): String = cookies.entries.joinToString("; ") { "${it.key}=${it.value}" }

    /** Account ids name files: random hex from the app, nothing else. */
    fun validAccountId(id: String?): Boolean = id != null && Regex("^[a-z0-9]{6,32}$").matches(id)

    /**
     * Hosts the native HTTP port may reach: CLAUDE.md rule 11's list (Riot, valorant-api.com, the opt-in price,
     * lineup and FX sources, GitHub releases, the yoshik.xyz/val Worker). Debug builds also reach the PC's mock server.
     */
    fun hostAllowed(host: String?, debug: Boolean): Boolean {
        if (host == null) return false
        val h = host.lowercase()
        if (debug && h in LOCAL_HOSTS) return true
        return h in ALLOWED_HOSTS || ALLOWED_SUFFIXES.any { h == it || h.endsWith(".$it") }
    }

    /** The PC's mock server: 10.0.2.2 from the emulator, 127.0.0.1 from a USB phone with `adb reverse`. */
    val LOCAL_HOSTS = setOf("10.0.2.2", "127.0.0.1", "localhost")
    private val ALLOWED_SUFFIXES = listOf("riotgames.com", "pvp.net", "valorant-api.com", "blitz.gg")
    private val ALLOWED_HOSTS = setOf(
        "utils.iesdev.com", // Blitz lineup library
        "api.henrikdev.xyz", // HenrikDev offers (opt-in key)
        "valorant.fandom.com", "wiki.playvalorant.com", // price list scrape
        "api.frankfurter.dev", // FX rates for Spending
        "api.github.com", // release notes and updates
        "sexyval-val.weirdaxf.workers.dev", "yoshik.xyz", // the opt-in web store
    )
}
