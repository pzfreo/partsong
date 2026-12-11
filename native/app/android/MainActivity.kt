package app.partsong

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.enableEdgeToEdge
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
  }
}
