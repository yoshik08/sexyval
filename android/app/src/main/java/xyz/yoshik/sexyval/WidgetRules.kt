package xyz.yoshik.sexyval

import org.json.JSONArray
import org.json.JSONObject
import java.net.URI
import java.net.URLDecoder
import java.util.Base64

/**
 * Pure rules for the home-screen Store widget and its background refresh (StoreWidget.kt, StoreWorker.kt), free of
 * Android types so the JVM unit tests cover them. Each mirrors the app's TypeScript: parseStorefront in
 * core/services/shop.ts, classifyAuthorize in core/auth/signIn.ts (same test cases in WidgetRulesTest and
 * tests/coreRiot.test.ts).
 */
object WidgetRules {
    /** Valorant Points' currency id (core/services/shop.ts VP). */
    const val VP = "85ad13f7-3d1b-5128-9eb2-7cd8ee0b5741"

    data class Offer(val levelId: String, val cost: Int)

    /**
     * New refresh settings arrived (SvWidgetPlugin.configure). The saved store is dropped only when it belongs to
     * neither the new account nor nothing: after a switch the app often hands over the new account's store a moment
     * before its settings, and deleting that left the widget empty until the next store change (AND-013).
     */
    fun dropStoreOnConfigure(storePuuid: String?, newPuuid: String): Boolean =
        storePuuid != null && !storePuuid.equals(newPuuid, ignoreCase = true)

    data class Daily(val offers: List<Offer>, val endsAt: Long?)

    /** The daily offers of a storefront answer (v3 or v2) in Riot's order, and when they end. Null when it has none. */
    fun parseStorefront(sf: JSONObject?, now: Long): Daily? {
        val panel = sf?.optJSONObject("SkinsPanelLayout") ?: return null
        val store = panel.optJSONArray("SingleItemStoreOffers")
        val byId = LinkedHashMap<String, JSONObject>()
        for (i in 0 until (store?.length() ?: 0)) {
            val o = store!!.optJSONObject(i) ?: continue
            val id = o.optString("OfferID")
            if (id.isNotEmpty()) byId[id] = o
        }
        val ids = strings(panel.optJSONArray("SingleItemOffers")).ifEmpty { byId.keys.toList() }
        val offers = ids.map { id ->
            val o = byId[id]
            val level = o?.optJSONArray("Rewards")?.optJSONObject(0)?.optString("ItemID")?.takeIf { it.isNotEmpty() } ?: id
            Offer(level.lowercase(), costOf(o?.optJSONObject("Cost")))
        }
        if (offers.isEmpty()) return null
        val secs = panel.optLong("SingleItemOffersRemainingDurationInSeconds", 0)
        return Daily(offers, if (secs > 0) now + secs * 1000 else null)
    }

    /** VP when the offer has a VP price, else its first price (costOf). */
    fun costOf(cost: JSONObject?): Int {
        if (cost == null) return 0
        if (cost.has(VP)) return cost.optInt(VP, 0)
        for (k in cost.keys()) {
            val v = cost.opt(k)
            if (v is Number) return v.toInt()
        }
        return 0
    }

    private fun strings(a: JSONArray?): List<String> =
        (0 until (a?.length() ?: 0)).mapNotNull { a!!.optString(it).takeIf { s -> s.isNotEmpty() } }

    /** A cookie-only re-auth answer, as core/auth/signIn.ts classifyAuthorize reads it. */
    sealed class Authorize {
        data class Ok(val accessToken: String, val expiresIn: Int) : Authorize()

        /** Riot's login page: the saved sign-in no longer works. Never signs the account out by itself (rule 6). */
        data class Session(val detail: String) : Authorize()

        /** Riot unreachable or failing (5xx): keep everything, try later. */
        data class Network(val detail: String) : Authorize()

        /** Something else (a 4xx, a challenge, an odd redirect): keep everything, try later. */
        data class Refused(val detail: String) : Authorize()
    }

