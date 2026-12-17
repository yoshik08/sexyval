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
        val m = LiveRules.Match("m1", "Pearl", "atk", 99L)
        val first = LiveRules.notices(Phase.QUEUE, Phase.PREGAME, m, null)
        assertTrue(first[0] is LiveRules.Notice.MatchFound)
        val ongoing = first[1] as LiveRules.Notice.Ongoing
        assertEquals("Pearl · agent select", ongoing.title)
        assertEquals("Attack first", ongoing.body)
        assertTrue(LiveRules.notices(Phase.PREGAME, Phase.PREGAME, m, ongoing.key).isEmpty())
        val inGame = LiveRules.notices(Phase.PREGAME, Phase.INGAME, m, ongoing.key)
        assertEquals("Pearl · in match", (inGame.single() as LiveRules.Notice.Ongoing).title)
        assertTrue(LiveRules.notices(Phase.INGAME, Phase.IDLE, null, "ingame:m1:Pearl").single() is LiveRules.Notice.Clear)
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
