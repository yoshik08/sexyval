package xyz.yoshik.sexyval

import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.io.IOException
import kotlin.concurrent.thread

/**
 * Live watch (opt-in, Settings › Notifications; docs/android-design.md C8): while Valorant is open on the PC, a
 * foreground service with a quiet persistent notification checks the party the way the app does (glz party, pregame
 * and core-game, LiveRules cadence) and posts Match found, then the agent-select / match notice, even with the app
 * closed. Read-only (rule 2, rule 5). Tokens are minted from the saved cookies and live only in this process's memory
 * (rule 4); Riot's login page stops the watch instead of counting towards "Sign in again" (StoreWorker counts). While
 * the app is on screen its own game loop does this, so the service only waits. It stops itself once Valorant has
 * been closed for 15 minutes, and is started again the next time the app is opened.
 */
class LiveWatchService : Service() {

    @Volatile private var running = false
    private var worker: Thread? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            // Stops for now; the app starts it again next time it's opened while the setting is on.
            stopNow()
            return START_NOT_STICKY
        }
        Notify.createChannels(this)
        ServiceCompat.startForeground(this, ID, status(LiveRules.status(LiveRules.Phase.OFFLINE)), if (Build.VERSION.SDK_INT >= 34) ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE else 0)
        if (!running) {
            running = true
            worker = thread(name = "sv-live-watch", isDaemon = true) { loop() }
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        running = false
        worker?.interrupt()
        super.onDestroy()
    }

    private fun stopNow() {
        running = false
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun loop() {
        var token: StoreFetcher.Auth.Ok? = null
        var mintedAt = 0L
        var phase = LiveRules.Phase.OFFLINE
        var offlineSince: Long? = System.currentTimeMillis()
        var lastKey: String? = null
        var shown = ""
        var failures = 0
        while (running) {
            val cfg = WidgetData.config(this)
            if (cfg == null || !cfg.liveWatch || cfg.glz.isEmpty()) break
            val now = System.currentTimeMillis()
            if (LiveRules.shouldStop(offlineSince, now)) {
                Log.i(TAG, "Valorant closed for a while: stopping")
                break
            }
            if (AppVisibility.foreground) {
                // The app's own loop is polling; don't double the requests.
                sleep(5_000)
                continue
            }
            val fetcher = StoreFetcher(this, cfg)
            if (token == null || now - mintedAt > 45 * 60_000L) {
                when (val a = fetcher.auth()) {
                    is StoreFetcher.Auth.Ok -> {
                        token = a
                        mintedAt = now
                    }
                    is StoreFetcher.Auth.SignInNeeded -> {
                        Log.i(TAG, "Riot's login page: Live watch stops (the app decides about the account)")
                        break
                    }
                    is StoreFetcher.Auth.Failed -> {
                        failures++
                        sleep(minOf(300_000L, 15_000L * failures))
                        continue
                    }
                }
            }
            val t = token!!
            val headers = cfg.riotHeaders + mapOf("Authorization" to "Bearer ${t.token}", "X-Riot-Entitlements-JWT" to t.entitlement)
            val glz = cfg.glz.trimEnd('/')
            var match: LiveRules.Match? = null
            val next = try {
                val party = fetcher.request("$glz/parties/v1/players/${cfg.puuid}", "GET", headers)
                if (party.first == 400 || party.first == 401) {
                    token = null
                    continue
                }
                val partyId = if (party.first == 200) JSONObject(party.second).optString("CurrentPartyID") else ""
                if (partyId.isEmpty()) {
                    LiveRules.Phase.OFFLINE
                } else {
                    val pre = fetcher.request("$glz/pregame/v1/players/${cfg.puuid}", "GET", headers)
                    val preId = if (pre.first == 200) JSONObject(pre.second).optString("MatchID") else ""
                    if (preId.isNotEmpty()) {
                        match = pregame(fetcher, glz, preId, headers, cfg)
                        LiveRules.Phase.PREGAME
                    } else {
                        val core = fetcher.request("$glz/core-game/v1/players/${cfg.puuid}", "GET", headers)
                        val coreId = if (core.first == 200) JSONObject(core.second).optString("MatchID") else ""
                        if (coreId.isNotEmpty()) {
                            match = coreGame(fetcher, glz, coreId, headers, cfg)
                            LiveRules.Phase.INGAME
                        } else {
                            val p = fetcher.request("$glz/parties/v1/parties/$partyId", "GET", headers)
                            LiveRules.partyPhase(if (p.first == 200) JSONObject(p.second).optString("State") else null)
                        }
                    }
                }
            } catch (e: IOException) {
                failures++
                Log.i(TAG, "probe failed (${e.javaClass.simpleName})")
                sleep(minOf(60_000L, 5_000L * failures))
                continue
            } catch (e: Exception) {
                failures++
                sleep(15_000)
                continue
            }
            failures = 0
            offlineSince = if (next == LiveRules.Phase.OFFLINE) (offlineSince ?: now) else null
            for (n in LiveRules.notices(phase, next, match, lastKey)) {
                when (n) {
                    is LiveRules.Notice.MatchFound -> if (cfg.notifications) Notify.post(this, "match", n.title, n.body, "live", "match")
                    is LiveRules.Notice.Ongoing -> {
                        lastKey = n.key
                        if (cfg.notifications) Notify.post(this, "live", n.title, n.body, "live", "live", Notify.Live(ongoing = true, countdownTo = n.endsAt, color = Notify.accent(n.accent)))
                    }
                    LiveRules.Notice.Clear -> {
                        lastKey = null
                        Notify.cancel(this, "live")
                        Notify.cancel(this, "match")
                    }
                }
            }
            phase = next
            val line = LiveRules.status(phase)
            if (line != shown) {
                shown = line
                Notify.notifyRaw(this, ID, status(line))
            }
            sleep(LiveRules.delayMs(phase))
        }
        if (running) Main.post { stopNow() }
    }

    private fun pregame(f: StoreFetcher, glz: String, id: String, h: Map<String, String>, cfg: WidgetData.Config): LiveRules.Match {
        val r = f.request("$glz/pregame/v1/matches/$id", "GET", h)
        if (r.first != 200) return LiveRules.Match(id, null, null, null, null)
        val o = JSONObject(r.second)
        val ns = o.optLong("PhaseTimeRemainingNS", 0)
        val team = o.optJSONObject("AllyTeam")?.optString("TeamID")
        val queue = o.optString("QueueID")
        return LiveRules.Match(id, LiveRules.mapName(o.optString("MapID"), cfg.maps), LiveRules.side(team, queue),
            if (ns > 0) System.currentTimeMillis() + ns / 1_000_000 else null, queue)
    }

    private fun coreGame(f: StoreFetcher, glz: String, id: String, h: Map<String, String>, cfg: WidgetData.Config): LiveRules.Match {
        val r = f.request("$glz/core-game/v1/matches/$id", "GET", h)
        if (r.first != 200) return LiveRules.Match(id, null, null, null, null)
        val o = JSONObject(r.second)
        val queue = o.optJSONObject("MatchmakingData")?.optString("QueueID")?.takeIf { it.isNotBlank() } ?: o.optString("QueueID")
        val players = o.optJSONArray("Players")
        val me = (0 until (players?.length() ?: 0)).asSequence().mapNotNull { players?.optJSONObject(it) }
            .firstOrNull { it.optString("Subject") == cfg.puuid }
        return LiveRules.Match(id, LiveRules.mapName(o.optString("MapID"), cfg.maps),
            LiveRules.side(me?.optString("TeamID"), queue), null, queue)
    }

    private fun sleep(ms: Long) {
        try {
            Thread.sleep(ms)
        } catch (_: InterruptedException) {
            running = false
        }
    }

    private fun status(text: String): Notification {
        val open = PendingIntent.getActivity(
            this, ID,
            Intent(this, MainActivity::class.java).setAction(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP).putExtra(Notify.EXTRA_NAV, "live"),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val stop = PendingIntent.getService(this, ID + 1, Intent(this, LiveWatchService::class.java).setAction(ACTION_STOP), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        return NotificationCompat.Builder(this, "watch")
            .setSmallIcon(R.drawable.ic_stat_sexyval)
            .setColor(0xFFF5F5F7.toInt())
            .setContentTitle("Live watch")
            .setContentText(text)
            .setContentIntent(open)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .addAction(0, "Stop", stop)
            .build()
    }

    private object Main {
        private val main = android.os.Handler(android.os.Looper.getMainLooper())
        fun post(r: () -> Unit) {
            main.post(r)
        }
    }

    companion object {
        const val TAG = "SvLiveWatch"
        private const val ID = 7301
        private const val ACTION_STOP = "xyz.yoshik.sexyval.LIVE_WATCH_STOP"

        /** Only while the app is on screen: Android refuses to start a foreground service from the background. */
        fun start(context: Context): Boolean = try {
            ContextCompat.startForegroundService(context, Intent(context, LiveWatchService::class.java))
            true
        } catch (e: Exception) {
            Log.w(TAG, "not started (${e.javaClass.simpleName})")
            false
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, LiveWatchService::class.java))
        }
    }
}

/** Whether the app's activity is on screen (MainActivity onStart/onStop); same process as the services. */
object AppVisibility {
    @Volatile var foreground = false
}
