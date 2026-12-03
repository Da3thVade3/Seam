// TwinDesk (TabDeck fork) — GPL-3.0, see LICENSE.
// Standard build: supports 1-tap Magisk root (su) elevation on rooted devices without bundling Shizuku.
package com.twindesk.android

import android.content.Context
import android.util.Log

object Elevate {
    private val rootAvailable by lazy {
        listOf("/system/bin/su", "/system/xbin/su", "/sbin/su", "/su/bin/su", "/data/adb/magisk/magisk")
            .any { java.io.File(it).exists() }
    }
    val supported get() = rootAvailable
    const val SHIZUKU = ""
    enum class State { Missing, Stopped, Ask, Ready, RootReady }
    @Volatile var last = ""
        private set
    @Volatile var busy = false
        private set

    fun state(@Suppress("UNUSED_PARAMETER") ctx: Context) = if (rootAvailable) State.RootReady else State.Missing

    private fun commands(pkg: String) = listOf(
        "pm grant $pkg android.permission.WRITE_SECURE_SETTINGS",
        "pm grant $pkg android.permission.POST_NOTIFICATIONS",
        "appops set $pkg SYSTEM_ALERT_WINDOW allow",
        "dumpsys deviceidle whitelist +$pkg",
        "appops set $pkg RUN_ANY_IN_BACKGROUND allow",
        "appops set $pkg GET_USAGE_STATS allow",
        "appops set $pkg WRITE_SETTINGS allow",
        "cmd notification allow_dnd $pkg",
    )

    fun grant(ctx: Context, core: Core) {
        if (!rootAvailable || busy) return
        busy = true
        core.changed()
        Thread {
            val failed = commands(ctx.packageName).count { cmd ->
                runCatching {
                    val p = ProcessBuilder("su", "-c", cmd).redirectErrorStream(true).start()
                    val out = p.inputStream.bufferedReader().readText()
                    val code = p.waitFor()
                    if (code != 0) Log.i("TwinDesk", "elevate(su): $cmd -> $code ${out.take(120)}")
                    code == 0 && !out.contains("Exception")
                }.getOrDefault(false).not()
            }
            last = if (failed == 0) tr("Granted") else tr("Granted, except {count} this Android doesn’t have", "count" to failed)
            busy = false
            core.changed()
        }.apply { isDaemon = true }.start()
    }
}
