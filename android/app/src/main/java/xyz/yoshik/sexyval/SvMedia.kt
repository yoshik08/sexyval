package xyz.yoshik.sexyval

import android.util.Log
import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URI
import java.net.URISyntaxException
import java.net.URL
import java.security.MessageDigest
import java.util.Base64

/**
 * The /_sv/img/<base64url> and /_sv/video/<base64url> paths: Android's side of desktop's svasset:// and svvideo://
 * (main/protocol.ts), with the same host allow-lists and Riot's grey X refused (CLAUDE.md rule 10).
 * Prototype scope (docs/android-port.md B3 "Media"): images get a disk cache; videos stream with Range passed
 * through. The "Keep watched videos" cache and the two-preview limit arrive with the Media plugin.
 * Runs on WebView's request threads, never the UI thread, so blocking I/O is fine here.
 */
class SvMedia(cacheRoot: File) {
    private val imgDir = File(cacheRoot, "sv-img")

    fun serve(segments: List<String>, headers: Map<String, String>): WebResourceResponse {
        if (segments.size < 3 || segments[0] != "_sv") return status(400)
        return when (segments[1]) {
            "img" -> remote(segments[2], ::imgHostOk)?.let(::image) ?: status(403)
            "video" -> remote(segments[2], ::videoHostOk)?.let { video(it, headers.entries.firstOrNull { e -> e.key.equals("Range", ignoreCase = true) }?.value) } ?: status(403)
            else -> status(404)
        }
    }

    private fun image(remote: String): WebResourceResponse {
        val got = load(remote, download = true)
        return if (got.bytes != null) ok(got.bytes, mimeOf(remote, got.type)) else status(got.status)
    }

    /**
     * A picture's bytes through the same cache and placeholder rule as the WebView's, for the home-screen widget
     * (StoreWidget.kt). Null when it's missing, failed or Riot's grey X. Downloads only with [download], which must not
     * be on the main thread.
     */
    fun imageBytes(remote: String, download: Boolean): ByteArray? = load(remote, download).bytes

    private class Loaded(val status: Int, val bytes: ByteArray?, val type: String?)

    private fun load(remote: String, download: Boolean): Loaded {
        val file = File(imgDir, sha1Hex(remote.toByteArray()) + extensionOf(remote))
        if (file.exists()) {
            val cached = file.readBytes()
            when {
                // Empty: a crash landed before the data reached the disk (seen after emulator crashes). Fetch it again.
                cached.isEmpty() -> file.delete()
                !isPlaceholder(cached) -> return Loaded(200, cached, null)
                else -> {
                    file.delete() // never shown again, even if an older build cached it
                    return Loaded(404, null, null)
                }
            }
        }
        if (!download) return Loaded(404, null, null)
        // One retry: the CDN occasionally resets a connection under a burst of grid thumbnails (desktop does the same).
        val got = fetch(remote) ?: fetch(remote) ?: return Loaded(502, null, null)
        if (got.status != 200) return Loaded(if (got.status == 404) 404 else 502, null, null)
        if (got.bytes.isEmpty()) return Loaded(502, null, null)
        // 404 makes <Img> move on to the skin's next picture (renderer/src/components/ui.tsx).
        if (isPlaceholder(got.bytes)) return Loaded(404, null, null)
        writeAtomic(file, got.bytes)
        return Loaded(200, got.bytes, got.type)
    }

    private class Fetched(val status: Int, val type: String?, val bytes: ByteArray)

    /** null on a network error or 5xx (worth one retry). */
    private fun fetch(url: String): Fetched? = try {
        val c = open(url, null)
        try {
            val code = c.responseCode
            when {
                code >= 500 -> null
                code != 200 -> Fetched(code, c.contentType, ByteArray(0))
                else -> {
                    val bytes = c.inputStream.use { it.readBytes() }
                    val expected = c.contentLengthLong
                    // A cut-off download is a failure (one retry), never a broken picture in the cache.
                    if (expected >= 0 && bytes.size.toLong() != expected) null else Fetched(code, c.contentType, bytes)
                }
            }
        } finally {
            c.disconnect()
        }
    } catch (e: IOException) {
        Log.w(TAG, "image: ${e.javaClass.simpleName} from ${hostOf(url)}")
        null
    }

