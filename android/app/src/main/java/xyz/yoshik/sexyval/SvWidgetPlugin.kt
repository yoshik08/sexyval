package xyz.yoshik.sexyval

import android.util.Log
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import org.json.JSONObject
import java.util.concurrent.Executors

/**
 * The app's side of the Store widget (mobile/live/widget.ts): today's four, the skin index and the background
 * refresh's settings, each saved by WidgetData, then the widget redrawn and the refresh (re)scheduled.
 */
@CapacitorPlugin(name = "SvWidget")
class SvWidgetPlugin : Plugin() {

    private val io = Executors.newSingleThreadExecutor()

    @PluginMethod
    fun setStore(call: PluginCall) {
        val json = call.getString("json") ?: return call.reject("Missing store", "bad_request")
        io.execute {
            try {
                val incoming = WidgetData.parseStore(JSONObject(json)) ?: return@execute call.reject("Unreadable store", "bad_request")
                // The app's copy wins (it is the freshest), keeping what the refresh already notified about.
                val prev = WidgetData.store(context)?.takeIf { it.puuid == incoming.puuid }
                WidgetData.saveStore(context, incoming.copy(source = "app", notifiedFor = prev?.notifiedFor))
                redraw()
                call.resolve()
            } catch (e: Exception) {
                Log.w(StoreWorker.TAG, "widget: ${e.javaClass.simpleName}: ${e.message?.take(120)}")
                call.reject(e.javaClass.simpleName, "error")
            }
        }
    }

    @PluginMethod
    fun setSkins(call: PluginCall) {
        val json = call.getString("json") ?: return call.reject("Missing skins", "bad_request")
        io.execute {
            try {
                if (JSONObject(json).optJSONArray("skins") == null) return@execute call.reject("Unreadable skins", "bad_request")
                WidgetData.write(context, "skins.json", json)
                call.resolve()
            } catch (e: Exception) {
                Log.w(StoreWorker.TAG, "widget: ${e.javaClass.simpleName}: ${e.message?.take(120)}")
                call.reject(e.javaClass.simpleName, "error")
            }
        }
    }

    @PluginMethod
    fun configure(call: PluginCall) {
        val json = call.getString("json") ?: return call.reject("Missing settings", "bad_request")
        io.execute {
            try {
                JSONObject(json) // must parse
                WidgetData.write(context, "config.json", json)
                val after = WidgetData.config(context) ?: return@execute call.reject("Unreadable settings", "bad_request")
                // Another account's store is not the one to show; the new account's (often sent just before) stays.
                if (WidgetRules.dropStoreOnConfigure(WidgetData.store(context)?.puuid, after.puuid)) WidgetData.delete(context, "store.json")
                redraw()
                call.resolve()
            } catch (e: Exception) {
                Log.w(StoreWorker.TAG, "widget: ${e.javaClass.simpleName}: ${e.message?.take(120)}")
                call.reject(e.javaClass.simpleName, "error")
            }
        }
    }

    /** The stores the background refresh fetched since the app last asked, for its store history. */
    @PluginMethod
    fun takeCaptures(call: PluginCall) {
        io.execute {
            try {
                call.resolve(com.getcapacitor.JSObject().put("json", WidgetData.takeCaptures(context).toString()))
            } catch (e: Exception) {
                Log.w(StoreWorker.TAG, "widget: ${e.javaClass.simpleName}: ${e.message?.take(120)}")
                call.reject(e.javaClass.simpleName, "error")
            }
        }
    }

    @PluginMethod
    fun clear(call: PluginCall) {
        io.execute {
            WidgetData.delete(context, "config.json", "store.json")
            StoreScheduler.cancelAll(context)
            StoreWidget.renderAll(context, fetchImages = false)
            call.resolve()
        }
    }

    /**
     * A quick redraw from the picture cache, then a background job fetches missing pictures and redraws again: the
     * plugin's own thread never waits on the network, so the next update from the app is never held up.
     */
    private fun redraw() {
        StoreWidget.renderAll(context, fetchImages = false)
        StoreScheduler.renderSoon(context)
        StoreScheduler.sync(context)
    }

    override fun handleOnDestroy() {
        io.shutdown()
    }
}
