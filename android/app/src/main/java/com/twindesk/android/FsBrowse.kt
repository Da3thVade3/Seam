// Seam (fork of TwinDesk) — Copyright (C) 2026 inukaasith & Seam contributors. GPL-3.0, see LICENSE.
// Files on the computer (shared/ui-pfiles.js there): unified Solid Explorer-style phone browser
// with MediaStore categories (photos, videos, documents, downloads, audio), full folder tree
// (fs.list), live image/video thumbnails (fs.thumb), and fast drag-out staging (fs.stage).
// Paths are relative to the storage's top and never leave it. Made by Hub only while it's on.
package com.twindesk.android

import android.graphics.Bitmap
import android.media.ThumbnailUtils
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.StatFs
import android.provider.MediaStore
import android.provider.MediaStore.MediaColumns as C
import android.util.Base64
import android.util.Size
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File

class FsBrowse(private val core: Core, private val hub: Hub? = null) {
    private val root: File = Environment.getExternalStorageDirectory()
    private val rootPrefix: String by lazy { root.canonicalPath.trimEnd('/') + "/" }
    private val wantThumbs = ArrayDeque<String>()
    private var pumping = false
    @Volatile private var stopped = false

    fun stop() {
        stopped = true
        synchronized(wantThumbs) { wantThumbs.clear() }
    }

    // The file at a path from the computer, inside the storage, or null.
    private fun at(path: String): File? {
        val parts = path.split('/').filter { it.isNotEmpty() && it != "." }
        if (parts.any { it == ".." || it.any { c -> c < ' ' } }) return null
        val f = File(root, parts.joinToString("/"))
        val top = root.canonicalPath
        val real = runCatching { f.canonicalPath }.getOrNull() ?: return null
        return if (real == top || real.startsWith("$top/")) f else null
    }

    private fun rel(f: File): String {
        val c = runCatching { f.canonicalPath }.getOrNull() ?: f.absolutePath
        return if (c.startsWith(rootPrefix)) c.removePrefix(rootPrefix) else f.absolutePath.removePrefix(root.absolutePath).trim('/')
    }

    private fun cleanName(n: String): String? {
        val t = n.trim()
        return if (t.isEmpty() || t == "." || t == ".." || t.length > 255 || t.any { it == '/' || it < ' ' }) null else t
    }

    private fun kindOf(name: String): String {
        val ext = name.substringAfterLast('.', "").lowercase()
        return when (ext) {
            in IMG_EXTS -> "image"
            in VID_EXTS -> "video"
            in AUD_EXTS -> "audio"
            in DOC_EXTS -> "doc"
            in ARC_EXTS -> "archive"
            "apk", "apks", "xapk" -> "apk"
            else -> "file"
        }
    }

    private fun folderOf(relPath: String): String {
        val idx = relPath.lastIndexOf('/')
        return if (idx > 0) relPath.substring(0, idx) else ""
    }

    private fun addSpace(out: JSONObject) {
        runCatching { StatFs(root.path).let { out.put("free", it.availableBytes).put("total", it.totalBytes) } }
    }

    fun list(m: JSONObject): JSONObject {
        val path = m.str("path", 1000)
        val out = msg(Proto.T.FS_LIST, "path" to path)
        if (!allowed()) return out.put("error", "All files access is off for Seam on this phone")
        val dir = at(path)
        if (dir == null || !dir.isDirectory) return out.put("error", "That folder isn’t there any more").put("items", JSONArray())
        val hidden = m.optBoolean("hidden")
        val items = JSONArray()
        (dir.listFiles() ?: emptyArray()).filter { hidden || !it.name.startsWith(".") }.take(5000).forEach { f ->
            val d = f.isDirectory
            val r = rel(f)
            val o = JSONObject().put("name", f.name).put("path", r).put("dir", d).put("at", f.lastModified())
            if (d) o.put("n", f.list()?.count { hidden || !it.startsWith(".") } ?: 0)
            else o.put("size", f.length()).put("kind", kindOf(f.name))
            items.put(o)
        }
        addSpace(out)
        return out.put("items", items)
    }

