package app.partsong

import android.Manifest
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import java.io.File
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.enableEdgeToEdge
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import java.lang.ref.WeakReference

// tauri's activity (prepare.sh puts this file over the one tauri makes), which
// also asks the singer to allow notices when they ask to be told a score is
// ready (ReadingService passes that on from the app: src/lib.rs, notices).
class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    current = WeakReference(this)
    take(intent)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    take(intent)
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
        if (link.host != "partsong.app") return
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

  companion object {
    private var current: WeakReference<MainActivity>? = null

    // (Android itself stops asking after two refusals)
    fun askToNotify() {
      val activity = current?.get() ?: return
      if (Build.VERSION.SDK_INT < 33) return
      if (activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return
      activity.requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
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
