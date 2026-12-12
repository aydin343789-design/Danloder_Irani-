package com.sunostudio.mobile

import android.app.Activity
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import com.yausername.youtubedl_android.FFmpeg
import com.yausername.youtubedl_android.YoutubeDL
import com.yausername.youtubedl_android.YoutubeDLRequest
import com.yausername.youtubedl_android.YoutubeDLException
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.OutputStream
import java.util.concurrent.Executors
import kotlin.jvm.functions.Function3

class MainActivity : Activity() {
    private lateinit var webView: WebView
    private val worker = Executors.newSingleThreadExecutor()
    @Volatile private var activeProcess = ""

    // The Android wrapper hosts the existing web UI; media extraction runs on-device.
    private val appUrl = "https://suno-studio-2.ai.studio"

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        webView = WebView(this)
        webView.settings.javaScriptEnabled = true
        webView.settings.domStorageEnabled = true
        webView.settings.mediaPlaybackRequiresUserGesture = false
        webView.webChromeClient = WebChromeClient()
        webView.webViewClient = WebViewClient()
        webView.addJavascriptInterface(AndroidBridge(), "AndroidDownloader")
        setContentView(webView)
        try {
            YoutubeDL.getInstance().init(this)
            FFmpeg.getInstance().init(this)
        } catch (e: Exception) {
            sendEvent("error", message = "راه‌اندازی موتور دانلود ناموفق بود: ${e.message ?: "خطای ناشناخته"}")
        }
        if (savedInstanceState == null) webView.loadUrl(appUrl) else webView.restoreState(savedInstanceState)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        webView.saveState(outState)
        super.onSaveInstanceState(outState)
    }

    override fun onBackPressed() {
        if (webView.canGoBack()) webView.goBack() else super.onBackPressed()
    }

    override fun onDestroy() {
        worker.shutdownNow()
        super.onDestroy()
    }

    inner class AndroidBridge {
        @JavascriptInterface
        fun download(url: String, height: Int, platform: String) {
            if (activeProcess.isNotEmpty()) {
                sendEvent("error", message = "یک دانلود دیگر در حال اجراست.")
                return
            }
            val parsed = runCatching { java.net.URL(url) }.getOrNull()
            val host = parsed?.host?.lowercase().orEmpty()
            val allowed = when (platform.lowercase()) {
                "youtube" -> listOf("youtube.com", "youtu.be", "youtube-nocookie.com")
                "instagram" -> listOf("instagram.com", "instagr.am")
                "facebook" -> listOf("facebook.com", "fb.watch", "fb.com")
                else -> emptyList()
            }
            if (parsed?.protocol != "https" || allowed.none { host == it || host.endsWith(".$it") }) {
                sendEvent("error", message = "لینک با بخش انتخاب‌شده مطابقت ندارد.")
                return
            }
            val processId = "suno-studio-${System.currentTimeMillis()}"
            activeProcess = processId
            sendEvent("progress", progress = -1.0, message = "در حال آماده‌سازی موتور داخل گوشی…")
            worker.execute {
                try {
                    val outputDir = File(getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "native-output")
                    if (!outputDir.exists()) outputDir.mkdirs()
                    val before = outputDir.listFiles()?.map { it.name }?.toSet() ?: emptySet()
                    val request = YoutubeDLRequest(url)
                    request.addOption("--no-mtime")
                    request.addOption("--no-playlist")
                    request.addOption("--newline")
                    if (height == 0) {
                        request.addOption("-f", "bestaudio/best")
                        request.addOption("-x")
                        request.addOption("--audio-format", "mp3")
                        request.addOption("--audio-quality", "192K")
                    } else {
                        val format = if (height >= 100000) "bestvideo+bestaudio/best" else "bestvideo[height<=${height}]+bestaudio/best[height<=${height}]/best"
                        request.addOption("-f", format)
                        request.addOption("--merge-output-format", "mp4")
                    }
                    request.addOption("-o", File(outputDir, "%(title).150B.%(ext)s").absolutePath)
                    val callback = Function3<Float, Long, String, Unit> { pct, eta, line ->
                        sendEvent("progress", progress = (pct / 100f).toDouble(), message = line.ifBlank { "در حال دانلود…" })
                        Unit
                    }
                    YoutubeDL.getInstance().execute(request, processId, callback)
                    val output = outputDir.listFiles()
                        ?.filter { it.isFile && it.name !in before }
                        ?.maxByOrNull { it.lastModified() }
                        ?: throw IllegalStateException("فایل خروجی پیدا نشد.")
                    val savedName = copyToPublicDownloads(output)
                    sendEvent("done", message = "دانلود کامل شد؛ فایل در پوشهٔ Download/Suno Studio ذخیره شد.", fileName = savedName)
                } catch (e: Exception) {
                    sendEvent("error", message = e.message ?: "دانلود ناموفق بود.")
                } finally {
                    activeProcess = ""
                }
            }
        }

        @JavascriptInterface
        fun cancel() {
            val id = activeProcess
            if (id.isNotEmpty()) runCatching { YoutubeDL.getInstance().destroyProcessById(id) }
        }

        @JavascriptInterface
        fun openDownloads() {
            val intent = android.content.Intent(android.content.Intent.ACTION_VIEW).apply {
                setDataAndType(android.net.Uri.parse("content://com.android.externalstorage.documents/document/primary%3ADownload%2FSuno%20Studio"), "vnd.android.document/directory")
                addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            runCatching { startActivity(intent) }
        }
    }

    private fun copyToPublicDownloads(source: File): String {
        val mime = when (source.extension.lowercase()) {
            "mp3" -> "audio/mpeg"
            "m4a" -> "audio/mp4"
            "webm" -> "video/webm"
            else -> "video/mp4"
        }
        val values = android.content.ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, source.name)
            put(MediaStore.MediaColumns.MIME_TYPE, mime)
            put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Suno Studio")
            put(MediaStore.MediaColumns.IS_PENDING, 1)
        }
        val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
            ?: throw IllegalStateException("ساخت فایل در پوشه دانلود ممکن نشد.")
        contentResolver.openOutputStream(uri).use { out: OutputStream? ->
            if (out == null) throw IllegalStateException("نوشتن فایل خروجی ممکن نشد.")
            FileInputStream(source).use { input -> input.copyTo(out) }
        }
        values.clear()
        values.put(MediaStore.MediaColumns.IS_PENDING, 0)
        contentResolver.update(uri, values, null, null)
        return source.name
    }

    private fun sendEvent(type: String, progress: Double? = null, message: String? = null, fileName: String? = null) {
        val json = JSONObject().apply {
            put("type", type)
            progress?.let { put("progress", it) }
            message?.let { put("message", it) }
            fileName?.let { put("fileName", it) }
        }.toString()
        runOnUiThread {
            val quoted = JSONObject.quote(json)
            webView.evaluateJavascript("window.__onNativeDownloadEvent && window.__onNativeDownloadEvent($quoted)", null)
        }
    }
}
