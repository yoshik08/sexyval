package xyz.yoshik.sexyval

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ReauthRulesTest {
    private val h = 3600_000L

    @Test
    fun threeLoginPagesHoursApartAskForSignIn() {
        var v = ReauthRules.onLoginForm(null, 0)
        assertTrue(v.counted)
        assertFalse(v.expire)
        v = ReauthRules.onLoginForm(v.streak, 10 * 60_000L) // minutes later: doesn't count
        assertFalse(v.counted)
        assertEquals(1, v.streak.strikes)
        assertEquals(2, v.streak.attempts)
        v = ReauthRules.onLoginForm(v.streak, 2 * h)
        assertFalse(v.expire)
        v = ReauthRules.onLoginForm(v.streak, 4 * h)
        assertTrue(v.expire)
        assertEquals(3, v.streak.strikes)
    }

    @Test
    fun aClockThatWentBackwardsCountsAsNoTime() {
        val first = ReauthRules.onLoginForm(null, 10 * h)
        val v = ReauthRules.onLoginForm(first.streak, 1 * h)
        assertFalse(v.counted)
        assertEquals(1, v.streak.strikes)
    }
}
