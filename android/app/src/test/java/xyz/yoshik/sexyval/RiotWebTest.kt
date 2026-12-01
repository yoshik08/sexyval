package xyz.yoshik.sexyval

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RiotWebTest {

    @Test
    fun catchesOnlyTheOptInRedirectWithATokenLikeParseAuthRedirect() {
        assertTrue(RiotWeb.isAuthRedirect("https://playvalorant.com/opt_in#access_token=AT&id_token=IT&expires_in=3600"))
        assertTrue(RiotWeb.isAuthRedirect("https://playvalorant.com/opt_in/#scope=x&access_token=AT"))
        assertFalse(RiotWeb.isAuthRedirect("https://playvalorant.com/opt_in#error=login_required"))
        assertFalse(RiotWeb.isAuthRedirect("https://playvalorant.com/opt_in#access_token="))
        assertFalse(RiotWeb.isAuthRedirect("http://playvalorant.com/opt_in#access_token=AT"))
        assertFalse(RiotWeb.isAuthRedirect("https://evil.example/opt_in#access_token=AT"))
        assertFalse(RiotWeb.isAuthRedirect("https://playvalorant.com/en-us/#access_token=AT"))
        assertFalse(RiotWeb.isAuthRedirect(null))
        assertFalse(RiotWeb.isAuthRedirect("not a url"))
    }

    @Test
    fun keepsOnlyTheSsoCookies() {
        val got = RiotWeb.ssoFromCookieHeader("ssid=S; __cf_bm=x; clid=C; tdid=T; did=1; sub=; asid=A")
        assertEquals(mapOf("ssid" to "S", "clid" to "C", "tdid" to "T", "asid" to "A"), got)
        assertEquals(emptyMap<String, String>(), RiotWeb.ssoFromCookieHeader(null))
        assertEquals("ssid=S; clid=C", RiotWeb.cookieHeader(linkedMapOf("ssid" to "S", "clid" to "C")))
    }

    @Test
    fun mergesRiotsSetCookieAnswers() {
        val saved = linkedMapOf("ssid" to "old", "clid" to "C", "tdid" to "T")
        val merged = RiotWeb.mergeSetCookies(
            saved,
            listOf(
                "ssid=new; Path=/; Domain=auth.riotgames.com; Secure; HttpOnly; SameSite=None",
                "tdid=; Max-Age=0; Path=/",
                "clid=C2; Max-Age=0",
                "__cf_bm=zzz; Path=/",
                "asid=A; Max-Age=2592000",
            ),
        )
        assertEquals(mapOf("ssid" to "new", "asid" to "A"), merged)
        assertEquals(saved, RiotWeb.mergeSetCookies(saved, emptyList()))
    }

    @Test
    fun accountIdsAndHosts() {
        assertTrue(RiotWeb.validAccountId("a1b2c3d4e5f6"))
        assertFalse(RiotWeb.validAccountId("../../etc"))
        assertFalse(RiotWeb.validAccountId(null))
        assertTrue(RiotWeb.hostAllowed("pd.eu.a.pvp.net", false))
        assertTrue(RiotWeb.hostAllowed("auth.riotgames.com", false))
        assertTrue(RiotWeb.hostAllowed("valorant-api.com", false))
        assertFalse(RiotWeb.hostAllowed("riotgames.com.evil.example", false))
        assertFalse(RiotWeb.hostAllowed("10.0.2.2", false))
        assertTrue(RiotWeb.hostAllowed("10.0.2.2", true))
    }
}