    // Solid Explorer-style category view: photos, videos, documents, downloads, audio.
    fun cat(m: JSONObject): JSONObject {
        val cat = m.str("cat", 20).lowercase()
        val q = m.str("q", 120).trim().lowercase()
        val limit = m.optInt("n", 300).coerceIn(1, 600)
        val out = msg(Proto.T.FS_CAT, "cat" to cat, "q" to q)
        if (!allowed()) return out.put("error", "All files access is off for Seam on this phone").put("items", JSONArray())
        val items = JSONArray()
        if (cat == "downloads") {
            val dl = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
            if (dl != null && dl.isDirectory) {
                val found = ArrayList<File>()
                fun walk(dir: File, depth: Int) {
                    val kids = dir.listFiles() ?: return
                    for (f in kids) {
                        if (f.name.startsWith(".")) continue
                        if (f.isFile) {
                            if (q.isEmpty() || f.name.lowercase().contains(q)) found += f
                        } else if (f.isDirectory && depth < 2) {
                            walk(f, depth + 1)
                        }
                    }
                }
                walk(dl, 0)
                found.sortByDescending { it.lastModified() }
                for (f in found.take(limit)) {
                    val r = rel(f)
                    items.put(
                        JSONObject().put("name", f.name).put("path", r).put("dir", false)
                            .put("size", f.length()).put("at", f.lastModified())
                            .put("kind", kindOf(f.name)).put("folder", folderOf(r)),
                    )
                }
            }
            addSpace(out)
            return out.put("items", items)
        }

        val cr = core.ctx.contentResolver
        val (uri, cols, sel) = when (cat) {
            "photos" -> Triple(
                MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
                arrayOf(C.DATA, C.DISPLAY_NAME, C.SIZE, C.DATE_MODIFIED, C.DATE_TAKEN),
                "${C.SIZE} > 0",
            )
            "videos" -> Triple(
                MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
                arrayOf(C.DATA, C.DISPLAY_NAME, C.SIZE, C.DATE_MODIFIED, C.DURATION),
                "${C.SIZE} > 0",
            )
            "audio" -> Triple(
                MediaStore.Audio.Media.EXTERNAL_CONTENT_URI,
                arrayOf(C.DATA, C.DISPLAY_NAME, C.SIZE, C.DATE_MODIFIED, C.DURATION),
                "${C.SIZE} > 0",
            )
            "documents" -> Triple(
                MediaStore.Files.getContentUri(MediaStore.VOLUME_EXTERNAL),
                arrayOf(C.DATA, C.DISPLAY_NAME, C.SIZE, C.DATE_MODIFIED),
                "${C.SIZE} > 0",
            )
            else -> return out.put("error", "Unknown category").put("items", items)
        }
        val seen = HashSet<String>()
        runCatching {
            cr.query(uri, cols, sel, null, "${C.DATE_MODIFIED} DESC")?.use { c ->
                while (c.moveToNext() && items.length() < limit) {
                    val rawPath = c.getString(0) ?: continue
                    val f = File(rawPath)
                    val r = rel(f)
                    if (r.isEmpty() || r == rawPath || r.startsWith("Android/data/") || r.startsWith("Android/obb/")) continue
                    if (r.split('/').any { it.startsWith(".") }) continue
                    val name = (c.getString(1) ?: f.name).ifEmpty { f.name }
                    val kind = kindOf(name)
                    if (cat == "documents" && kind !in DOC_CAT_KINDS) continue
                    if (q.isNotEmpty() && !name.lowercase().contains(q) && !r.lowercase().contains(q)) continue
                    if (!seen.add(r)) continue
                    if (!f.isFile) continue
                    val size = c.getLong(2).takeIf { it > 0 } ?: f.length()
                    val mod = c.getLong(3) * 1000L
                    val at = when (cat) {
                        "photos" -> c.getLong(4).takeIf { it > 0 } ?: mod.takeIf { it > 0 } ?: f.lastModified()
                        else -> mod.takeIf { it > 0 } ?: f.lastModified()
                    }
                    val o = JSONObject().put("name", name).put("path", r).put("dir", false)
                        .put("size", size).put("at", at)
                        .put("kind", if (cat == "photos") "image" else if (cat == "videos") "video" else if (cat == "audio") "audio" else kind)
                        .put("folder", folderOf(r))
                    if (cat == "videos" || cat == "audio") {
                        val dur = c.getLong(4)
                        if (dur > 0) o.put("dur", dur)
                    }
                    items.put(o)
                }
            }
        }
        addSpace(out)
        return out.put("items", items)
    }

