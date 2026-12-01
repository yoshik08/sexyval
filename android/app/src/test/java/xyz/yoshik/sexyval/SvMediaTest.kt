package xyz.yoshik.sexyval

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Base64

/** The pure parts of the /_sv/ media paths: URL decoding, host allow-lists, the placeholder fingerprint. */
class SvMediaTest {
    private fun seg(url: String) = Base64.getUrlEncoder().withoutPadding().encodeToString(url.toByteArray())

    @Test
    fun decodesAllowedImageUrls() {
        val art = "https://media.valorant-api.com/weaponskinlevels/abc/displayicon.png"
        assertEquals(art, SvMedia.remote(seg(art), SvMedia::imgHostOk))
        assertEquals("https://blitz-cdn.blitz.gg/x.webp", SvMedia.remote(seg("https://blitz-cdn.blitz.gg/x.webp"), SvMedia::imgHostOk))
    }

    @Test
    fun refusesOtherHostsSchemesAndGarbage() {
        assertNull(SvMedia.remote(seg("http://media.valorant-api.com/a.png"), SvMedia::imgHostOk))
        assertNull(SvMedia.remote(seg("https://valorant-api.com.evil.example/a.png"), SvMedia::imgHostOk))
        assertNull(SvMedia.remote(seg("https://evil.example/a.png"), SvMedia::imgHostOk))
        // Video hosts are not image hosts and the other way round, like main/protocol.ts.
        assertNull(SvMedia.remote(seg("https://valorant.dyn.riotcdn.net/v.mp4"), SvMedia::imgHostOk))
        assertEquals("https://valorant.dyn.riotcdn.net/v.mp4", SvMedia.remote(seg("https://valorant.dyn.riotcdn.net/v.mp4"), SvMedia::videoHostOk))
        assertNull(SvMedia.remote("not base64!!", SvMedia::imgHostOk))
    }

    @Test
    fun placeholderNeedsSizeAndHash() {
        val bytes = ByteArray(300) { (it * 7).toByte() }
        val known = listOf(bytes.size to SvMedia.sha256Hex(bytes))
        assertTrue(SvMedia.isPlaceholder(bytes, known))
        assertFalse(SvMedia.isPlaceholder(bytes.copyOf().also { it[0] = 1 }, known))
        assertFalse(SvMedia.isPlaceholder(ByteArray(301), known))
        // The shipped fingerprint doesn't match arbitrary bytes of the same size.
        assertFalse(SvMedia.isPlaceholder(ByteArray(14515) { 7 }))
    }

    /** Same cases as tests/range.test.ts (desktop's shared/range.ts). */
    @Test
    fun rangesLikeDesktop() {
        val size = 1000L
        assertEquals(0L to 999L, SvMedia.parseRange("bytes=0-", size))
        assertEquals(100L to 199L, SvMedia.parseRange("bytes=100-199", size))
        assertEquals(900L to 999L, SvMedia.parseRange("bytes=900-", size))
        assertEquals(900L to 999L, SvMedia.parseRange("bytes=-100", size))
        assertEquals(0L to 999L, SvMedia.parseRange("bytes=-5000", size))
        assertEquals(990L to 999L, SvMedia.parseRange("bytes=990-5000", size))
        assertNull(SvMedia.parseRange("bytes=1000-", size))
        assertNull(SvMedia.parseRange("bytes=-", size))
        assertNull(SvMedia.parseRange("items=0-5", size))
        assertNull(SvMedia.parseRange("bytes=0-5", 0))
    }

    @Test
    fun cacheNamesAndTypes() {
        assertEquals(".png", SvMedia.extensionOf("https://media.valorant-api.com/a/displayicon.png"))
        assertEquals(".bin", SvMedia.extensionOf("https://media.valorant-api.com/a/noext"))
        assertEquals("image/jpeg", SvMedia.mimeOf("https://x.valorant-api.com/a.jpg", null))
        assertEquals("image/webp", SvMedia.mimeOf("https://x.valorant-api.com/a.png", "image/webp; charset=binary"))
    }
}
