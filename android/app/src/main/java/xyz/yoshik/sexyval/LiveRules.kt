package xyz.yoshik.sexyval

/**
 * Live watch's decisions (docs/android-design.md C8, port plan "Live watch"), free of Android types so JVM tests cover
 * them. The same phases and notices as the app (shared/liveNotify.ts): one alert when a Competitive map and side arrive, one
 * ongoing notice through agent select and the match, cleared back in the menus.
 */
object LiveRules {
    enum class Phase { OFFLINE, IDLE, QUEUE, PREGAME, INGAME }

    /** The party probe: 10 s in the menus, 1 s in queue (the pop is what matters), 2 s in agent select. */
    fun delayMs(p: Phase): Long = when (p) {
        Phase.OFFLINE -> 30_000
        Phase.IDLE -> 10_000
        Phase.QUEUE -> 1_000
        Phase.PREGAME -> 2_000
        Phase.INGAME -> 15_000
    }

    /** Valorant closed on the PC (no party) this long: the service stops itself. */
    const val STOP_AFTER_OFFLINE_MS = 15 * 60_000L

    fun shouldStop(offlineSince: Long?, now: Long): Boolean = offlineSince != null && now - offlineSince >= STOP_AFTER_OFFLINE_MS

    /** Riot's party state: MATCHMAKING is in queue; anything else with a party is the menus. */
    fun partyPhase(partyState: String?): Phase = if (partyState == "MATCHMAKING") Phase.QUEUE else Phase.IDLE

    /** Red attacks first. Only said for the queues where that is checked (desktop shared/side.ts: competitive). */
    fun side(teamId: String?, queueId: String?): String? {
        if (!queueId?.trim().equals("competitive", ignoreCase = true)) return null
        return when (teamId?.trim()?.lowercase()) {
            "red" -> "atk"
            "blue" -> "def"
            else -> null
        }
    }

    fun mapName(mapUrl: String?, maps: Map<String, String>): String? {
        if (mapUrl.isNullOrEmpty()) return null
        return maps[mapUrl] ?: maps.entries.firstOrNull { it.key.equals(mapUrl, true) }?.value
    }

    sealed class Notice {
        class MatchFound(val title: String, val body: String) : Notice()
        class Ongoing(val title: String, val body: String, val endsAt: Long?, val accent: String?, val key: String) : Notice()
        object Clear : Notice()
    }

    data class Match(val id: String, val map: String?, val side: String?, val endsAt: Long?, val queueId: String?)

    fun notices(prev: Phase, now: Phase, match: Match?, lastKey: String?): List<Notice> {
        val clear = if (lastKey == null) emptyList() else listOf(Notice.Clear)
        if (now != Phase.PREGAME && now != Phase.INGAME) return clear
        if (match == null || match.id.isBlank() || !match.queueId?.trim().equals("competitive", ignoreCase = true)) return clear
        val pre = now == Phase.PREGAME
        val prefix = if (pre) "pregame:${match.id}:" else "ingame:${match.id}:"
        val map = match.map?.trim()
        val side = match.side
        if (map.isNullOrBlank() || (side != "atk" && side != "def")) {
            return if (lastKey?.startsWith(prefix) == true) emptyList() else clear
        }
        val key = "$prefix$map:$side"
        if (lastKey == key) return emptyList()
        val out = mutableListOf<Notice>()
        val body = if (side == "atk") "ATK first" else "DEF first"
        if (pre && lastKey?.startsWith(prefix) != true && !(prev == Phase.INGAME && lastKey?.startsWith("ingame:${match.id}:") == true)) {
            out += Notice.MatchFound("Competitive", "$map · $body")
        }
        val title = if (pre) "$map · agent select" else "$map · in match"
        out += Notice.Ongoing(title, "Competitive · $body", if (pre) match.endsAt else null, side, key)
        return out
    }

    /** The persistent Live watch line. */
    fun status(p: Phase): String = when (p) {
        Phase.OFFLINE -> "Waiting for Valorant on your PC"
        Phase.IDLE -> "Valorant is open · in the menus"
        Phase.QUEUE -> "Watching for Competitive matches"
        Phase.PREGAME -> "Watching for Competitive matches"
        Phase.INGAME -> "Watching for Competitive matches"
    }
}