    // Queue image/video thumbnails by relative storage path (latest viewport wins).
    fun thumbs(paths: JSONArray?) {
        val list = (0 until (paths?.length() ?: 0)).map { paths!!.optString(it).take(1000) }.filter { it.isNotEmpty() }.take(200)
        synchronized(wantThumbs) {
            wantThumbs.clear()
            wantThumbs.addAll(list)
            if (pumping || list.isEmpty()) return
            pumping = true
        }
        val runThumb = { pumpThumbs() }
        if (hub != null) hub.run(runThumb) else core.bg.execute(runThumb)
    }

    private fun pumpThumbs() {
        try {
            while (!stopped && core.link.connected && !core.link.ble) {
                val p = synchronized(wantThumbs) { wantThumbs.removeFirstOrNull() } ?: break
                while (core.link.queued() > 256 * 1024 && !stopped) Thread.sleep(5)
                val f = at(p)?.takeIf { it.isFile }
                val data = if (f != null) makeThumb(f) else null
                core.send(msg(Proto.T.FS_THUMB, "path" to p, "data" to data))
            }
        } finally {
            synchronized(wantThumbs) {
                pumping = false
                if (wantThumbs.isNotEmpty() && !stopped) {
                    pumping = true
                    if (hub != null) hub.run { pumpThumbs() } else core.bg.execute { pumpThumbs() }
                }
            }
        }
    }

    private fun makeThumb(f: File): String? = runCatching {
        val kind = kindOf(f.name)
        val bm: Bitmap = when {
            kind == "image" && Build.VERSION.SDK_INT >= 29 -> ThumbnailUtils.createImageThumbnail(f, Size(256, 256), null)
            kind == "video" && Build.VERSION.SDK_INT >= 29 -> ThumbnailUtils.createVideoThumbnail(f, Size(256, 256), null)
            else -> return null
        }
        try {
            val out = ByteArrayOutputStream()
            bm.compress(Bitmap.CompressFormat.JPEG, 72, out)
            "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
        } finally {
            bm.recycle()
        }
    }.getOrNull()

    // Stage a single file (<= 10 MB) for instant native drag-out onto Windows Desktop / apps.
    fun stage(m: JSONObject): JSONObject {
        val path = m.str("path", 1000)
        val out = msg(Proto.T.FS_STAGE, "path" to path)
        if (!allowed()) return out.put("ok", false).put("error", "All files access is off for Seam on this phone")
        val f = at(path)?.takeIf { it.isFile } ?: return out.put("ok", false).put("error", "File not found")
        val len = f.length()
        out.put("name", f.name).put("size", len)
        if (len > MAX_STAGE_BYTES) return out.put("ok", false).put("tooBig", true)
        return runCatching {
            val bytes = f.readBytes()
            out.put("ok", true).put("b64", Base64.encodeToString(bytes, Base64.NO_WRAP))
        }.getOrElse {
            out.put("ok", false).put("error", it.message ?: "Couldn’t read file")
        }
    }

