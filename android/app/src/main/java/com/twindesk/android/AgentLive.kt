// Seam (fork of TwinDesk) — Copyright (C) 2026 inukaasith & Seam contributors. GPL-3.0, see LICENSE.
// Live Antigravity agent progress & biometric-gated remote Approve / Deny prompts from the connected PC.
package com.twindesk.android

import android.app.Activity
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricPrompt
import android.os.Build
import android.os.CancellationSignal
import org.json.JSONObject

class AgentLive(core: Core) : Feature(core) {
    data class Step(val title: String, val status: String)
    data class PendingAsk(
        val id: String,
        val tool: String,
        val summary: String,
        val detail: String,
        val expiresAt: Long,
    )
    data class DesktopAsk(
        val id: String,
        val tool: String,
        val summary: String,
        val detail: String,
    )

    @Volatile var active: Boolean = false; private set
    @Volatile var agentLabel: String = ""; private set
    @Volatile var status: String = "idle"; private set
    @Volatile var title: String = ""; private set
    @Volatile var focus: String = ""; private set
    @Volatile var steps: List<Step> = emptyList(); private set
    @Volatile var done: Int = 0; private set
    @Volatile var total: Int = 0; private set
    @Volatile var progress: Int = -1; private set
    @Volatile var pending: PendingAsk? = null; private set
    @Volatile var desktopAsk: DesktopAsk? = null; private set
    @Volatile var authError: String = ""; private set

    private var lastAskNotifiedId: String = ""

    override fun onMessage(t: String, m: JSONObject): Boolean {
        when (t) {
            "agent.state" -> {
                active = m.optBoolean("active", false)
                val lbl = m.optString("agentLabel", "")
                if (lbl.isNotEmpty()) agentLabel = lbl
                status = m.optString("status", "idle")
                title = m.optString("title", "")
                focus = m.optString("focus", "")
                done = m.optInt("done", 0)
                total = m.optInt("total", 0)
                progress = m.optInt("progress", -1)

                val arr = m.optJSONArray("steps")
                val list = mutableListOf<Step>()
                if (arr != null) {
                    for (i in 0 until minOf(arr.length(), 12)) {
                        val o = arr.optJSONObject(i) ?: continue
                        val st = o.optString("title", "")
                        if (st.isNotEmpty()) list += Step(st, o.optString("status", "pending"))
                    }
                }
                steps = list

                val p = m.optJSONObject("pending")
                pending = if (p != null && p.optString("id", "").isNotEmpty()) {
                    PendingAsk(
                        id = p.optString("id", ""),
                        tool = p.optString("tool", ""),
                        summary = p.optString("summary", "Approval needed"),
                        detail = p.optString("detail", ""),
                        expiresAt = p.optLong("expiresAt", 0L),
                    )
                } else {
                    authError = ""
                    null
                }

                val da = m.optJSONObject("desktopAsk")
                desktopAsk = if (da != null && da.optString("id", "").isNotEmpty()) {
                    DesktopAsk(
                        id = da.optString("id", ""),
                        tool = da.optString("tool", ""),
                        summary = da.optString("summary", "Desktop approval needed"),
                        detail = da.optString("detail", ""),
                    )
                } else {
                    null
                }

                syncNotifications()
                core.changed()
                return true
            }
            "agent.ask" -> {
                val id = m.optString("id", "")
                if (id.isNotEmpty()) {
                    val p = PendingAsk(
                        id = id,
                        tool = m.optString("tool", ""),
                        summary = m.optString("summary", "Approval needed"),
                        detail = m.optString("detail", ""),
                        expiresAt = m.optLong("expiresAt", 0L),
                    )
                    pending = p
                    desktopAsk = null
                    authError = ""
                    active = true
                    status = "waiting"
                    val lbl = m.optString("agentLabel", "")
                    if (lbl.isNotEmpty()) agentLabel = lbl
                    if (m.optString("title", "").isNotEmpty()) title = m.optString("title", "")
                    focus = "Approval needed: ${p.summary}"
                    syncNotifications(forceAsk = true)
                    core.changed()
                }
                return true
            }
            "agent.desktop_ask" -> {
                val id = m.optString("id", "")
                if (id.isNotEmpty()) {
                    val da = DesktopAsk(
                        id = id,
                        tool = m.optString("tool", ""),
                        summary = m.optString("summary", "Desktop approval needed"),
                        detail = m.optString("detail", ""),
                    )
                    desktopAsk = da
                    active = true
                    status = "waiting"
                    val lbl = m.optString("agentLabel", "")
                    if (lbl.isNotEmpty()) agentLabel = lbl
                    if (m.optString("title", "").isNotEmpty()) title = m.optString("title", "")
                    focus = "Desktop approval needed: ${da.summary}"
                    syncNotifications(forceAsk = true)
                    core.changed()
                }
                return true
            }
        }
        return false
    }

