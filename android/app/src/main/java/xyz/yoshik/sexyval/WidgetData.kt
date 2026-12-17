package xyz.yoshik.sexyval

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream

/**
 * What the Store widget and its background refresh keep, in the app's own files (no backup: allowBackup=false):
 *  - config.json: the refresh's settings from the app (mobile/live/widget.ts WidgetConfig). Nothing secret: the
 *    refresh signs in with the account's saved cookies (SsoStore) and its tokens only ever live in memory (rule 4).
 *  - skins.json: the skin index (level id → name, tier colour, pictures) for naming a new day's offers.
 *  - store.json: today's four as last seen, by the app or by the refresh.
 *  - captures/: every storefront the background refresh fetched, whole, until the app takes them into its store
 *    history (core/services/bundles.ts StoreArchive). Without it, a day the app was never opened was missing there.
 */
object WidgetData {
    data class Config(
        val accountId: String,
        val puuid: String,
        val label: String,
        val pd: String,
        val authorize: String,
        val entitlements: String,
        val authorizeHeaders: Map<String, String>,
        val riotHeaders: Map<String, String>,
        val wishlist: Set<String>,
        val notifications: Boolean,
        /** Keep fetching each new store in the background for the app's store history, even with no widget placed. */
        val history: Boolean = true,
        /** glz for the account's region and shard: Live watch's party, agent-select and match probe. */
        val glz: String = "",
        /** Settings › Live watch (opt-in). */
        val liveWatch: Boolean = false,
        /** Map asset path → display name, so Live watch can say "Pearl" (from valorant-api.com via the app). */
        val maps: Map<String, String> = emptyMap(),
    )

    data class Item(val levelId: String, val skinId: String?, val name: String, val color: String?, val cost: Int, val images: List<String>)

    data class Store(
        val puuid: String,
        val label: String,
        val endsAt: Long?,
        val fetchedAt: Long,
        val items: List<Item>,
        /** Riot's login page answered the last refresh: the widget says to sign in again (the account is kept). */
        val signInNeeded: Boolean = false,
        /** The rotation (endsAt) a watchlist notification was already sent for. */
        val notifiedFor: Long? = null,
        /** "app" or "refresh". */
        val source: String = "app",
        /** The Night Market while it runs (from the app; the background refresh keeps the last one). */
        val night: Night? = null,
    )

    data class Night(val endsAt: Long?, val items: List<Item>)

    private val lock = Any()

    private fun dir(context: Context) = File(context.filesDir, "widget").apply { mkdirs() }

    fun read(context: Context, name: String): JSONObject? = synchronized(lock) {
        val f = File(dir(context), name)
        if (!f.isFile) return null
        return try {
            JSONObject(f.readText())
        } catch (_: Exception) {
            null
        }
    }

    /** Temp file, fsync, rename: a crash never leaves half a file (SvMedia and SsoStore do the same). */
    fun write(context: Context, name: String, text: String) {
        synchronized(lock) {
            val d = dir(context)
            val tmp = File(d, "$name.tmp")
            FileOutputStream(tmp).use {
                it.write(text.toByteArray(Charsets.UTF_8))
                it.fd.sync()
            }
            if (!tmp.renameTo(File(d, name))) tmp.delete()
            Unit
        }
    }

    fun delete(context: Context, vararg names: String) {
        synchronized(lock) {
            for (n in names) File(dir(context), n).delete()
        }
    }

    fun config(context: Context): Config? {
        val o = read(context, "config.json") ?: return null
        val id = o.optString("accountId")
        val puuid = o.optString("puuid")
        if (!RiotWeb.validAccountId(id) || puuid.isEmpty()) return null
        return Config(
            accountId = id,
            puuid = puuid,
            label = o.optString("label", "Riot account"),
            pd = o.optString("pd"),
            authorize = o.optString("authorize"),
            entitlements = o.optString("entitlements"),
            authorizeHeaders = map(o.optJSONObject("authorizeHeaders")),
            riotHeaders = map(o.optJSONObject("riotHeaders")),
            wishlist = (0 until (o.optJSONArray("wishlist")?.length() ?: 0)).map { o.getJSONArray("wishlist").optString(it).lowercase() }.toSet(),
            notifications = o.optBoolean("notifications", true),
            history = o.optBoolean("history", true),
            glz = o.optString("glz"),
            liveWatch = o.optBoolean("liveWatch", false),
            maps = map(o.optJSONObject("maps")),
        )
    }

    /** The background refresh's login-page streak for one account (ReauthRules), in streak.json. */
    fun streak(context: Context, puuid: String): ReauthRules.Streak? {
        val o = read(context, "streak.json") ?: return null
        if (o.optString("puuid") != puuid) return null
        return ReauthRules.Streak(o.optInt("strikes"), o.optInt("attempts"), o.optLong("firstAt"), o.optLong("lastStrikeAt"))
    }

    fun saveStreak(context: Context, puuid: String, s: ReauthRules.Streak?) {
        if (s == null) return delete(context, "streak.json")
        write(context, "streak.json", JSONObject().put("puuid", puuid).put("strikes", s.strikes).put("attempts", s.attempts).put("firstAt", s.firstAt).put("lastStrikeAt", s.lastStrikeAt).toString())
    }

    fun store(context: Context): Store? = parseStore(read(context, "store.json"))

