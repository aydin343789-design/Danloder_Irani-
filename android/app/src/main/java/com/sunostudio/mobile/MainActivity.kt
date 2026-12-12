package com.sunostudio.mobile

import android.app.Activity
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.ValueCallback
import android.net.Uri
import android.content.Intent
import android.util.Base64
import android.webkit.WebView
import android.webkit.WebViewClient
import com.yausername.ffmpeg.FFmpeg
import com.yausername.youtubedl_android.YoutubeDL
import com.yausername.youtubedl_android.YoutubeDLRequest
import com.yausername.youtubedl_android.YoutubeDLException
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.OutputStream
import java.util.concurrent.Executors

class MainActivity : Activity() {
    private lateinit var webView: WebView
    private val worker = Executors.newSingleThreadExecutor()
    @Volatile private var activeProcess = ""
    @Volatile private var activeFfmpegProcess: Process? = null
    private var pendingFileChooser: ValueCallback<Array<Uri>>? = null
    private val fileChooserRequest = 4412

    // The Android wrapper hosts the existing web UI; media extraction runs on-device.
    private val appUrl = "https://suno-studio-2.ai.studio"

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        webView = WebView(this)
        webView.settings.javaScriptEnabled = true
        webView.settings.domStorageEnabled = true
        webView.settings.mediaPlaybackRequiresUserGesture = false
        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                view: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                pendingFileChooser?.onReceiveValue(null)
                pendingFileChooser = filePathCallback
                val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "*/*"
                }
                return try {
                    startActivityForResult(intent, fileChooserRequest)
                    true
                } catch (_: Exception) {
                    pendingFileChooser?.onReceiveValue(null)
                    pendingFileChooser = null
                    false
                }
            }
        }
        webView.webViewClient = WebViewClient()
        webView.addJavascriptInterface(AndroidBridge(), "AndroidDownloader")
        setContentView(webView)
        try {
            YoutubeDL.getInstance().init(this)
            FFmpeg.init(this)
        } catch (e: Exception) {
            sendEvent("error", message = "راه‌اندازی موتور دانلود ناموفق بود: ${e.message ?: "خطای ناشناخته"}")
        }
        if (savedInstanceState == null) webView.loadUrl(appUrl) else webView.restoreState(savedInstanceState)
    }

    @Deprecated("Deprecated in Android")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == fileChooserRequest) {
            val result = if (resultCode == RESULT_OK && data?.data != null) arrayOf(data.data!!) else null
            pendingFileChooser?.onReceiveValue(result)
            pendingFileChooser = null
        }
    }

    private fun startKeepAlive() {
        val intent = Intent(this, DownloadKeepAliveService::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) startForegroundService(intent) else startService(intent)
    }

    private fun stopKeepAlive() {
        stopService(Intent(this, DownloadKeepAliveService::class.java))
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
        fun download(url: String, height: Int, platform: String, cookies: String) {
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
            startKeepAlive()
            worker.execute {
                try {
                    val outputDir = File(getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "native-output")
                    if (!outputDir.exists()) outputDir.mkdirs()
                    val before = outputDir.listFiles()?.map { it.name }?.toSet() ?: emptySet()
                    val request = YoutubeDLRequest(url)
                    request.addOption("--no-mtime")
                    request.addOption("--no-playlist")
                    val cookieFile = if (cookies.isNotBlank()) File(cacheDir, "\${processId}.cookies").apply { writeText(cookies) } else null
                    cookieFile?.let { request.addOption("--cookies", it.absolutePath) }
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
                    YoutubeDL.getInstance().execute(request, processId, false) { pct, eta, line ->
                        sendEvent("progress", progress = (pct / 100f).toDouble(), message = line.ifBlank { "در حال دانلود… (زمان باقی‌مانده: ${eta} ثانیه)" })
                    }
                    val output = outputDir.listFiles()
                        ?.filter { it.isFile && it.name !in before }
                        ?.maxByOrNull { it.lastModified() }
                        ?: throw IllegalStateException("فایل خروجی پیدا نشد.")
                    cookieFile?.delete()
                    val savedName = copyToPublicDownloads(output)
                    sendEvent("done", message = "دانلود کامل شد؛ فایل در پوشهٔ Download/Suno Studio ذخیره شد.", fileName = savedName)
                } catch (e: Exception) {
                    sendEvent("error", message = e.message ?: "دانلود ناموفق بود.")
                } finally {
                    activeProcess = ""
                    stopKeepAlive()
                }
            }
        }

        @JavascriptInterface
        fun convertBase64(data: String, originalName: String, bitrate: Int) {
            if (activeProcess.isNotEmpty()) {
                sendEvent("error", message = "یک عملیات دیگر در حال اجراست.")
                return
            }
            if (data.length > 120_000_000) {
                sendEvent("error", message = "حجم فایل برای تبدیل داخل گوشی بیش از حد مجاز است (حدود ۸۵ مگابایت).")
                return
            }
            val processId = "suno-studio-convert-${System.currentTimeMillis()}"
            activeProcess = processId
            startKeepAlive()
            worker.execute {
                try {
                    val bytes = Base64.decode(data, Base64.DEFAULT)
                    val safeName = originalName.substringAfterLast('/').substringAfterLast('\\').replace(Regex("[^A-Za-z0-9._-]"), "_").ifBlank { "input_media" }
                    val input = File(cacheDir, "${processId}_${safeName}")
                    input.writeBytes(bytes)
                    val outputDir = File(getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "native-output")
                    if (!outputDir.exists()) outputDir.mkdirs()
                    val output = File(outputDir, safeName.substringBeforeLast('.', safeName) + ".mp3")
                    val ffmpegBin = File(applicationInfo.nativeLibraryDir, "libffmpeg.so")
                    if (!ffmpegBin.exists()) throw IllegalStateException("موتور FFmpeg در APK پیدا نشد.")
                    val command = listOf(
                        ffmpegBin.absolutePath, "-y", "-i", input.absolutePath,
                        "-vn", "-codec:a", "libmp3lame", "-b:a", "${bitrate}k",
                        "-threads", "2", output.absolutePath
                    )
                    val process = ProcessBuilder(command).redirectErrorStream(true).start()
                    activeFfmpegProcess = process
                    process.inputStream.bufferedReader().useLines { lines ->
                        lines.forEach { line ->
                            if (line.isNotBlank()) sendEvent("progress", progress = -1.0, message = "در حال تبدیل محلی به MP3…")
                        }
                    }
                    val exitCode = process.waitFor()
                    activeFfmpegProcess = null
                    if (exitCode != 0 || !output.exists() || output.length() == 0L) {
                        throw IllegalStateException("FFmpeg نتوانست فایل را به MP3 تبدیل کند.")
                    }
                    val savedName = copyToPublicDownloads(output)
                    sendEvent("done", message = "تبدیل کامل شد؛ فایل در Download/Suno Studio ذخیره شد.", fileName = savedName)
                    input.delete()
                } catch (e: Exception) {
                    sendEvent("error", message = e.message ?: "تبدیل MP3 ناموفق بود.")
                } finally {
                    activeFfmpegProcess = null
                    activeProcess = ""
                    stopKeepAlive()
                }
            }
        }

        @JavascriptInterface
        fun cancel() {
            activeFfmpegProcess?.destroy()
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