    var requireBiometric: Boolean
        get() = core.store.flag("agent.requireBiometric", true)
        set(on) {
            core.store.setFlag("agent.requireBiometric", on)
            authError = ""
            core.changed()
        }

    fun approve(activity: Activity?, id: String, summary: String) {
        if (id.isEmpty()) return
        if (!requireBiometric) {
            reply(id, "allow")
            return
        }
        if (activity != null) approveWithBiometric(activity, id, summary)
    }

    // Require BiometricPrompt (fingerprint / strong biometric or device screen lock) before sending
    // "allow" back to the PC when requireBiometric is enabled.
    fun approveWithBiometric(activity: Activity, id: String, summary: String) {
        if (id.isEmpty()) return
        authError = ""
        val builder = BiometricPrompt.Builder(activity)
            .setTitle(tr("Approve agent action"))
            .setSubtitle(summary.ifEmpty { tr("Verify your identity to allow") })
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            builder.setAllowedAuthenticators(
                BiometricManager.Authenticators.BIOMETRIC_STRONG or BiometricManager.Authenticators.DEVICE_CREDENTIAL
            )
        } else {
            @Suppress("DEPRECATION")
            builder.setDeviceCredentialAllowed(true)
        }
        val cancel = CancellationSignal()
        runCatching {
            builder.build().authenticate(
                cancel,
                activity.mainExecutor,
                object : BiometricPrompt.AuthenticationCallback() {
                    override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                        authError = ""
                        reply(id, "allow")
                    }

                    override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                        authError = errString.toString()
                        core.changed()
                    }
                }
            )
        }.onFailure {
            authError = tr("Set a screen lock or fingerprint on this device to approve remotely.")
            core.changed()
        }
    }

    fun reply(id: String, decision: String) {
        if (id.isEmpty()) return
        val dec = when (decision) {
            "allow" -> "allow"
            "deny" -> "deny"
            else -> "ask"
        }
        core.send(
            JSONObject()
                .put("t", "agent.reply")
                .put("id", id)
                .put("decision", dec)
        )
        if (pending?.id == id) {
            pending = null
            authError = ""
            if (status == "waiting") {
                status = "working"
                focus = when (dec) {
                    "allow" -> "Approved — running…"
                    "deny" -> "Denied"
                    else -> "Continuing on PC…"
                }
            }
        }
        Notify.cancelAgentAsk(core.ctx)
        syncNotifications()
        core.changed()
    }

    override fun onClosed() {
        active = false
        status = "idle"
        title = ""
        focus = ""
        steps = emptyList()
        done = 0
        total = 0
        progress = -1
        pending = null
        desktopAsk = null
        authError = ""
        lastAskNotifiedId = ""
        Notify.cancelAgent(core.ctx)
        Notify.cancelAgentAsk(core.ctx)
        core.changed()
    }

    private fun syncNotifications(forceAsk: Boolean = false) {
        val hostName = core.host?.name ?: "PC"
        val agName = agentLabel.ifEmpty { "AI Agent" }
        val p = pending
        val da = desktopAsk
        if (p != null) {
            if (forceAsk || lastAskNotifiedId != p.id) {
                lastAskNotifiedId = p.id
                Notify.agentAsk(core.ctx, p.id, p.summary, p.detail, hostName, agName)
            }
        } else if (da != null) {
            val key = "desk:" + da.id
            if (forceAsk || lastAskNotifiedId != key) {
                lastAskNotifiedId = key
                Notify.agentDesktopAsk(core.ctx, da.summary, da.detail, hostName, agName)
            }
        } else {
            lastAskNotifiedId = ""
            Notify.cancelAgentAsk(core.ctx)
        }

        when {
            active || p != null || da != null -> {
                Notify.agentProgress(
                    ctx = core.ctx,
                    title = title.ifEmpty { "$agName · $hostName" },
                    focus = focus.ifEmpty { "Working…" },
                    done = done,
                    total = total,
                    progress = progress,
                    waiting = status == "waiting" || p != null || da != null,
                )
            }
            status == "done" -> {
                Notify.agentDone(
                    ctx = core.ctx,
                    title = title.ifEmpty { "$agName · $hostName" },
                    text = focus.ifEmpty { "Task complete" },
                )
            }
            else -> {
                Notify.cancelAgent(core.ctx)
            }
        }
    }
}