    // mkdir {path (the folder), name} | rename {path (the item), name} | delete {path (the folder), paths}.
    fun act(m: JSONObject): JSONObject {
        val a = m.str("a", 20)
        val path = m.str("path", 1000)
        val done = { ok: Boolean, error: String, folder: String ->
            msg(Proto.T.FS_DONE, "ref" to m.str("ref", 60), "ok" to ok, "error" to error.ifEmpty { null }, "path" to folder)
        }
        if (!allowed()) return done(false, "All files access is off for Seam on this phone", path)
        val f = at(path) ?: return done(false, "Not on this phone’s storage", path)
        val name = cleanName(m.str("name", 300))
        return when (a) {
            "mkdir" -> {
                if (name == null) return done(false, "That name won’t do", path)
                val d = File(f, name)
                if (d.exists()) done(false, "$name is already there", path) else done(d.mkdirs(), if (d.isDirectory) "" else "Couldn’t make $name", path)
            }
            "rename" -> {
                val parent = rel(f.parentFile ?: root)
                if (name == null || f == root) return done(false, "That name won’t do", parent)
                val to = File(f.parentFile, name)
                if (to.exists()) done(false, "$name is already there", parent)
                else done(f.renameTo(to), if (to.exists()) "" else "Couldn’t rename ${f.name}", parent)
            }
            "delete" -> {
                val paths = m.optJSONArray("paths") ?: JSONArray()
                val gone = (0 until paths.length()).mapNotNull { at(paths.optString(it)) }.filter { it != root }
                val failed = gone.count { !it.deleteRecursively() }
                done(failed == 0, if (failed == 0) "" else "Couldn’t delete ${Files.plural(failed, "item")}", path)
            }
            else -> done(false, "", path)
        }
    }

    // To the computer's Downloads, folders with what's in them (their paths kept).
    fun save(paths: JSONArray?) {
        if (!allowed()) return
        val items = ArrayList<Files.Item>()
        for (i in 0 until (paths?.length() ?: 0)) {
            val f = at(paths!!.optString(i)) ?: continue
            if (f == root) continue
            val base = f.parentFile ?: root
            f.walkTopDown().filter { it.isFile }.take(10000 - items.size).forEach { x ->
                items += Files.Item(Uri.fromFile(x), x.name, x.length(), x.relativeTo(base).invariantSeparatorsPath)
            }
            if (items.size >= 10000) break
        }
        if (items.isNotEmpty()) core.files.send(items, "send")
    }

    // The computer's next batch (its Upload) goes into this folder; the folder is listed again after.
    fun expect(batch: String, path: String) {
        if (batch.isEmpty() || !allowed()) return
        val dir = at(path)?.takeIf { it.isDirectory } ?: return
        core.files.expect(batch, Files.Target(false, dir, where = rel(dir).ifEmpty { tr("Storage") }, keepBoth = true) {
            core.send(msg(Proto.T.FS_DONE, "ok" to it.ok, "error" to if (it.ok) null else "Not everything arrived", "path" to path))
        })
    }

    companion object {
        private const val MAX_STAGE_BYTES = 10L * 1024 * 1024
        private val IMG_EXTS = setOf("jpg", "jpeg", "png", "webp", "gif", "heic", "heif", "bmp", "dng", "avif")
        private val VID_EXTS = setOf("mp4", "mkv", "mov", "webm", "avi", "3gp", "m4v", "ts")
        private val AUD_EXTS = setOf("mp3", "m4a", "flac", "wav", "ogg", "opus", "aac", "wma", "amr")
        private val DOC_EXTS = setOf("pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "txt", "md", "csv", "rtf", "odt", "ods", "odp", "epub", "json", "xml", "html", "htm")
        private val ARC_EXTS = setOf("zip", "rar", "7z", "tar", "gz", "bz2", "xz")
        private val DOC_CAT_KINDS = setOf("doc", "archive", "apk")

        // All files access (Android 11 and later; Files isn't offered before).
        fun allowed() = Build.VERSION.SDK_INT >= 30 && Environment.isExternalStorageManager()
    }
}
