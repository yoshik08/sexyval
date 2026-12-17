package xyz.yoshik.sexyval

/**
 * Hard rule 6 for the widget's background refresh, the same rule as shared/reauthPolicy.ts (desktop and the app):
 * Riot's login page counts at most once every 2 hours, and only the third counted answer in a row says "Sign in
 * again". Anything else (no network, 5xx, a captcha) never counts. The worker has no monotonic clock across runs, so
 * only the wall clock is used, and a clock that went backwards counts as no time at all. Pure (JVM unit tests).
 */
object ReauthRules {
    const val STRIKE_GAP_MS = 2 * 3600_000L
    const val STRIKES_TO_EXPIRE = 3

    data class Streak(val strikes: Int, val attempts: Int, val firstAt: Long, val lastStrikeAt: Long)

    data class Verdict(val streak: Streak, val counted: Boolean, val expire: Boolean)

    fun onLoginForm(prev: Streak?, now: Long): Verdict {
        val attempts = (prev?.attempts ?: 0) + 1
        val counted = prev == null || prev.strikes == 0 || (now - prev.lastStrikeAt).coerceAtLeast(0) >= STRIKE_GAP_MS
        val strikes = (prev?.strikes ?: 0) + if (counted) 1 else 0
        val streak = if (counted) Streak(strikes, attempts, prev?.firstAt ?: now, now) else prev!!.copy(attempts = attempts)
        return Verdict(streak, counted, strikes >= STRIKES_TO_EXPIRE)
    }
}
