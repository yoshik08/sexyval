package xyz.yoshik.sexyval

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import xyz.yoshik.sexyval.LiveRules.Phase

class LiveRulesTest {
    @Test
    fun matchFoundOnceThenOneOngoingNoticePerPhase() {
        val m = LiveRules.Match("m1", "Pearl", "atk", 99L, "competitive")
        val first = LiveRules.notices(Phase.QUEUE, Phase.PREGAME, m, null)
        assertEquals("Pearl · ATK first", (first[0] as LiveRules.Notice.MatchFound).body)
        val ongoing = first[1] as LiveRules.Notice.Ongoing
        assertEquals("Pearl · agent select", ongoing.title)
        assertEquals("Competitive · ATK first", ongoing.body)
        assertTrue(LiveRules.notices(Phase.PREGAME, Phase.PREGAME, m, ongoing.key).isEmpty())
        val inGame = LiveRules.notices(Phase.PREGAME, Phase.INGAME, m, ongoing.key)
        assertEquals("Pearl · in match", (inGame.single() as LiveRules.Notice.Ongoing).title)
        assertTrue(LiveRules.notices(Phase.INGAME, Phase.IDLE, null, "ingame:m1:Pearl").single() is LiveRules.Notice.Clear)
    }

    @Test
    fun noNoticesOutsideCompetitive() {
        for (q in listOf("unrated", "premier", "swiftplay", "spikerush", "deathmatch", "hurm", "custom", "", null)) {
            val m = LiveRules.Match("m2", "Pearl", "atk", 99L, q)
            assertNull(LiveRules.side("Red", q))
            assertTrue(LiveRules.notices(Phase.QUEUE, Phase.PREGAME, m, null).isEmpty())
            assertTrue(LiveRules.notices(Phase.PREGAME, Phase.INGAME, m, null).isEmpty())
            assertEquals(LiveRules.Notice.Clear, LiveRules.notices(Phase.INGAME, Phase.PREGAME, m, "ingame:old").single())
        }
    }

    @Test
    fun waitsForMapAndSideThenAlertsOnce() {
        val m = LiveRules.Match("m2", "Ascent", LiveRules.side("Blue", "competitive"), 99L, "competitive")
        assertTrue(LiveRules.notices(Phase.QUEUE, Phase.PREGAME, m.copy(map = null), null).isEmpty())
        assertTrue(LiveRules.notices(Phase.PREGAME, Phase.PREGAME, m.copy(side = null), null).isEmpty())
        val ready = LiveRules.notices(Phase.PREGAME, Phase.PREGAME, m, null)
        assertEquals("Ascent · DEF first", (ready.first() as LiveRules.Notice.MatchFound).body)
        val key = (ready.last() as LiveRules.Notice.Ongoing).key
        assertTrue(LiveRules.notices(Phase.PREGAME, Phase.PREGAME, m.copy(endsAt = 100L), key).isEmpty())
        val live = LiveRules.notices(Phase.PREGAME, Phase.INGAME, m, key).single() as LiveRules.Notice.Ongoing
        assertEquals("Competitive · DEF first", live.body)
    }

    @Test
    fun cadenceSideAndStop() {
        assertEquals(1_000, LiveRules.delayMs(Phase.QUEUE))
        assertEquals(10_000, LiveRules.delayMs(Phase.IDLE))
        assertEquals("atk", LiveRules.side("Red", "competitive"))
        assertNull(LiveRules.side("Red", "deathmatch"))
        assertEquals(Phase.QUEUE, LiveRules.partyPhase("MATCHMAKING"))
        assertFalse(LiveRules.shouldStop(null, 0))
        assertFalse(LiveRules.shouldStop(0, 60_000))
        assertTrue(LiveRules.shouldStop(0, LiveRules.STOP_AFTER_OFFLINE_MS))
        assertEquals("Pearl", LiveRules.mapName("/Game/Maps/Pitt/Pitt", mapOf("/game/maps/pitt/pitt" to "Pearl")))
    }
}