    /**
     * WebView seeks into the stream it is handed itself (InputStream.skip to the Range start, then reads to the range
     * end, sized by available()), so the stream must stand for the whole file from byte 0, as Capacitor's own local
     * server does. RemoteVideoStream turns that skip into a fresh Range request, so nothing before the offset is
     * downloaded, and closing it drops the upstream request the moment the player stops reading.
     */
    private fun video(remote: String, range: String?): WebResourceResponse {
        val total = lengthOf(remote) ?: return status(502)
        val out = mutableMapOf("Accept-Ranges" to "bytes", "Cache-Control" to "no-store")
        if (range == null) return WebResourceResponse("video/mp4", null, 200, "OK", out, RemoteVideoStream(remote, total))
        val (start, end) = parseRange(range, total) ?: return status(416)
        out["Content-Range"] = "bytes $start-$end/$total"
        // WebView honours the range start (skip) but reads to the stream's end: the stream ends where the range does.
        return WebResourceResponse("video/mp4", null, 206, "Partial Content", out, RemoteVideoStream(remote, end + 1))
    }

    private val lengths = java.util.concurrent.ConcurrentHashMap<String, Long>()

    /** The file's size from a one-byte Range request (remembered: the player asks for many ranges of one file). */
    private fun lengthOf(url: String): Long? = lengths[url] ?: try {
        val c = open(url, "bytes=0-0")
        try {
            val total = when (c.responseCode) {
                206 -> c.getHeaderField("Content-Range")?.substringAfterLast('/')?.toLongOrNull()
                200 -> c.getHeaderField("Content-Length")?.toLongOrNull()
                else -> null
            }
            if (total == null) Log.w(TAG, "video: no length (HTTP ${c.responseCode}) from ${hostOf(url)}")
            total?.also { lengths[url] = it }
        } finally {
            c.disconnect()
        }
    } catch (e: IOException) {
        Log.w(TAG, "video: ${e.javaClass.simpleName} from ${hostOf(url)}")
        null
    }

    /**
     * The remote file from byte 0 up to (not including) `limit`, fetched lazily: the first read after a skip asks the
     * CDN for exactly `pos..limit-1`, so a seek or a short range never downloads more than the player asked for.
     */
    private class RemoteVideoStream(private val url: String, private val limit: Long) : InputStream() {
        private var pos = 0L
        private var conn: HttpURLConnection? = null
        private var input: InputStream? = null
        private val total get() = limit

        private fun connect(): InputStream {
            input?.let { return it }
            val c = open(url, "bytes=$pos-${limit - 1}")
            val code = c.responseCode
            if (code != 206 && !(code == 200 && pos == 0L)) {
                c.disconnect()
                throw IOException("HTTP $code for a range at $pos")
            }
            conn = c
            return c.inputStream.also { input = it }
        }

        override fun read(): Int {
            val one = ByteArray(1)
            return if (read(one, 0, 1) <= 0) -1 else one[0].toInt() and 0xff
        }

        override fun read(b: ByteArray, off: Int, len: Int): Int {
            if (pos >= total) return -1
            val n = connect().read(b, off, len)
            if (n > 0) pos += n
            return n
        }

        override fun skip(n: Long): Long {
            if (n <= 0) return 0
            val k = minOf(n, total - pos)
            pos += k
            close() // the next read starts a new request at the new position
            return k
        }

        override fun available(): Int = (total - pos).coerceIn(0, Int.MAX_VALUE.toLong()).toInt()

        override fun close() {
            try {
                input?.close()
            } catch (e: IOException) {
                // already gone
            }
            conn?.disconnect()
            input = null
            conn = null
        }
    }

    private fun writeAtomic(file: File, bytes: ByteArray) {
        try {
            file.parentFile?.mkdirs()
            // Unique per write: two request threads can fetch the same picture at once.
            val tmp = File(file.parentFile, "${file.name}.${System.nanoTime()}.tmp")
            // On disk before the rename: without the sync a crash can leave the renamed file empty.
            FileOutputStream(tmp).use {
                it.write(bytes)
                it.fd.sync()
            }
            if (!tmp.renameTo(file)) tmp.delete()
        } catch (e: IOException) {
            // A full disk only costs the cache; the image was still served.
        }
    }

