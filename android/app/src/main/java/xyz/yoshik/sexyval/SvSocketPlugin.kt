package xyz.yoshik.sexyval

import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.InputStreamReader
import java.io.OutputStream
import java.net.InetSocketAddress
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory

/**
 * A TLS socket for Riot's chat service (XMPP on <region>.chat.si.riotgames.com:5223), which the WebView can't
 * open itself. The XMPP itself lives in TypeScript (core/services/riotChat.ts); this only moves text.
 * Text arrives as "data" events, in order, already decoded as UTF-8.
 */
@CapacitorPlugin(name = "SvSocket")
class SvSocketPlugin : Plugin() {

    private class Conn(val socket: SSLSocket, val out: OutputStream)

    private val conns = ConcurrentHashMap<Int, Conn>()
    private val ids = AtomicInteger(0)
    private val pool = Executors.newCachedThreadPool()

    @PluginMethod
    fun open(call: PluginCall) {
        val host = call.getString("host") ?: return call.reject("Missing host", "bad_request")
        val port = call.getInt("port") ?: 5223
        if (!host.endsWith(".chat.si.riotgames.com")) return call.reject("Only Riot chat hosts", "bad_request")
        pool.execute {
            try {
                val s = SSLSocketFactory.getDefault().createSocket() as SSLSocket
                s.connect(InetSocketAddress(host, port), 10_000)
                s.soTimeout = 0
                s.startHandshake()
                val id = ids.incrementAndGet()
                conns[id] = Conn(s, s.outputStream)
                pool.execute { read(id, s) }
                call.resolve(JSObject().put("id", id))
            } catch (e: Exception) {
                call.reject(e.message ?: "connect failed", "network")
            }
        }
    }

    private fun read(id: Int, s: SSLSocket) {
        try {
            val r = InputStreamReader(s.inputStream, Charsets.UTF_8)
            val buf = CharArray(16_384)
            while (true) {
                val n = r.read(buf)
                if (n < 0) break
                notifyListeners("data", JSObject().put("id", id).put("text", String(buf, 0, n)))
            }
        } catch (_: Exception) {
        } finally {
            conns.remove(id)
            try { s.close() } catch (_: Exception) {}
            notifyListeners("closed", JSObject().put("id", id))
        }
    }

    @PluginMethod
    fun write(call: PluginCall) {
        val c = conns[call.getInt("id") ?: -1] ?: return call.reject("Socket closed", "closed")
        val text = call.getString("text") ?: ""
        pool.execute {
            try {
                synchronized(c) {
                    c.out.write(text.toByteArray(Charsets.UTF_8))
                    c.out.flush()
                }
                call.resolve()
            } catch (e: Exception) {
                call.reject(e.message ?: "write failed", "network")
            }
        }
    }

    @PluginMethod
    fun close(call: PluginCall) {
        val c = conns.remove(call.getInt("id") ?: -1)
        try { c?.socket?.close() } catch (_: Exception) {}
        call.resolve()
    }
}
