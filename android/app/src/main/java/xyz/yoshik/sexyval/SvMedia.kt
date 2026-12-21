package xyz.yoshik.sexyval

import android.util.Log
import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream
import java.io.DataInputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URI
import java.net.URISyntaxException
import java.net.URL
import java.security.MessageDigest
import java.util.Base64
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit

/**
 * The /_sv/img/<base64url> and /_sv/video/<base64url> paths: Android's side of desktop's svasset:// and svvideo://
 * (main/protocol.ts), with the same host allow-lists and Riot's grey X refused (CLAUDE.md rule 10).
 * Runs on WebView's request threads, never the UI thread, so blocking I/O is fine here.
 */
class SvMedia(cacheRoot: File) {
    private val imgDir = File(cacheRoot, "sv-img")

    fun serve(segments: List<String>, headers: Map<String, String>): WebResourceResponse {
        if (segments.size < 3 || segments[0] != "_sv") return status(400)
        return when (segments[1]) {
            "img" -> remote(segments[2], ::imgHostOk)?.let(::image) ?: status(403)
            "video" -> remote(segments[2], ::videoHostOk)?.let { video(it, headers.entries.firstOrNull { e -> e.key.equals("Range", ignoreCase = true) }?.value, segments.getOrNull(3)) } ?: status(403)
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
        val epoch = imageEpoch
        val file = File(imgDir, sha1Hex(remote.toByteArray()) + extensionOf(remote))
        if (file.exists()) {
            val cached = try { file.readBytes() } catch (_: IOException) { ByteArray(0) }
            when {
                // Empty: a crash landed before the data reached the disk (seen after emulator crashes). Fetch it again.
                cached.isEmpty() -> file.delete()
                !isPlaceholder(cached) -> {
                    val now = System.currentTimeMillis()
                    if (now - file.lastModified() > 60_000) file.setLastModified(now)
                    return Loaded(200, cached, null)
                }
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
        synchronized(mediaLock) {
            if (epoch == imageEpoch) {
                writeAtomic(file, got.bytes)
                imageBytes += got.bytes.size
                if (imageBytes > imageCap) imageBytes = resize(imgDir, imageCap)
            }
        }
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

    private val videoDir = File(cacheRoot, "sv-video").also { dir ->
        // Interrupted by process death before the atomic rename.
        dir.listFiles { f -> f.extension == "tmp" }?.forEach { it.delete() }
    }
    private val downloads = Semaphore(2, true)
    private val probes = Array(16) { Any() }
    private val prefixes = object : LinkedHashMap<String, Prefix>(4, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Prefix>) = size > 4
    }

    private data class Prefix(val total: Long, val bytes: ByteArray)

    // A touch and the following player request share one size probe and the first 64 KiB.
    // Keep these in memory only. A scroll never populates the disk cache.
    private fun prefix(url: String, policy: String?): Prefix? {
        // Serialize probes for the same URL without holding the cache lock across network I/O.
        synchronized(probes[url.hashCode() and 15]) {
            synchronized(prefixes) { prefixes[url]?.let { return it } }
            // A slot is waited for at most a few seconds: a player that keeps both open must not stall the next video.
            val held = if (policy == "warm") downloads.tryAcquire() else downloads.tryAcquire(SLOT_WAIT_S, TimeUnit.SECONDS)
            if (!held && policy == "warm") return null
            try {
                val c = open(url, "bytes=0-65535")
                try {
                    val total = when (c.responseCode) {
                        206 -> c.getHeaderField("Content-Range")?.substringAfterLast('/')?.toLongOrNull()
                        200 -> c.contentLengthLong
                        else -> null
                    } ?: return null
                    if (total <= 0) return null
                    val bytes = ByteArray(minOf(total, 65536L).toInt())
                    DataInputStream(c.inputStream).use { it.readFully(bytes) }
                    val head = Prefix(total, bytes)
                    if (policy != "0") synchronized(prefixes) { prefixes[url] = head }
                    return head
                } finally {
                    c.disconnect()
                }
            } catch (_: IOException) {
                return null
            } finally {
                if (held) downloads.release()
            }
        }
    }

    private fun video(remote: String, range: String?, policy: String?): WebResourceResponse {
        val file = File(videoDir, sha1Hex(remote.toByteArray()) + ".mp4")
        val cap = minOf(cacheBytes(policy), videoCap)
        val warm = policy == "warm"
        val cached = synchronized(videoDir) {
            if (!warm && file.isFile) file.setLastModified(System.currentTimeMillis())
            if (cap > 0) trimVideos(videoDir, cap)
            if (file.length() > 0) {
                try { file.inputStream() } catch (_: IOException) { null }
            } else null
        }
        val head = if (cached == null) prefix(remote, policy) ?: return status(502) else null
        if (warm) {
            cached?.close()
            return ok(ByteArray(0), "application/octet-stream")
        }
        val total = try {
            cached?.channel?.size() ?: head!!.total
        } catch (_: IOException) {
            cached?.close()
            return status(502)
        }
        // The player asks in ranges and often stops early, so its own tee rarely completed a file: on the Nord 4 the
        // video cache stayed empty and every replay streamed again (1-2 s). Fetch the whole clip once, beside it.
        if (cached == null) keep(remote, file, cap, total)
        val (start, end) = if (range == null) 0L to total - 1 else parseRange(range, total) ?: run {
            cached?.close()
            return status(416)
        }
        // WebView skips to the requested start itself. Both local and remote streams begin at zero.
        val limit = end + 1
        val target = if (start == 0L && limit == total && total <= cap) file else null
        val stream = VideoStream(remote, limit, cached, head, target, cap)
        val out = mutableMapOf("Accept-Ranges" to "bytes", "Cache-Control" to "no-store")
        if (range == null) return WebResourceResponse("video/mp4", null, 200, "OK", out, stream)
        out["Content-Range"] = "bytes $start-$end/$total"
        return WebResourceResponse("video/mp4", null, 206, "Partial Content", out, stream)
    }

    private val keeping = java.util.Collections.synchronizedSet(HashSet<String>())

    /** One background download of a whole clip into the cache, at most one per URL, never past the cap. */
    private fun keep(remote: String, file: File, cap: Long, total: Long) {
        if (!shouldKeep(cap, total) || !keeping.add(remote)) return
        val epoch = videoEpoch
        Thread({ download(remote, file, cap, total, epoch) }, "sv-video-keep").apply {
            isDaemon = true
            priority = Thread.MIN_PRIORITY
        }.start()
    }

    private fun download(remote: String, file: File, cap: Long, total: Long, epoch: Int) {
        var tmp: File? = null
        try {
            videoDir.mkdirs()
            val part = File.createTempFile("keep", ".tmp", videoDir)
            tmp = part
            val c = open(remote, null)
            try {
                if (c.responseCode != 200) return
                c.inputStream.use { input -> FileOutputStream(part).use { out -> input.copyTo(out, 65536); out.fd.sync() } }
            } finally {
                c.disconnect()
            }
            if (part.length() != total) return
            synchronized(videoDir) {
                synchronized(mediaLock) {
                    if (epoch == videoEpoch && !file.isFile && part.renameTo(file)) {
                        tmp = null
                        trimVideos(videoDir, minOf(cap, videoCap))
                    }
                }
            }
        } catch (e: IOException) {
            Log.w(TAG, "video keep failed (${hostOf(remote)}): ${e.javaClass.simpleName}")
        } finally {
            tmp?.delete()
            keeping.remove(remote)
        }
    }

    private inner class VideoStream(
        private val url: String, private val limit: Long, private val cached: FileInputStream?,
        private val head: Prefix?, private val target: File?, private val cap: Long,
    ) : InputStream() {
        private val epoch = videoEpoch
        private var pos = 0L
        private var conn: HttpURLConnection? = null
        private var input: InputStream? = null
        private var tmp: File? = null
        private var sink: FileOutputStream? = null
        private var held = false

        private fun connect(): InputStream {
            input?.let { return it }
            held = downloads.tryAcquire(SLOT_WAIT_S, TimeUnit.SECONDS)
            try {
                val c = open(url, "bytes=$pos-${limit - 1}")
                conn = c
                if (c.responseCode != 206 && !(c.responseCode == 200 && pos == 0L)) {
                    throw IOException("HTTP ${c.responseCode} for a range at $pos")
                }
                return c.inputStream.also { input = it }
            } catch (e: IOException) {
                conn?.disconnect()
                conn = null
                if (held) downloads.release()
                held = false
                throw e
            }
        }

        override fun read(): Int {
            val one = ByteArray(1)
            return if (read(one, 0, 1) <= 0) -1 else one[0].toInt() and 0xff
        }

        override fun read(b: ByteArray, off: Int, len: Int): Int {
            if (len == 0) return 0
            if (pos >= limit) return -1
            val count = minOf(len, available())
            val n = try {
                when {
                    cached != null -> cached.read(b, off, count)
                    head != null && pos < head.bytes.size -> {
                        val take = minOf(count, head.bytes.size - pos.toInt())
                        System.arraycopy(head.bytes, pos.toInt(), b, off, take)
                        take
                    }
                    else -> connect().read(b, off, count)
                }
            } catch (e: IOException) {
                close()
                throw e
            }
            if (n <= 0) {
                close()
                return -1
            }
            if (cached == null && target != null) save(b, off, n, target)
            pos += n
            if (pos == limit) close()
            return n
        }

        // Tee only continuous playback. A seek, short response or full disk discards the partial file.
        private fun save(b: ByteArray, off: Int, n: Int, file: File) {
            try {
                if (pos == 0L) {
                    videoDir.mkdirs()
                    tmp = File.createTempFile("clip", ".tmp", videoDir)
                    sink = FileOutputStream(tmp!!)
                }
                val out = sink ?: return
                out.write(b, off, n)
                if (pos + n == limit) {
                    out.fd.sync()
                    out.close()
                    sink = null
                    synchronized(videoDir) {
                        synchronized(mediaLock) {
                            if (epoch != videoEpoch) tmp!!.delete()
                            else if (tmp!!.renameTo(file)) trimVideos(videoDir, minOf(cap, videoCap))
                        }
                    }
                }
            } catch (_: IOException) {
                discardPartial()
            }
        }

        private fun discardPartial() {
            try { sink?.close() } catch (_: IOException) { }
            sink = null
            tmp?.delete()
            tmp = null
        }

        override fun skip(n: Long): Long {
            if (n <= 0) return 0
            val k = minOf(n, limit - pos)
            pos += k
            cached?.channel?.position(pos)
            disconnect()
            return k
        }

        override fun available(): Int = (limit - pos).coerceIn(0, Int.MAX_VALUE.toLong()).toInt()

        private fun disconnect() {
            discardPartial()
            val c = conn ?: return
            conn = null
            input = null
            try {
                c.disconnect()
            } finally {
                if (held) downloads.release()
                held = false
            }
        }

        override fun close() {
            disconnect()
            cached?.close()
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
        private val mediaLock = Any()
        @Volatile private var imageEpoch = 0
        @Volatile private var videoEpoch = 0
        @Volatile private var imageCap = 128L shl 20
        @Volatile private var videoCap = 256L shl 20
        private var imageBytes = 0L

        internal fun resize(dir: File, cap: Long): Long {
            val files = dir.listFiles { f -> f.isFile && f.extension != "tmp" } ?: return 0
            var bytes = files.sumOf { it.length() }
            if (bytes > cap) for (f in files.sortedBy { it.lastModified() }) {
                val size = f.length()
                if (f.delete()) bytes -= size
                if (bytes <= cap) break
            }
            return bytes
        }

        internal fun manage(root: File, mb: Int, clear: String?) = synchronized(mediaLock) {
            imageCap = mb.coerceIn(64, 4096) * 262144L
            videoCap = imageCap * 2
            val images = clear == "all" || clear == "Images"
            val videos = clear == "all" || clear == "Videos"
            if (images) imageEpoch++
            if (videos) videoEpoch++
            imageBytes = resize(File(root, "sv-img"), if (images) 0 else imageCap)
            imageBytes to resize(File(root, "sv-video"), if (videos) 0 else videoCap)
        }

        private const val SLOT_WAIT_S = 6L

        internal fun cacheBytes(policy: String?): Long =
            (policy?.toIntOrNull()?.takeIf { it in 256..51200 } ?: 0) * 1024L * 1024L

        /** A clip is kept only when caching is on (cap > 0) and it fits. */
        internal fun shouldKeep(cap: Long, total: Long): Boolean = cap > 0 && total in 1..cap

        internal fun trimVideos(dir: File, cap: Long) {
            val clips = dir.listFiles { file -> file.extension == "mp4" } ?: return
            var bytes = clips.sumOf { it.length() }
            if (bytes <= cap) return
            for (file in clips.sortedBy { it.lastModified() }) {
                val size = file.length()
                if (file.delete()) bytes -= size
                if (bytes <= cap) break
            }
        }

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
