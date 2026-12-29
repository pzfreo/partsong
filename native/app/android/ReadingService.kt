package app.partsong

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import androidx.core.app.NotificationCompat

// While the reader reads (the app starts and stops this: src/lib.rs,
// keep_reading), Android keeps the app going though the singer has switched to
// another app or locked the phone. prepare.sh puts this file in the project
// tauri makes.
class ReadingService : Service() {
    private var awake: PowerManager.WakeLock? = null
    private var reading = false

    // While it reads, every 20 s: the page is kept from being frozen out of
    // sight (MainActivity.stir), and the processor from sleeping.
    private val main = Handler(Looper.getMainLooper())
    private val stir = object : Runnable {
        override fun run() {
            MainActivity.stir()
            awake?.acquire(AWAKE)
            main.postDelayed(this, 20_000)
        }
    }

    private fun ready(title: String) {
        val notices = getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= 26) {
            notices.createNotificationChannel(NotificationChannel("ready", "Score ready", NotificationManager.IMPORTANCE_DEFAULT))
        }
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE)
        try {
            notices.notify(2, NotificationCompat.Builder(this, "ready")
                .setContentTitle("Your score is ready")
                .setContentText(if (title.isEmpty()) "Tap to open it in Partsong." else "$title: tap to open it in Partsong.")
                .setSmallIcon(android.R.drawable.stat_notify_sync_noanim)
                .setAutoCancel(true)
                .setContentIntent(open)
                .build())
        } catch (e: Exception) {
            android.util.Log.e("ReadingService", "no notice that the score is ready: $e")
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // Two things the app passes through here, not reading itself: the
        // singer's wish to be told (Android asks them to allow notices), and
        // the notice that a score is ready.
        if (intent?.action in listOf("ask", "ready", "landscape", "portrait")) {
            when (intent?.action) {
                "ask" -> MainActivity.askToNotify()
                "ready" -> ready(intent.getStringExtra("title") ?: "")
                else -> MainActivity.sideways(intent?.action == "landscape") // (the page's Landscape view)
            }
            if (!reading) stopSelf()
            return START_NOT_STICKY
        }
        if (Build.VERSION.SDK_INT >= 26) {
            getSystemService(NotificationManager::class.java)
                .createNotificationChannel(NotificationChannel("reading", "Reading music", NotificationManager.IMPORTANCE_LOW))
        }
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE)
        val notification = NotificationCompat.Builder(this, "reading")
            .setContentTitle("Reading your music…")
            .setContentText("Partsong carries on while you use other apps.")
            .setSmallIcon(android.R.drawable.stat_notify_sync)
            .setProgress(0, 0, true)
            .setOngoing(true)
            .setContentIntent(open)
            .build()
        // (media processing is Android 15's kind for work like this; before it, data sync)
        val kind = when {
            Build.VERSION.SDK_INT >= 35 -> ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROCESSING
            Build.VERSION.SDK_INT >= 29 -> ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            else -> 0
        }
        try {
            // (not androidx's ServiceCompat: the one tauri builds with drops the media processing kind, and Android 15 refuses a service of no kind)
            if (Build.VERSION.SDK_INT >= 29) startForeground(1, notification, kind) else startForeground(1, notification)
        } catch (e: Exception) {
            // (not allowed just now: the read goes on for as long as Android lets the app run)
            android.util.Log.e("ReadingService", "not kept going: $e")
            stopSelf()
            return START_NOT_STICKY
        }
        reading = true
        // With the screen off the processor may sleep, service or not.
        if (awake == null) {
            awake = (getSystemService(POWER_SERVICE) as PowerManager).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "partsong:reading").apply { setReferenceCounted(false) }
        }
        main.removeCallbacks(stir)
        main.post(stir)
        return START_NOT_STICKY
    }

    // Android 15: its limit on this kind of service is up (six hours in a day).
    override fun onTimeout(startId: Int, fgsType: Int) = stopSelf()

    override fun onDestroy() {
        main.removeCallbacks(stir)
        awake?.let { if (it.isHeld) it.release() }
        awake = null
        reading = false
        super.onDestroy()
    }

    companion object {
        // (renewed as it reads, so it ends by itself only if the service is forgotten)
        private const val AWAKE = 5 * 60 * 1000L
    }
}