    fun classifyAuthorize(status: Int, location: String?): Authorize {
        val where = redirectTarget(location)
        if (location.isNullOrEmpty()) {
            return if (status >= 500) Authorize.Network("authorize HTTP $status") else Authorize.Refused("authorize HTTP $status, $where")
        }
        val u = try {
            URI("https://auth.riotgames.com/").resolve(location)
        } catch (_: Exception) {
            return Authorize.Refused("authorize $status, unreadable redirect")
        }
        val hash = params(u.rawFragment)
        val host = u.host ?: ""
        val path = u.rawPath ?: ""
        val token = hash["access_token"]
        if (Regex("(^|\\.)playvalorant\\.com$", RegexOption.IGNORE_CASE).containsMatchIn(host) && path.startsWith("/opt_in") && !token.isNullOrEmpty()) {
            return Authorize.Ok(token, hash["expires_in"]?.toIntOrNull()?.takeIf { it > 0 } ?: 3600)
        }
        val login = Regex("(^|\\.)(authenticate|auth)\\.riotgames\\.com$", RegexOption.IGNORE_CASE).containsMatchIn(host) &&
            Regex("/(login|signin)", RegexOption.IGNORE_CASE).containsMatchIn(path)
        val error = hash["error"] ?: params(u.rawQuery)["error"] ?: ""
        val loginRequired = Regex("login_required|interaction_required", RegexOption.IGNORE_CASE).containsMatchIn(error)
        if (login || loginRequired) return Authorize.Session("authorize $status → $where")
        return Authorize.Refused("authorize $status → $where" + (hash["error"]?.let { " ($it)" } ?: ""))
    }

    /** Where a redirect went, without its query or fragment (those carry tokens): safe to log. */
    fun redirectTarget(location: String?): String {
        if (location.isNullOrEmpty()) return "no redirect"
        return try {
            val u = URI("https://auth.riotgames.com/").resolve(location)
            "${u.host}${u.rawPath ?: ""}"
        } catch (_: Exception) {
            "unreadable redirect"
        }
    }

    private fun params(raw: String?): Map<String, String> {
        if (raw.isNullOrEmpty()) return emptyMap()
        val out = HashMap<String, String>()
        for (part in raw.split('&')) {
            val eq = part.indexOf('=')
            if (eq <= 0) continue
            out[part.substring(0, eq)] = try {
                URLDecoder.decode(part.substring(eq + 1), "UTF-8")
            } catch (_: Exception) {
                part.substring(eq + 1)
            }
        }
        return out
    }

    /** How the widget lays its four skins out at a size (dp): 4×2 with names, 2×2 pictures only, a row of four. */
    enum class Layout { GRID, COMPACT, ROW }

    fun layoutFor(widthDp: Int, heightDp: Int): Layout = when {
        heightDp in 1 until 100 -> Layout.ROW
        widthDp in 1 until 200 -> Layout.COMPACT
        else -> Layout.GRID
    }

    /**
     * A picture the widget may load: an https URL on valorant-api.com (the skin index), or the app's media path
     * (`/_sv/img/<base64url>`, what the store view holds) turned back into one. Anything else is dropped.
     */
    fun remoteImage(ref: String?): String? {
        if (ref.isNullOrEmpty()) return null
        val url = if (ref.startsWith("/_sv/img/")) {
            try {
                String(Base64.getUrlDecoder().decode(ref.removePrefix("/_sv/img/").substringBefore('?')), Charsets.UTF_8)
            } catch (_: IllegalArgumentException) {
                return null
            }
        } else {
            ref
        }
        val host = try {
            URI(url).takeIf { it.scheme == "https" }?.host
        } catch (_: Exception) {
            null
        } ?: return null
        return if (host == "valorant-api.com" || host.endsWith(".valorant-api.com")) url else null
    }

    /** "#d1548d" (the app's tier colour) to ARGB, or null. */
    fun color(hex: String?): Int? {
        val m = Regex("^#?([0-9a-fA-F]{6})$").find(hex ?: return null) ?: return null
        return (0xFF000000 or m.groupValues[1].toLong(16)).toInt()
    }

    /** "Resets in 5 h" / "Resets in 12 min", or null once it has passed. */
    fun resetsIn(endsAt: Long?, now: Long): String? {
        if (endsAt == null || endsAt <= now) return null
        val min = ((endsAt - now) / 60_000).coerceAtLeast(1)
        return if (min >= 60) "Resets in ${min / 60} h" else "Resets in $min min"
    }
}
