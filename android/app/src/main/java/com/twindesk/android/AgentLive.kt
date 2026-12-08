// Seam (fork of TwinDesk) — Copyright (C) 2026 inukaasith & Seam contributors. GPL-3.0, see LICENSE.
// Live Antigravity agent progress & remote Approve / Deny prompts from the connected PC.
package com.twindesk.android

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

    @Volatile var active: Boolean = false; private set
    @Volatile var status: String = "idle"; private set
    @Volatile var title: String = ""; private set
    @Volatile var focus: String = ""; private set
    @Volatile var steps: List<Step> = emptyList(); private set
    @Volatile var done: Int = 0; private set
    @Volatile var total: Int = 0; private set
    @Volatile var progress: Int = -1; private set
    @Volatile var pending: PendingAsk? = null; private set

    private var lastAskNotifiedId: String = ""

    override fun onMessage(t: String, m: JSONObject): Boolean {
        when (t) {
            "agent.state" -> {
                active = m.optBoolean("active", false)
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
                    active = true
                    status = "waiting"
                    if (m.optString("title", "").isNotEmpty()) title = m.optString("title", "")
                    focus = "Approval needed: ${p.summary}"
                    syncNotifications(forceAsk = true)
                    core.changed()
                }
                return true
            }
        }
        return false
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
        lastAskNotifiedId = ""
        Notify.cancelAgent(core.ctx)
        Notify.cancelAgentAsk(core.ctx)
        core.changed()
    }

    private fun syncNotifications(forceAsk: Boolean = false) {
        val hostName = core.host?.name ?: "PC"
        val p = pending
        if (p != null) {
            if (forceAsk || lastAskNotifiedId != p.id) {
                lastAskNotifiedId = p.id
                Notify.agentAsk(core.ctx, p.id, p.summary, p.detail, hostName)
            }
        } else {
            lastAskNotifiedId = ""
            Notify.cancelAgentAsk(core.ctx)
        }

        when {
            active || p != null -> {
                Notify.agentProgress(
                    ctx = core.ctx,
                    title = title.ifEmpty { "Antigravity · $hostName" },
                    focus = focus.ifEmpty { "Working…" },
                    done = done,
                    total = total,
                    progress = progress,
                    waiting = status == "waiting" || p != null,
                )
            }
            status == "done" -> {
                Notify.agentDone(
                    ctx = core.ctx,
                    title = title.ifEmpty { "Antigravity · $hostName" },
                    text = focus.ifEmpty { "Task complete" },
                )
            }
            else -> {
                Notify.cancelAgent(core.ctx)
            }
        }
    }
}