    companion object {
        /** Riot's placeholder art by exact size and SHA-256: the same list as shared/skinArt.ts PLACEHOLDER_ART (tests/androidParity.test.ts keeps them equal). */
        val PLACEHOLDERS: List<Pair<Int, String>> = listOf(
            14515 to "6e236924d463ed12aba89c6b5c3dec87f35aeb57aac8b9068fe96377d113de8f", // grey X on dark grey, 512x512
        )

        fun isPlaceholder(bytes: ByteArray, known: List<Pair<Int, String>> = PLACEHOLDERS): Boolean =
            known.any { (size, _) -> size == bytes.size } && sha256Hex(bytes).let { sha -> known.any { (size, hash) -> size == bytes.size && hash == sha } }

        // Same hosts as main/protocol.ts: valorant-api.com art, Blitz lineup thumbnails; Riot's CDN and Blitz clips for video.
        fun imgHostOk(host: String): Boolean = host == "valorant-api.com" || host.endsWith(".valorant-api.com") || host == "blitz-cdn.blitz.gg"

        fun videoHostOk(host: String): Boolean = host == "valorant.dyn.riotcdn.net" || host == "valorant-api.com" || host.endsWith(".valorant-api.com") || host == "blitz-cdn-videos.blitz.gg"

        /** A base64url path segment back to its https URL, or null when it isn't one on an allowed host. */
        fun remote(segment: String, hostOk: (String) -> Boolean): String? = try {
            val url = String(Base64.getUrlDecoder().decode(segment), Charsets.UTF_8)
            val u = URI(url)
            if (u.scheme == "https" && u.host != null && hostOk(u.host)) url else null
        } catch (e: IllegalArgumentException) {
            null
        } catch (e: URISyntaxException) {
            null
        }

        fun extensionOf(url: String): String {
            val path = try { URI(url).path ?: "" } catch (e: URISyntaxException) { "" }
            val dot = path.lastIndexOf('.')
            return if (dot >= 0 && dot > path.lastIndexOf('/') && path.length - dot <= 6) path.substring(dot) else ".bin"
        }

        fun mimeOf(url: String, header: String?): String = header?.substringBefore(';')?.takeIf { it.startsWith("image/") }
            ?: when (extensionOf(url).lowercase()) {
                ".jpg", ".jpeg" -> "image/jpeg"
                ".webp" -> "image/webp"
                ".svg" -> "image/svg+xml"
                else -> "image/png"
            }

        /** "bytes=a-b" | "bytes=a-" | "bytes=-n" against a known size, exactly like shared/range.ts. null = not satisfiable. */
        fun parseRange(header: String, size: Long): Pair<Long, Long>? {
            val m = Regex("""^bytes=(\d*)-(\d*)$""").find(header.trim()) ?: return null
            val (a, b) = m.destructured
            if ((a.isEmpty() && b.isEmpty()) || size <= 0) return null
            var start = if (a.isNotEmpty()) a.toLong() else size - b.toLong()
            var end = if (a.isNotEmpty() && b.isNotEmpty()) b.toLong() else size - 1
            if (start >= size) return null
            start = maxOf(0, start)
            end = maxOf(start, minOf(end, size - 1))
            return start to end
        }

        private const val TAG = "SvMedia"

        /** Host only, for logs: the path is public art, but logs stay minimal (CLAUDE.md rule 4 spirit). */
        private fun hostOf(url: String): String = try { URI(url).host ?: "?" } catch (e: URISyntaxException) { "?" }

        private fun open(url: String, range: String?): HttpURLConnection = (URL(url).openConnection() as HttpURLConnection).apply {
            connectTimeout = 15_000
            readTimeout = 20_000
            if (range != null) setRequestProperty("Range", range)
        }

        private fun hex(b: ByteArray) = b.joinToString("") { "%02x".format(it) }
        fun sha256Hex(b: ByteArray): String = hex(MessageDigest.getInstance("SHA-256").digest(b))
        fun sha1Hex(b: ByteArray): String = hex(MessageDigest.getInstance("SHA-1").digest(b))

        private fun ok(bytes: ByteArray, type: String) =
            WebResourceResponse(type, null, 200, "OK", mapOf("Cache-Control" to "max-age=31536000"), ByteArrayInputStream(bytes))

        private fun status(code: Int) = WebResourceResponse(
            "text/plain", "utf-8", code,
            when (code) { 400 -> "Bad Request"; 403 -> "Forbidden"; 404 -> "Not Found"; 416 -> "Range Not Satisfiable"; else -> "Bad Gateway" },
            emptyMap(), ByteArrayInputStream(ByteArray(0)),
        )
    }
}
