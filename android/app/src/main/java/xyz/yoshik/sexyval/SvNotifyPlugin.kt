package xyz.yoshik.sexyval

import android.Manifest
import android.content.Intent
import android.os.Build
import android.provider.Settings
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback

/**
 * Notifications for the shared app (core/app.ts AppShell.notify; desktop: Windows notifications). The web app asks
 * for the permission at a moment that explains it (after sign-in, design spec C6), posts through [Notify], and
 * gets an `open` event with the screen to show when one is tapped, also when the tap started the app.
 */
@CapacitorPlugin(
    name = "SvNotify",
    permissions = [Permission(alias = "notifications", strings = [Manifest.permission.POST_NOTIFICATIONS])],
)
class SvNotifyPlugin : Plugin() {

    override fun load() {
        Notify.createChannels(context)
        opened(activity?.intent)
    }

    override fun handleOnNewIntent(intent: Intent) {
        opened(intent)
    }

    /** A tapped notification's destination; kept until the web app listens (a cold start from the shade). */
    private fun opened(intent: Intent?) {
        val nav = intent?.getStringExtra(Notify.EXTRA_NAV) ?: return
        intent.removeExtra(Notify.EXTRA_NAV)
        if (NotifyRules.navAllowed(nav)) notifyListeners("open", JSObject().put("nav", nav), true)
    }

    /** `granted`, `prompt` (Android can still ask) or `denied` (off in Android's settings, or refused). */
    @PluginMethod
    fun state(call: PluginCall) {
        call.resolve(JSObject().put("permission", permission()))
    }

    @PluginMethod
    fun request(call: PluginCall) {
        if (Build.VERSION.SDK_INT < 33 || permission() != "prompt") return call.resolve(JSObject().put("permission", permission()))
        requestPermissionForAlias("notifications", call, "requestDone")
    }

    @PermissionCallback
    private fun requestDone(call: PluginCall) {
        call.resolve(JSObject().put("permission", permission()))
    }

    @PluginMethod
    fun show(call: PluginCall) {
        val channel = call.getString("channel")
        val title = call.getString("title")
        if (!Notify.channelKnown(channel) || title.isNullOrBlank()) return call.reject("Unknown notification", "bad_request")
        val accent = Notify.accent(call.getString("accent"))
        val countdown = call.getLong("countdownTo")
        // The watchlist picture may need a download: never on the caller's thread for long (8 s cap in SvMedia).
        val picture = call.getString("image")?.let { try { Notify.skinPicture(context, it, call.getString("color")) } catch (_: Exception) { null } }
        val live = Notify.Live(ongoing = call.getBoolean("ongoing", false) == true, countdownTo = countdown, color = accent, picture = picture)
        val posted = Notify.post(context, channel!!, title, call.getString("body") ?: "", call.getString("nav"), call.getString("tag"), live)
        call.resolve(JSObject().put("posted", posted))
    }

    @PluginMethod
    fun cancel(call: PluginCall) {
        val tag = call.getString("tag") ?: return call.reject("Missing tag", "bad_request")
        Notify.cancel(context, tag)
        call.resolve()
    }

    /** Android's notification settings for SexyVal (to turn them back on after a refusal). */
    @PluginMethod
    fun openSettings(call: PluginCall) {
        val intent = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
            .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        activity.startActivity(intent)
        call.resolve()
    }

    private fun permission(): String {
        if (Notify.allowed(context)) return "granted"
        if (Build.VERSION.SDK_INT < 33) return "denied"
        // Granted but switched off in Android's settings counts as denied: only the settings page turns it back on.
        return when (getPermissionState("notifications")) {
            PermissionState.PROMPT, PermissionState.PROMPT_WITH_RATIONALE -> "prompt"
            else -> "denied"
        }
    }
}
