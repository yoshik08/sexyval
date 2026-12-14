package xyz.yoshik.sexyval

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class UpdateRulesTest {

    @Test
    fun apkMustBeAFileOfThisRepositorysReleases() {
        assertTrue(UpdateRules.apkUrlAllowed("https://github.com/yoshik08/sexyval/releases/download/v2.8.0/SexyVal-Android.apk"))
        assertFalse(UpdateRules.apkUrlAllowed("http://github.com/yoshik08/sexyval/releases/download/v2.8.0/SexyVal-Android.apk"))
        assertFalse(UpdateRules.apkUrlAllowed("https://github.com/someone/sexyval/releases/download/v2.8.0/SexyVal-Android.apk"))
        assertFalse(UpdateRules.apkUrlAllowed("https://github.com/yoshik08/sexyval/releases/download/v2.8.0/latest-android.json"))
        assertFalse(UpdateRules.apkUrlAllowed("https://github.com/yoshik08/sexyval/releases/download/../../../evil/x.apk"))
        assertFalse(UpdateRules.apkUrlAllowed("https://github.com:8443/yoshik08/sexyval/releases/download/v1/SexyVal-Android.apk"))
        assertFalse(UpdateRules.apkUrlAllowed("https://github.com/yoshik08/sexyval/releases/download/v1/SexyVal-Android.apk?x=1"))
        assertFalse(UpdateRules.apkUrlAllowed("https://evil.example/yoshik08/sexyval/releases/download/v1/SexyVal-Android.apk"))
        assertFalse(UpdateRules.apkUrlAllowed(null))
        assertFalse(UpdateRules.apkUrlAllowed("not a url"))
    }

    @Test
    fun everyHopStaysOnGitHubOverHttps() {
        assertTrue(UpdateRules.fetchAllowed(UpdateRules.FEED_URL))
        assertTrue(UpdateRules.fetchAllowed("https://github.com/yoshik08/sexyval/releases/download/v2.8.0/latest-android.json"))
        assertTrue(UpdateRules.fetchAllowed("https://release-assets.githubusercontent.com/github-production-release-asset/123?sp=r&sig=x"))
        assertTrue(UpdateRules.fetchAllowed("https://objects.githubusercontent.com/github-production-release-asset-2e65be/1/2"))
        assertFalse(UpdateRules.fetchAllowed("http://objects.githubusercontent.com/x"))
        assertFalse(UpdateRules.fetchAllowed("https://github.com/login"))
        assertFalse(UpdateRules.fetchAllowed("https://raw.githubusercontent.com/yoshik08/sexyval/main/x.apk"))
        assertFalse(UpdateRules.fetchAllowed("https://githubusercontent.com.evil.example/x"))
        assertFalse(UpdateRules.fetchAllowed(""))
    }

    @Test
    fun testFeedsAreLocalPlainHttpWithAPort() {
        assertTrue(UpdateRules.localTestUrl("http://10.0.2.2:5299/latest-android.json"))
        assertTrue(UpdateRules.localTestUrl("http://127.0.0.1:5299/update.apk"))
        assertFalse(UpdateRules.localTestUrl("http://10.0.2.2/latest-android.json"))
        assertFalse(UpdateRules.localTestUrl("https://10.0.2.2:5299/x"))
        assertFalse(UpdateRules.localTestUrl("http://192.168.1.2:5299/x"))
        assertFalse(UpdateRules.localTestUrl("http://evil.example:5299/x"))
        assertFalse(UpdateRules.localTestUrl(null))
    }

    @Test
    fun checksumsAndSigners() {
        assertTrue(UpdateRules.validSha256("a".repeat(64)))
        assertFalse(UpdateRules.validSha256("A".repeat(64)))
        assertFalse(UpdateRules.validSha256("a".repeat(63)))
        assertFalse(UpdateRules.validSha256(null))
        assertEquals("00ff10", UpdateRules.hex(byteArrayOf(0, -1, 16)))
        assertEquals(true, UpdateRules.sameSigners(setOf("k"), setOf("k")))
        assertEquals(false, UpdateRules.sameSigners(setOf("k"), setOf("debug")))
        assertNull(UpdateRules.sameSigners(emptySet(), setOf("k")))
    }

    @Test
    fun notificationsOpenOnlyTheAppsOwnScreens() {
        assertTrue(NotifyRules.navAllowed("shop"))
        assertTrue(NotifyRules.navAllowed("settings:general"))
        assertTrue(NotifyRules.navAllowed("hub:friends"))
        assertTrue(NotifyRules.navAllowed("profiles:0f3c2a1b-1111-2222-3333-444455556666"))
        assertFalse(NotifyRules.navAllowed("javascript:alert(1)"))
        assertFalse(NotifyRules.navAllowed("https://evil.example"))
        assertFalse(NotifyRules.navAllowed("shop:night;x"))
        assertFalse(NotifyRules.navAllowed(""))
        assertFalse(NotifyRules.navAllowed(null))
    }
}