    fun parseStore(o: JSONObject?): Store? {
        o ?: return null
        val items = o.optJSONArray("items") ?: return null
        return Store(
            puuid = o.optString("puuid"),
            label = o.optString("label"),
            endsAt = o.optLong("endsAt", 0).takeIf { it > 0 },
            fetchedAt = o.optLong("fetchedAt", 0),
            items = (0 until items.length()).mapNotNull { i -> items.optJSONObject(i)?.let(::parseItem) },
            signInNeeded = o.optBoolean("signInNeeded", false),
            notifiedFor = o.optLong("notifiedFor", 0).takeIf { it > 0 },
            source = o.optString("source", "app"),
            night = o.optJSONObject("night")?.let { n ->
                val list = n.optJSONArray("items")
                Night(n.optLong("endsAt", 0).takeIf { it > 0 }, (0 until (list?.length() ?: 0)).mapNotNull { i -> list?.optJSONObject(i)?.let(::parseItem) })
            },
        )
    }

    private fun parseItem(o: JSONObject): Item = Item(
        levelId = o.optString("levelId").lowercase(),
        skinId = o.optString("skinId").takeIf { it.isNotEmpty() },
        name = o.optString("name", "New skin"),
        color = o.optString("color").takeIf { it.isNotEmpty() },
        cost = o.optInt("cost", 0),
        images = (0 until (o.optJSONArray("images")?.length() ?: 0)).map { o.getJSONArray("images").optString(it) }.filter { it.isNotEmpty() },
    )

    fun saveStore(context: Context, s: Store) {
        fun json(list: List<Item>) = JSONArray().apply {
            for (i in list) {
                put(
                    JSONObject()
                        .put("levelId", i.levelId)
                        .put("skinId", i.skinId ?: JSONObject.NULL)
                        .put("name", i.name)
                        .put("color", i.color ?: JSONObject.NULL)
                        .put("cost", i.cost)
                        .put("images", JSONArray(i.images)),
                )
            }
        }
        val items = json(s.items)
        val o = JSONObject()
            .put("puuid", s.puuid)
            .put("label", s.label)
            .put("endsAt", s.endsAt ?: 0)
            .put("fetchedAt", s.fetchedAt)
            .put("items", items)
            .put("signInNeeded", s.signInNeeded)
            .put("notifiedFor", s.notifiedFor ?: 0)
            .put("source", s.source)
        s.night?.let { o.put("night", JSONObject().put("endsAt", it.endsAt ?: 0).put("items", json(it.items))) }
        write(context, "store.json", o.toString())
    }

    /** About a year of daily stores (one capture per rotation, ~20 KB each), kept until the app takes them in. */
    private const val MAX_CAPTURES = 400

    /** One fetched storefront for the app's store history (the raw answer: bundles and Night Market included). */
    fun addCapture(context: Context, puuid: String, label: String, at: Long, storefront: JSONObject) {
        synchronized(lock) {
            val d = File(dir(context), "captures").apply { mkdirs() }
            val o = JSONObject().put("puuid", puuid).put("label", label).put("at", at).put("storefront", storefront)
            val tmp = File(d, "$at.tmp")
            FileOutputStream(tmp).use {
                it.write(o.toString().toByteArray(Charsets.UTF_8))
                it.fd.sync()
            }
            if (!tmp.renameTo(File(d, "$at.json"))) tmp.delete()
            // A phone that never opens the app still keeps every day for a year, not an unbounded folder.
            d.listFiles { f -> f.name.endsWith(".json") }?.sortedBy { it.name }?.dropLast(MAX_CAPTURES)?.forEach { it.delete() }
        }
    }

    /** Every capture, oldest first, removed as they are handed over. */
    fun takeCaptures(context: Context): JSONArray = synchronized(lock) {
        val out = JSONArray()
        val d = File(dir(context), "captures")
        for (f in d.listFiles { f -> f.name.endsWith(".json") }?.sortedBy { it.name } ?: emptyList()) {
            try {
                out.put(JSONObject(f.readText()))
            } catch (_: Exception) {
                // A file that doesn't parse is dropped: it can never become readable later.
            }
            f.delete()
        }
        out
    }

    /** Level id → the skin's name, tier colour and pictures (store offers name a skin level). */
    fun skinIndex(context: Context): Map<String, Item> {
        val skins = read(context, "skins.json")?.optJSONArray("skins") ?: return emptyMap()
        val out = HashMap<String, Item>(skins.length() * 4)
        for (i in 0 until skins.length()) {
            val s = skins.optJSONObject(i) ?: continue
            val images = (0 until (s.optJSONArray("images")?.length() ?: 0)).map { s.getJSONArray("images").optString(it) }.filter { it.isNotEmpty() }
            val item = Item("", s.optString("skinId").lowercase().takeIf { it.isNotEmpty() }, s.optString("name", "New skin"), s.optString("color").takeIf { it.isNotEmpty() }, 0, images)
            val levels = s.optJSONArray("levels") ?: continue
            for (l in 0 until levels.length()) levels.optString(l).lowercase().takeIf { it.isNotEmpty() }?.let { out[it] = item.copy(levelId = it) }
        }
        return out
    }

    private fun map(o: JSONObject?): Map<String, String> {
        o ?: return emptyMap()
        val out = LinkedHashMap<String, String>()
        for (k in o.keys()) o.optString(k).takeIf { it.isNotEmpty() }?.let { out[k] = it }
        return out
    }
}

/**
 * One lock per account around "read the saved cookies → ask Riot → save Riot's new cookies", shared by the app's
 * re-auth (RiotNativePlugin.http) and the widget's background refresh, so the two never overwrite each other's
 * rotated cookies.
 */
object RiotCookies {
    private val locks = HashMap<String, Any>()

    fun lockFor(accountId: String): Any = synchronized(locks) { locks.getOrPut(accountId) { Any() } }
}
