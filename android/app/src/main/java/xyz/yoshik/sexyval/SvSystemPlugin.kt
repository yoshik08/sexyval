package xyz.yoshik.sexyval

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import androidx.activity.result.ActivityResult
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import java.util.concurrent.Executors

/**
 * The system pieces the shared app asks its shell for (core/app.ts AppShell): open a link in the browser, save a
 * file where the user picks (desktop: a save dialog), pick a file or a photo (desktop: an open dialog). Files go
 * through the system's own pickers, so the app needs no storage permission.
 */
@CapacitorPlugin(name = "SvSystem")
class SvSystemPlugin : Plugin() {

    private val io = Executors.newSingleThreadExecutor()

    @PluginMethod
    fun open(call: PluginCall) {
        val url = call.getString("url") ?: return call.reject("Missing URL", "bad_request")
        val uri = Uri.parse(url)
        if (uri.scheme != "https") return call.reject("Only https links open", "bad_request")
        try {
            activity.startActivity(Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            call.resolve()
        } catch (_: ActivityNotFoundException) {
            call.reject("No browser on this phone", "unavailable")
        }
    }

    /** Asks where to save (Storage Access Framework), then writes `base64` there. Resolves with the file's name, or `saved: false`. */
    @PluginMethod
    fun saveFile(call: PluginCall) {
        val name = call.getString("name") ?: return call.reject("Missing name", "bad_request")
        call.getString("base64") ?: return call.reject("Missing data", "bad_request")
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType(call.getString("mime") ?: "application/octet-stream")
            .putExtra(Intent.EXTRA_TITLE, name)
        startActivityForResult(call, intent, "saveDone")
    }

    @ActivityCallback
    private fun saveDone(call: PluginCall?, result: ActivityResult) {
        call ?: return
        val uri = result.data?.data
        if (result.resultCode != Activity.RESULT_OK || uri == null) {
            bridge.releaseCall(call)
            return call.resolve(JSObject().put("saved", false))
        }
        val data = call.getString("base64")!!
        io.execute {
            try {
                context.contentResolver.openOutputStream(uri, "wt")!!.use { it.write(Base64.decode(data, Base64.NO_WRAP)) }
                call.resolve(JSObject().put("saved", true).put("name", displayName(uri) ?: call.getString("name")))
            } catch (e: Exception) {
                call.reject("Could not save the file", "storage")
            } finally {
                bridge.releaseCall(call)
            }
        }
    }

    /** A file (or, with `image`, a photo from the system photo picker). Refused before reading past `maxBytes`. */
    @PluginMethod
    fun pickFile(call: PluginCall) {
        val image = call.getBoolean("image", false) == true
        val intent = if (image) {
            Intent("android.provider.action.PICK_IMAGES").setType("image/*").takeIf { it.resolveActivity(context.packageManager) != null }
                ?: Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*")
        } else {
            Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
        }
        startActivityForResult(call, intent, "pickDone")
    }

    @ActivityCallback
    private fun pickDone(call: PluginCall?, result: ActivityResult) {
        call ?: return
        val uri = result.data?.data
        if (result.resultCode != Activity.RESULT_OK || uri == null) {
            bridge.releaseCall(call)
            return call.resolve(JSObject().put("picked", false))
        }
        val max = (call.getInt("maxBytes") ?: (16 * 1024 * 1024)).toLong()
        io.execute {
            try {
                val size = context.contentResolver.query(uri, arrayOf(OpenableColumns.SIZE), null, null, null)?.use { c -> if (c.moveToFirst() && !c.isNull(0)) c.getLong(0) else null }
                if (size != null && size > max) return@execute call.reject("File too large", "too_large")
                val bytes = context.contentResolver.openInputStream(uri)!!.use { input ->
                    val out = java.io.ByteArrayOutputStream()
                    val buf = ByteArray(64 * 1024)
                    var total = 0L
                    while (true) {
                        val n = input.read(buf)
                        if (n < 0) break
                        total += n
                        if (total > max) throw IllegalStateException("too large")
                        out.write(buf, 0, n)
                    }
                    out.toByteArray()
                }
                call.resolve(JSObject().put("picked", true).put("name", displayName(uri) ?: "file").put("base64", Base64.encodeToString(bytes, Base64.NO_WRAP)))
            } catch (_: IllegalStateException) {
                call.reject("File too large", "too_large")
            } catch (_: Exception) {
                call.reject("Could not read the file", "storage")
            } finally {
                bridge.releaseCall(call)
            }
        }
    }

    private fun displayName(uri: Uri): String? =
        context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c -> if (c.moveToFirst()) c.getString(0) else null }

    override fun handleOnDestroy() {
        io.shutdown()
    }
}
