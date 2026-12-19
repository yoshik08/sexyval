package xyz.yoshik.sexyval

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WidgetRulesTest {

    private val now = 1_800_000_000_000L

    @Test
    fun keepsTheNewAccountsStoreWhenItsSettingsArriveAfterIt() {
        // AND-013: switch A → B; the app sends B's store, then B's settings. B's store must survive.
        assertEquals(false, WidgetRules.dropStoreOnConfigure("b-puuid", "b-puuid"))
        assertEquals(false, WidgetRules.dropStoreOnConfigure("B-PUUID", "b-puuid"))
        assertEquals(false, WidgetRules.dropStoreOnConfigure(null, "b-puuid"))
        // A's store under B's settings is never shown.
        assertEquals(true, WidgetRules.dropStoreOnConfigure("a-puuid", "b-puuid"))
    }

    @Test
    fun readsTheDailyOffersInRiotsOrderWithTheirPrices() {
        val sf = JSONObject(
            """{"SkinsPanelLayout":{
                "SingleItemOffers":["OFFER-B","offer-a"],
                "SingleItemStoreOffers":[
                  {"OfferID":"offer-a","Cost":{"${WidgetRules.VP}":1775},"Rewards":[{"ItemID":"LEVEL-A"}]},
                  {"OfferID":"OFFER-B","Cost":{"other-currency":900}}
                ],
                "SingleItemOffersRemainingDurationInSeconds":3600}}""",
        )
        val d = WidgetRules.parseStorefront(sf, now)!!
        assertEquals(listOf(WidgetRules.Offer("offer-b", 900), WidgetRules.Offer("level-a", 1775)), d.offers)
        assertEquals(now + 3_600_000, d.endsAt)
    }

    @Test
    fun fallsBackToTheStoreOffersAndHandlesNothing() {
        val sf = JSONObject("""{"SkinsPanelLayout":{"SingleItemStoreOffers":[{"OfferID":"x","Rewards":[{"ItemID":"y"}]}]}}""")
        assertEquals(listOf(WidgetRules.Offer("y", 0)), WidgetRules.parseStorefront(sf, now)!!.offers)
        assertNull(WidgetRules.parseStorefront(sf, now)!!.endsAt)
        assertNull(WidgetRules.parseStorefront(JSONObject("{}"), now))
        assertNull(WidgetRules.parseStorefront(JSONObject("""{"SkinsPanelLayout":{}}"""), now))
        assertNull(WidgetRules.parseStorefront(null, now))
    }

    // The same cases as tests/coreRiot.test.ts "classifyAuthorize (the val Worker rules)".
    @Test
    fun takesTokensFromTheOptInRedirect() {
        val v = WidgetRules.classifyAuthorize(303, "https://playvalorant.com/opt_in#access_token=AT&id_token=IT&expires_in=3600")
        assertEquals(WidgetRules.Authorize.Ok("AT", 3600), v)
    }

    @Test
    fun onlyRiotsLoginPageMeansTheSessionIsGone() {
        assertTrue(WidgetRules.classifyAuthorize(303, "https://authenticate.riotgames.com/login?client_id=x") is WidgetRules.Authorize.Session)
        assertTrue(WidgetRules.classifyAuthorize(302, "https://playvalorant.com/opt_in#error=login_required") is WidgetRules.Authorize.Session)
    }

    @Test
    fun keepsTheAccountOnServerErrorsChallengesAndOddRedirects() {
        assertTrue(WidgetRules.classifyAuthorize(503, null) is WidgetRules.Authorize.Network)
        assertTrue(WidgetRules.classifyAuthorize(406, null) is WidgetRules.Authorize.Refused)
        assertTrue(WidgetRules.classifyAuthorize(302, "https://example.com/elsewhere") is WidgetRules.Authorize.Refused)
        assertTrue(WidgetRules.classifyAuthorize(302, "https://playvalorant.com/opt_in#error=access_denied") is WidgetRules.Authorize.Refused)
    }

    @Test
    fun neverLogsTokens() {
        assertEquals("playvalorant.com/opt_in", WidgetRules.redirectTarget("https://playvalorant.com/opt_in#access_token=SECRET"))
        assertEquals("no redirect", WidgetRules.redirectTarget(null))
    }

    @Test
    fun picksTheLayoutFromTheWidgetsSize() {
        assertEquals(WidgetRules.Layout.GRID, WidgetRules.layoutFor(320, 180))
        assertEquals(WidgetRules.Layout.COMPACT, WidgetRules.layoutFor(150, 150))
        assertEquals(WidgetRules.Layout.ROW, WidgetRules.layoutFor(320, 70))
    }

    @Test
    fun loadsOnlyValorantApiPicturesIncludingTheAppsMediaPaths() {
        val url = "https://media.valorant-api.com/weaponskinlevels/abc/displayicon.png"
        val media = "/_sv/img/" + java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(url.toByteArray())
        assertEquals(url, WidgetRules.remoteImage(url))
        assertEquals(url, WidgetRules.remoteImage(media))
        assertNull(WidgetRules.remoteImage("https://evil.example/x.png"))
        assertNull(WidgetRules.remoteImage("http://media.valorant-api.com/x.png"))
        assertNull(WidgetRules.remoteImage("/_sv/img/!!!"))
        assertNull(WidgetRules.remoteImage(null))
    }

    @Test
    fun coloursAndCountdown() {
        assertEquals(0xFFD1548D.toInt(), WidgetRules.color("#d1548d"))
        assertNull(WidgetRules.color("pink"))
        assertEquals("Resets in 5 h", WidgetRules.resetsIn(now + 5 * 3_600_000 + 60_000, now))
        assertEquals("Resets in 12 min", WidgetRules.resetsIn(now + 12 * 60_000, now))
        assertNull(WidgetRules.resetsIn(now - 1, now))
    }
}
