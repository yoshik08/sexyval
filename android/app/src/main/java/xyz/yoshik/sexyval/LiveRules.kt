package xyz.yoshik.sexyval

/**
 * Live watch's decisions (docs/android-design.md C8, port plan "Live watch"), free of Android types so JVM tests cover
 * them. The same phases and notices as the app (shared/liveNotify.ts): Match found once when the queue pops, one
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
        if (queueId != "competitive" && queueId != "unrated" && queueId != "premier") return null
        return when (teamId?.lowercase()) {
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

    data class Match(val id: String, val map: String?, val side: String?, val endsAt: Long?)

    fun notices(prev: Phase, now: Phase, match: Match?, lastKey: String?): List<Notice> {
        val out = mutableListOf<Notice>()
        if (now == Phase.PREGAME && prev != Phase.PREGAME && prev != Phase.INGAME) {
            out += Notice.MatchFound("Match found", match?.map?.let { "$it · agent select" } ?: "Agent select is starting")
        }
        when {
            now == Phase.PREGAME && match != null -> {
                val key = "pregame:${match.id}:${match.map ?: ""}:${match.side ?: ""}"
                val body = when (match.side) {
                    "atk" -> "Attack first"
                    "def" -> "Defense first"
                    else -> "Pick your agent"
                }
                if (key != lastKey) out += Notice.Ongoing(match.map?.let { "$it · agent select" } ?: "Agent select", body, match.endsAt, match.side, key)
            }
            now == Phase.INGAME && match != null -> {
                val key = "ingame:${match.id}:${match.map ?: ""}"
                if (key != lastKey) out += Notice.Ongoing(match.map?.let { "$it · in match" } ?: "In match", "Match in progress", null, null, key)
            }
            (now == Phase.IDLE || now == Phase.QUEUE || now == Phase.OFFLINE) && lastKey != null -> out += Notice.Clear
        }
        return out
    }

    /** The persistent Live watch line. */
    fun status(p: Phase): String = when (p) {
        Phase.OFFLINE -> "Waiting for Valorant on your PC"
        Phase.IDLE -> "Valorant is open · in the menus"
        Phase.QUEUE -> "In queue · you'll be told when it pops"
        Phase.PREGAME -> "Agent select"
        Phase.INGAME -> "In a match"
    }
}
