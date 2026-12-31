package app.partsong

import android.Manifest
import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorFilter
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.drawable.Drawable
import android.net.Uri
import android.provider.OpenableColumns
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.WebView
import java.io.File
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.Lifecycle
import java.lang.ref.WeakReference
import org.json.JSONObject

// tauri's activity (prepare.sh puts this file over the one tauri makes), which
// also asks the singer to allow notices when they ask to be told a score is
// ready (ReadingService passes that on from the app: src/lib.rs, notices).
class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    // (light status icons: the bar behind them is the page's dark header)
    enableEdgeToEdge(statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT))
    lastExit() // (before the page can ask)
    super.onCreate(savedInstanceState)
    current = WeakReference(this)
    @Suppress("DEPRECATION")
    if (Build.VERSION.SDK_INT < 30) {
      // (to Android 10: without this the bars' room stays when Landscape view hides them,
      // and the keyboard's isn't told at all)
      window.decorView.systemUiVisibility = window.decorView.systemUiVisibility and View.SYSTEM_UI_FLAG_LAYOUT_STABLE.inv()
      window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
    }
    clearOfBars()
    take(intent)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    take(intent)
  }

  // The page kept clear of Android's bars, the camera cutout and the keyboard
  // (from Android 15 an app is drawn under them all). The page can't see to it
  // itself: a webview tells it of the bars only if it's new enough, and the
  // three buttons covered Play. So the webview is given the room between them,
  // and told there's nothing left to avoid; behind the bars are the page's own
  // colours (styles.css, --header and --bg).
  private fun clearOfBars() {
    val content = findViewById<View>(android.R.id.content)
    content.background = object : Drawable() {
      private val paint = Paint()
      override fun draw(canvas: Canvas) {
        val night = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
        canvas.drawColor(if (night) 0xFF12141C.toInt() else 0xFFF6F6F3.toInt())
        paint.color = if (night) 0xFF24215C.toInt() else 0xFF2B2870.toInt()
        canvas.drawRect(0f, 0f, bounds.width().toFloat(), content.paddingTop.toFloat(), paint)
      }
      override fun setAlpha(alpha: Int) {}
      override fun setColorFilter(filter: ColorFilter?) {}
      @Deprecated("Deprecated in Java")
      override fun getOpacity() = PixelFormat.OPAQUE
    }
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      val room = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
      view.setPadding(room.left, room.top, room.right, room.bottom)
      view.invalidate()
      WindowInsetsCompat.CONSUMED
    }
  }

  // What another app hands over: a Partsong link that was tapped (the manifest
  // claims https://partsong.app/, prepare.sh), or a PDF shared to Partsong. Left
  // in the app's cache (incoming/) for the page to pick up when it's next in
  // view (src/lib.rs, incoming; web/native-reader.js): a link's part after the
  // #, or the file with its name.
  private fun take(intent: Intent?) {
    intent ?: return
    // (Opened again from the recent apps list: Android hands over the same intent.)
    if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
    val dir = File(cacheDir, "incoming")
    when (intent.action) {
      Intent.ACTION_VIEW -> {
        val link = intent.data ?: return
        val fragment = link.encodedFragment ?: return
        // (the test site too: a test build claims its links as well, prepare.sh)
        if (link.host != "partsong.app" && link.host != "partsong-test.vercel.app") return
        dir.mkdirs()
        File(dir, "link").writeText(fragment)
        tellPage()
      }
      Intent.ACTION_SEND -> {
        @Suppress("DEPRECATION")
        val uri = intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM) ?: return
        Thread {
          try {
            var name = "shared.pdf"
            contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
              if (c.moveToFirst() && !c.isNull(0)) name = c.getString(0)
            }
            dir.mkdirs()
            val part = File(dir, "file.part")
            contentResolver.openInputStream(uri)?.use { from -> part.outputStream().use { to -> from.copyTo(to) } } ?: return@Thread
            File(dir, "name").writeText(name)
            part.renameTo(File(dir, "file")) // (whole, before the page sees it)
            tellPage()
          } catch (e: Exception) {
            android.util.Log.e("Partsong", "shared file: $e")
          }
        }.start()
      }
    }
  }

  // Why Android last closed the app, for the record of a read that was cut short
  // (app.js, resumeUnfinished; src/lib.rs, last_exit). Android has kept this since 11.
  private fun lastExit() {
    val file = File(cacheDir, "last-exit.json")
    file.delete()
    if (Build.VERSION.SDK_INT < 30) return
    try {
      val exit = getSystemService(ActivityManager::class.java).getHistoricalProcessExitReasons(null, 0, 10)
        .firstOrNull { it.processName == packageName } ?: return // (not the webview's own process, which goes with it)
      val why = when (exit.reason) {
        ApplicationExitInfo.REASON_LOW_MEMORY -> "low memory"
        ApplicationExitInfo.REASON_USER_REQUESTED -> "closed by the user"
        ApplicationExitInfo.REASON_USER_STOPPED -> "user stopped"
        ApplicationExitInfo.REASON_CRASH -> "crash"
        ApplicationExitInfo.REASON_CRASH_NATIVE -> "native crash"
        ApplicationExitInfo.REASON_ANR -> "not responding"
        ApplicationExitInfo.REASON_SIGNALED -> "signal ${exit.status}" // (9 may be low memory: some phones don't tell the two apart)
        ApplicationExitInfo.REASON_EXIT_SELF -> "closed itself" // (as when it's swiped away)
        ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE -> "too much of the phone used"
        ApplicationExitInfo.REASON_DEPENDENCY_DIED -> "something it needs closed"
        else -> "reason ${exit.reason}" // (Android's own number: ApplicationExitInfo)
      }
      file.writeText(JSONObject().put("why", why).put("says", (exit.description ?: "").take(120)).put("memoryMB", if (exit.rss > 0) exit.rss / 1024 else JSONObject.NULL).put("at", exit.timestamp).put("stuck", if (exit.reason == ApplicationExitInfo.REASON_ANR) stuckAt(exit) else JSONObject.NULL).toString())
    } catch (e: Exception) {
      android.util.Log.e("Partsong", "last exit: $e")
    }
  }

  // Where the main thread was when Android found the app not responding, from the trace
  // Android keeps: its state (with how long it ran and waited for a processor), the
  // functions it was in, any lock it waited for; and where Android's drawing thread
  // was, which it waits for. No file paths: an installed app's has its own random part.
  private fun stuckAt(exit: ApplicationExitInfo): Any {
    if (Build.VERSION.SDK_INT < 30) return JSONObject.NULL
    return try {
      val threads = mutableMapOf<String, MutableList<String>>()
      exit.traceInputStream?.bufferedReader()?.useLines { lines ->
        var into: MutableList<String>? = null
        for (raw in lines) {
          val line = raw.trim()
          if (raw.startsWith("\"")) {
            val name = raw.substring(1).substringBefore('"')
            into = if (name in listOf("main", "RenderThread") && name !in threads) mutableListOf<String>().also { threads[name] = it } else null
          } else if (line.isEmpty()) {
            into = null
            if (threads.size == 2) break
          } else if (line.startsWith("at ") || line.startsWith("native: #") || line.startsWith("- waiting") || line.startsWith("| state=")) {
            into?.add(line.replace(Regex("""^(at |native: #\d+ pc \S+\s+|\| )|\s*\(BuildId.*|<0x\w+>\s*|\S*/"""), "").trim().take(90))
          }
        }
      }
      if (threads.isEmpty()) JSONObject.NULL
      else threads.entries.joinToString(" || ") { (name, at) -> "$name: " + at.take(if (name == "main") 14 else 7).joinToString(" < ") }.take(1500)
    } catch (e: Exception) {
      JSONObject.NULL
    }
  }

  // The page is told to look (the app already open, it wouldn't otherwise:
  // nothing about it changes when Android hands the app something new). Not
  // yet loaded, it looks for itself when it has.
  private fun tellPage() = runOnUiThread {
    webView(window.decorView)?.evaluateJavascript("window.dispatchEvent(new Event('partsong-incoming'))", null)
  }

  private fun webView(view: View): WebView? {
    if (view is WebView) return view
    if (view is ViewGroup) for (i in 0 until view.childCount) webView(view.getChildAt(i))?.let { return it }
    return null
  }

  // Called by the app (src/lib.rs, keep_page_going), on the main thread.
  @androidx.annotation.Keep
  fun stirPage() = stir()

  companion object {
    private var current: WeakReference<MainActivity>? = null

    // (Android itself stops asking after two refusals)
    fun askToNotify() {
      val activity = current?.get() ?: return
      if (Build.VERSION.SDK_INT < 33) return
      if (activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return
      activity.requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
    }

    // Android's webview freezes a page that has been out of sight for a minute
    // (five in version 133, one by 159: Chromium's kDefaultDelayForBackgroundTabFreezing),
    // whatever the app is doing; the page then never asks for the next page of a
    // read, and the read ends there (problem log, 29 Dec 2026). So while it reads
    // (src/lib.rs, keep_page_going), the webview is told for a moment that it can be seen,
    // which starts that minute again. The page takes no notice of a moment
    // (web/native-reader.js, page_hidden).
    fun stir() {
      val activity = current?.get() ?: return
      val inView = { activity.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED) }
      val page = activity.webView(activity.window.decorView) ?: return
      if (inView()) return
      page.onResume()
      page.dispatchWindowVisibilityChanged(View.VISIBLE)
      Handler(Looper.getMainLooper()).postDelayed({
        if (!inView()) {
          page.dispatchWindowVisibilityChanged(page.windowVisibility) // (as it really is)
          page.onPause()
        }
      }, 300)
    }

    // Landscape view (the page's button): the screen turns sideways whatever
    // the phone's rotation setting, with Android's bars out of the way; and
    // back to how the phone has it.
    fun sideways(on: Boolean) {
      val activity = current?.get() ?: return
      activity.runOnUiThread {
        activity.requestedOrientation = if (on) ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE else ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        val bars = WindowCompat.getInsetsController(activity.window, activity.window.decorView)
        bars.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        if (on) bars.hide(WindowInsetsCompat.Type.systemBars()) else bars.show(WindowInsetsCompat.Type.systemBars())
      }
    }
  }
}
