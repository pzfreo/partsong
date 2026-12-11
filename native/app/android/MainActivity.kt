package app.partsong

import android.Manifest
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
