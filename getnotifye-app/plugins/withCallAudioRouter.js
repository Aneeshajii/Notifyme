const fs = require('fs');
const path = require('path');
const {
  withAndroidManifest,
  withAppBuildGradle,
  withDangerousMod,
  withMainApplication,
  withMainActivity,
} = require('expo/config-plugins');

const PACKAGE_NAME = 'com.getnotifye.app';

const INCOMING_CALL_RINGTONE_MANAGER_KT = `package ${PACKAGE_NAME}

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.media.Ringtone
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import org.json.JSONObject

object IncomingCallRingtoneManager {
  const val CHANNEL_ID = "incoming_calls_v2"
  const val NOTIFICATION_ID = 9911
  const val ACTION_DECLINE_CALL = "${PACKAGE_NAME}.ACTION_DECLINE_CALL"
  const val ACTION_DISMISS_CALL = "${PACKAGE_NAME}.ACTION_DISMISS_CALL"
  const val EXTRA_CALL_ID = "extra_call_id"
  const val EXTRA_CALLER_ID = "extra_caller_id"
  const val EXTRA_TAG_ID = "extra_tag_id"
  const val EXTRA_TAG_NAME = "extra_tag_name"
  const val EXTRA_SCANNER_ID = "extra_scanner_id"
  const val EXTRA_CALL_ACTION = "extra_call_action"

  private const val PREFS_NAME = "getnotifye_incoming_call_prefs"
  private const val KEY_PENDING_JSON = "pending_call_json"
  private const val KEY_PENDING_TS = "pending_call_ts"

  private val mainHandler = Handler(Looper.getMainLooper())
  private var mediaPlayer: MediaPlayer? = null
  private var fallbackRingtone: Ringtone? = null
  private var screenWakeLock: PowerManager.WakeLock? = null
  private var autoStopRunnable: Runnable? = null

  @Volatile
  private var pendingCallMemoryJson: String? = null
  @Volatile
  private var pendingCallMemoryTs: Long = 0L

  fun ensureCallChannel(context: Context) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
      val existing = nm.getNotificationChannel(CHANNEL_ID)
      if (existing != null) return

      val soundUri = getRingtoneUri(context)
      val audioAttrs = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
        .build()

      val channel = NotificationChannel(
        CHANNEL_ID,
        "Incoming Vehicle Calls",
        NotificationManager.IMPORTANCE_HIGH
      ).apply {
        description = "Full-screen ringing alerts when someone scans your QR tag and calls you"
        enableVibration(true)
        vibrationPattern = longArrayOf(0, 1000, 800, 1000, 800)
        lockscreenVisibility = android.app.Notification.VISIBILITY_PUBLIC
        setBypassDnd(true)
        setSound(soundUri, audioAttrs)
      }
      nm.createNotificationChannel(channel)
    }
  }

  fun getRingtoneUri(context: Context): Uri {
    val rawResId = context.resources.getIdentifier("ringtone", "raw", context.packageName)
    return if (rawResId != 0) {
      Uri.parse("android.resource://" + context.packageName + "/" + rawResId)
    } else {
      RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
    }
  }

  @Suppress("DEPRECATION")
  fun wakeScreen(context: Context, durationMs: Long = 15000L) {
    try {
      val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
      if (screenWakeLock?.isHeld == true) {
        try { screenWakeLock?.release() } catch (_: Throwable) {}
      }
      val wl = pm.newWakeLock(
        PowerManager.ACQUIRE_CAUSES_WAKEUP or PowerManager.SCREEN_BRIGHT_WAKE_LOCK or PowerManager.ON_AFTER_RELEASE,
        "GetNotifye:IncomingCallScreenWake"
      )
      wl.setReferenceCounted(false)
      wl.acquire(durationMs)
      screenWakeLock = wl
    } catch (_: Throwable) {}
  }

  @Suppress("DEPRECATION")
  fun startRinging(context: Context) {
    val appCtx = context.applicationContext
    mainHandler.post {
      stopMediaOnly(appCtx)

      try {
        val rawResId = appCtx.resources.getIdentifier("ringtone", "raw", appCtx.packageName)
        if (rawResId != 0) {
          val mp = MediaPlayer()
          mp.setAudioAttributes(
            AudioAttributes.Builder()
              .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
              .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
              .build()
          )
          val afd = appCtx.resources.openRawResourceFd(rawResId)
          if (afd != null) {
            mp.setDataSource(afd.fileDescriptor, afd.startOffset, afd.length)
            afd.close()
            mp.isLooping = true
            mp.prepare()
            mp.start()
            mediaPlayer = mp
          } else {
            mp.release()
          }
        }
      } catch (_: Throwable) {
        mediaPlayer = null
      }

      if (mediaPlayer == null) {
        try {
          val uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
          val r = RingtoneManager.getRingtone(appCtx, uri)
          if (r != null) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
              r.isLooping = true
            }
            r.play()
            fallbackRingtone = r
          }
        } catch (_: Throwable) {}
      }

      try {
        val pattern = longArrayOf(0, 1000, 800, 1000, 800)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
          val vm = appCtx.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
          vm?.defaultVibrator?.vibrate(VibrationEffect.createWaveform(pattern, 0))
        } else {
          val v = appCtx.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            v?.vibrate(VibrationEffect.createWaveform(pattern, 0))
          } else {
            v?.vibrate(pattern, 0)
          }
        }
      } catch (_: Throwable) {}

      autoStopRunnable?.let { mainHandler.removeCallbacks(it) }
      val stopTask = Runnable { stopRinging(appCtx) }
      autoStopRunnable = stopTask
      mainHandler.postDelayed(stopTask, 45000L)
    }
  }

  @Suppress("DEPRECATION")
  private fun stopMediaOnly(context: Context) {
    autoStopRunnable?.let { mainHandler.removeCallbacks(it) }
    autoStopRunnable = null

    try {
      mediaPlayer?.let { mp ->
        if (mp.isPlaying) mp.stop()
        mp.release()
      }
    } catch (_: Throwable) {}
    mediaPlayer = null

    try {
      fallbackRingtone?.let { r ->
        if (r.isPlaying) r.stop()
      }
    } catch (_: Throwable) {}
    fallbackRingtone = null

    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        val vm = context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
        vm?.defaultVibrator?.cancel()
      } else {
        val v = context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
        v?.cancel()
      }
    } catch (_: Throwable) {}
  }

  fun stopRinging(context: Context) {
    val appCtx = context.applicationContext
    mainHandler.post {
      stopMediaOnly(appCtx)
      try {
        val nm = appCtx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
        nm?.cancel(NOTIFICATION_ID)
      } catch (_: Throwable) {}
      try {
        if (screenWakeLock?.isHeld == true) {
          screenWakeLock?.release()
        }
      } catch (_: Throwable) {}
      screenWakeLock = null
    }
  }

  fun setPendingCall(context: Context, payload: JSONObject) {
    val jsonStr = payload.toString()
    val now = System.currentTimeMillis()
    pendingCallMemoryJson = jsonStr
    pendingCallMemoryTs = now
    try {
      val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      prefs.edit()
        .putString(KEY_PENDING_JSON, jsonStr)
        .putLong(KEY_PENDING_TS, now)
        .apply()
    } catch (_: Throwable) {}
  }

  fun clearPendingCall(context: Context) {
    pendingCallMemoryJson = null
    pendingCallMemoryTs = 0L
    try {
      val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      prefs.edit().remove(KEY_PENDING_JSON).remove(KEY_PENDING_TS).apply()
    } catch (_: Throwable) {}
  }

  fun consumePendingCall(context: Context): String? {
    val now = System.currentTimeMillis()
    var result: String? = null
    if (pendingCallMemoryJson != null && now - pendingCallMemoryTs <= 60000L) {
      result = pendingCallMemoryJson
    } else {
      try {
        val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val saved = prefs.getString(KEY_PENDING_JSON, null)
        val ts = prefs.getLong(KEY_PENDING_TS, 0L)
        if (saved != null && now - ts <= 60000L) {
          result = saved
        }
      } catch (_: Throwable) {}
    }
    clearPendingCall(context)
    return result
  }
}
`;

const INCOMING_CALL_ACTION_RECEIVER_KT = `package ${PACKAGE_NAME}

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import org.json.JSONObject

class IncomingCallActionReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    val action = intent?.action ?: return
    if (action == IncomingCallRingtoneManager.ACTION_DECLINE_CALL || action == IncomingCallRingtoneManager.ACTION_DISMISS_CALL) {
      IncomingCallRingtoneManager.stopRinging(context)
      IncomingCallRingtoneManager.clearPendingCall(context)

      if (action == IncomingCallRingtoneManager.ACTION_DECLINE_CALL) {
        val callId = intent.getStringExtra(IncomingCallRingtoneManager.EXTRA_CALL_ID) ?: ""
        val callerId = intent.getStringExtra(IncomingCallRingtoneManager.EXTRA_CALLER_ID) ?: ""
        if (callId.isNotEmpty() || callerId.isNotEmpty()) {
          val payload = JSONObject().apply {
            put("callId", callId)
            put("callerId", callerId)
            put("action", "DECLINE")
          }
          CallAudioRouterModule.emitNativeCallEvent(payload.toString())
        }
      }
    }
  }
}
`;

const INCOMING_CALL_MESSAGING_SERVICE_KT = `package ${PACKAGE_NAME}

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.service.ExpoFirebaseMessagingService
import org.json.JSONObject

class IncomingCallMessagingService : ExpoFirebaseMessagingService() {

  private fun extractCallPayload(remoteMessage: RemoteMessage): JSONObject? {
    val data = remoteMessage.data
    if (data.isEmpty()) return null

    // Expo Push places custom data object inside data["body"] as JSON string
    val bodyStr = data["body"]
    if (!bodyStr.isNullOrBlank() && bodyStr.trim().startsWith("{")) {
      try {
        val obj = JSONObject(bodyStr)
        if (obj.has("type")) return obj
      } catch (_: Throwable) {}
    }

    // Fallback: flat FCM data keys
    if (data.containsKey("type")) {
      val obj = JSONObject()
      for ((k, v) in data) {
        obj.put(k, v)
      }
      return obj
    }
    return null
  }

  override fun onMessageReceived(remoteMessage: RemoteMessage) {
    try {
      val payload = extractCallPayload(remoteMessage)
      val msgType = payload?.optString("type", "") ?: ""

      if (msgType == "CALL") {
        val callId = payload?.optString("callId", "") ?: ""
        val callerId = payload?.optString("callerId", "") ?: ""
        val tagId = payload?.optString("tagId", "") ?: ""
        val tagName = payload?.optString("tagName", "Vehicle Tag") ?: "Vehicle Tag"
        val scannerId = payload?.optString("scannerId", "") ?: ""

        // 1. Turn on locked screen & start continuous ringtone + vibration
        IncomingCallRingtoneManager.ensureCallChannel(applicationContext)
        IncomingCallRingtoneManager.wakeScreen(applicationContext, 15000L)
        IncomingCallRingtoneManager.startRinging(applicationContext)

        // 2. Persist pending call so MainActivity / JS can immediately display CallScreenModal
        val nativePayload = JSONObject().apply {
          put("callId", callId)
          put("callerId", callerId)
          put("tagId", tagId)
          put("tagName", tagName)
          put("scannerId", scannerId)
          put("action", "RING")
        }
        IncomingCallRingtoneManager.setPendingCall(applicationContext, nativePayload)

        // 3. Build Full-Screen Intent to launch MainActivity over lock screen
        val fullScreenIntent = Intent(applicationContext, MainActivity::class.java).apply {
          flags = Intent.FLAG_ACTIVITY_NEW_TASK or
            Intent.FLAG_ACTIVITY_SINGLE_TOP or
            Intent.FLAG_ACTIVITY_CLEAR_TOP or
            Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
          putExtra(IncomingCallRingtoneManager.EXTRA_CALL_ID, callId)
          putExtra(IncomingCallRingtoneManager.EXTRA_CALLER_ID, callerId)
          putExtra(IncomingCallRingtoneManager.EXTRA_TAG_ID, tagId)
          putExtra(IncomingCallRingtoneManager.EXTRA_TAG_NAME, tagName)
          putExtra(IncomingCallRingtoneManager.EXTRA_SCANNER_ID, scannerId)
          putExtra(IncomingCallRingtoneManager.EXTRA_CALL_ACTION, "RING")
        }

        val answerIntent = Intent(applicationContext, MainActivity::class.java).apply {
          flags = Intent.FLAG_ACTIVITY_NEW_TASK or
            Intent.FLAG_ACTIVITY_SINGLE_TOP or
            Intent.FLAG_ACTIVITY_CLEAR_TOP or
            Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
          putExtra(IncomingCallRingtoneManager.EXTRA_CALL_ID, callId)
          putExtra(IncomingCallRingtoneManager.EXTRA_CALLER_ID, callerId)
          putExtra(IncomingCallRingtoneManager.EXTRA_TAG_ID, tagId)
          putExtra(IncomingCallRingtoneManager.EXTRA_TAG_NAME, tagName)
          putExtra(IncomingCallRingtoneManager.EXTRA_SCANNER_ID, scannerId)
          putExtra(IncomingCallRingtoneManager.EXTRA_CALL_ACTION, "ANSWER")
        }

        val declineIntent = Intent(applicationContext, IncomingCallActionReceiver::class.java).apply {
          action = IncomingCallRingtoneManager.ACTION_DECLINE_CALL
          putExtra(IncomingCallRingtoneManager.EXTRA_CALL_ID, callId)
          putExtra(IncomingCallRingtoneManager.EXTRA_CALLER_ID, callerId)
        }

        val dismissIntent = Intent(applicationContext, IncomingCallActionReceiver::class.java).apply {
          action = IncomingCallRingtoneManager.ACTION_DISMISS_CALL
        }

        val piFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
          PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        } else {
          PendingIntent.FLAG_UPDATE_CURRENT
        }

        val fullScreenPi = PendingIntent.getActivity(applicationContext, 9911, fullScreenIntent, piFlags)
        val answerPi = PendingIntent.getActivity(applicationContext, 9912, answerIntent, piFlags)
        val declinePi = PendingIntent.getBroadcast(applicationContext, 9913, declineIntent, piFlags)
        val dismissPi = PendingIntent.getBroadcast(applicationContext, 9914, dismissIntent, piFlags)

        val iconId = applicationContext.resources.getIdentifier("notification_icon", "drawable", packageName)
        val smallIconRes: Int = if (iconId != 0) iconId else applicationInfo.icon

        val builder = NotificationCompat.Builder(applicationContext, IncomingCallRingtoneManager.CHANNEL_ID)
          .setSmallIcon(smallIconRes)
          .setContentTitle("Incoming Vehicle Call")
          .setContentText("Someone scanned \\"$tagName\\" and is calling you")
          .setPriority(NotificationCompat.PRIORITY_MAX)
          .setCategory(NotificationCompat.CATEGORY_CALL)
          .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
          .setOngoing(true)
          .setAutoCancel(true)
          .setTimeoutAfter(45000L)
          .setContentIntent(fullScreenPi)
          .setFullScreenIntent(fullScreenPi, true)
          .setDeleteIntent(dismissPi)
          .addAction(0, "Answer", answerPi)
          .addAction(0, "Decline", declinePi)

        val notification = builder.build()
        notification.flags = notification.flags or Notification.FLAG_INSISTENT

        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
        nm?.notify(IncomingCallRingtoneManager.NOTIFICATION_ID, notification)

        // 4. Also notify running JS immediately if app process is active
        CallAudioRouterModule.emitNativeCallEvent(nativePayload.toString())
        return
      }

      if (msgType == "CALL_ENDED" || msgType == "CALL_CANCELLED") {
        IncomingCallRingtoneManager.stopRinging(applicationContext)
        IncomingCallRingtoneManager.clearPendingCall(applicationContext)
        val endPayload = JSONObject().apply {
          put("callId", payload?.optString("callId", "") ?: "")
          put("action", "ENDED")
        }
        CallAudioRouterModule.emitNativeCallEvent(endPayload.toString())
        super.onMessageReceived(remoteMessage)
        return
      }
    } catch (_: Throwable) {}

    // Delegate all normal notifications (messages, announcements, etc.) to Expo
    super.onMessageReceived(remoteMessage)
  }
}
`;

const CALL_AUDIO_MODULE_KT = `package ${PACKAGE_NAME}

import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.lang.ref.WeakReference
import java.util.concurrent.Executor

class CallAudioRouterModule(
  private val reactContext: ReactApplicationContext
) : ReactContextBaseJavaModule(reactContext) {

  companion object {
    const val NAME = "CallAudioRouter"

    @Volatile
    private var activeContextRef: WeakReference<ReactApplicationContext>? = null

    fun emitNativeCallEvent(payloadJson: String) {
      val ctx = activeContextRef?.get() ?: return
      try {
        if (ctx.hasActiveReactInstance()) {
          ctx.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
            .emit("native-incoming-call", payloadJson)
        }
      } catch (_: Throwable) {}
    }
  }

  init {
    activeContextRef = WeakReference(reactContext)
  }

  private val appContext: Context = reactContext.applicationContext
  private val mainHandler = Handler(Looper.getMainLooper())
  private val mainExecutor = Executor { runnable -> mainHandler.post(runnable) }

  @Volatile private var inCallActive: Boolean = false
  @Volatile private var desiredSpeakerOn: Boolean = false
  @Volatile private var lastEnforceMs: Long = 0L

  private var focusRequestObj: Any? = null
  private var commListenerObj: Any? = null
  private var wakeLock: PowerManager.WakeLock? = null
  private var wifiLock: WifiManager.WifiLock? = null

  private val focusChangeListener = AudioManager.OnAudioFocusChangeListener {
    // Keep call audio mode intact across transient focus changes
  }

  private val reinforceToken = Any()

  override fun getName(): String = NAME

  @ReactMethod
  fun stopIncomingRingtone(promise: Promise) {
    try {
      IncomingCallRingtoneManager.stopRinging(appContext)
      promise.resolve(true)
    } catch (_: Throwable) {
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun consumePendingIncomingCall(promise: Promise) {
    try {
      val pending = IncomingCallRingtoneManager.consumePendingCall(appContext)
      promise.resolve(pending)
    } catch (_: Throwable) {
      promise.resolve(null)
    }
  }

  @ReactMethod
  fun canUseFullScreenIntent(promise: Promise) {
    try {
      if (Build.VERSION.SDK_INT >= 34) {
        val nm = appContext.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
        promise.resolve(nm?.canUseFullScreenIntent() ?: true)
      } else {
        promise.resolve(true)
      }
    } catch (_: Throwable) {
      promise.resolve(true)
    }
  }

  @ReactMethod
  fun openFullScreenIntentSettings(promise: Promise) {
    mainHandler.post {
      try {
        if (Build.VERSION.SDK_INT >= 34) {
          val intent = Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT).apply {
            data = Uri.parse("package:" + appContext.packageName)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          }
          appContext.startActivity(intent)
          promise.resolve(true)
          return@post
        }
        promise.resolve(false)
      } catch (_: Throwable) {
        promise.resolve(false)
      }
    }
  }

  @ReactMethod
  fun startCallAudio(speakerOn: Boolean, promise: Promise) {
    IncomingCallRingtoneManager.stopRinging(appContext)
    inCallActive = true
    desiredSpeakerOn = speakerOn
    mainHandler.post {
      try {
        val am = getAudioManager()
        if (am != null) {
          requestCallFocus(am)
          registerCommListener(am)
          applyRoutingInternal(am, desiredSpeakerOn)
        }
        acquireLocks()
        scheduleReinforcement()
        promise.resolve(true)
      } catch (t: Throwable) {
        promise.resolve(false)
      }
    }
  }

  @ReactMethod
  fun setSpeaker(speakerOn: Boolean, promise: Promise) {
    desiredSpeakerOn = speakerOn
    mainHandler.post {
      try {
        val am = getAudioManager()
        if (am != null) {
          applyRoutingInternal(am, desiredSpeakerOn)
        }
        promise.resolve(true)
      } catch (t: Throwable) {
        promise.resolve(false)
      }
    }
  }

  @ReactMethod
  fun reapplySpeaker(promise: Promise) {
    if (!inCallActive) {
      promise.resolve(false)
      return
    }
    mainHandler.post {
      try {
        val am = getAudioManager()
        if (am != null) {
          applyRoutingInternal(am, desiredSpeakerOn)
        }
        promise.resolve(true)
      } catch (t: Throwable) {
        promise.resolve(false)
      }
    }
  }

  @ReactMethod
  fun wakeScreen(promise: Promise) {
    mainHandler.post {
      try {
        IncomingCallRingtoneManager.wakeScreen(appContext, 10000L)
        promise.resolve(true)
      } catch (t: Throwable) {
        promise.resolve(false)
      }
    }
  }

  @ReactMethod
  fun isBatteryOptimizationIgnored(promise: Promise) {
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        val pm = appContext.getSystemService(Context.POWER_SERVICE) as? PowerManager
        val isIgnored = pm?.isIgnoringBatteryOptimizations(appContext.packageName) ?: false
        promise.resolve(isIgnored)
      } else {
        promise.resolve(true)
      }
    } catch (t: Throwable) {
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun requestIgnoreBatteryOptimization(promise: Promise) {
    mainHandler.post {
      try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
          val pm = appContext.getSystemService(Context.POWER_SERVICE) as? PowerManager
          if (pm != null && !pm.isIgnoringBatteryOptimizations(appContext.packageName)) {
            val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
              data = Uri.parse("package:" + appContext.packageName)
              addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            appContext.startActivity(intent)
            promise.resolve(true)
            return@post
          }
        }
        promise.resolve(false)
      } catch (t: Throwable) {
        try {
          val intent = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          }
          appContext.startActivity(intent)
          promise.resolve(true)
        } catch (_: Throwable) {
          promise.resolve(false)
        }
      }
    }
  }

  @ReactMethod
  fun openAutostartSettings(promise: Promise) {
    mainHandler.post {
      try {
        val packageName = appContext.packageName
        val autostartIntents = arrayOf(
          Intent().setComponent(android.content.ComponentName("com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity")),
          Intent().setComponent(android.content.ComponentName("com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity")),
          Intent().setComponent(android.content.ComponentName("com.oppo.safe", "com.oppo.safe.permission.startup.StartupAppListActivity")),
          Intent().setComponent(android.content.ComponentName("com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.BgStartUpManagerActivity")),
          Intent().setComponent(android.content.ComponentName("com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.AddWhiteListActivity")),
          Intent().setComponent(android.content.ComponentName("com.huawei.systemmanager", "com.huawei.systemmanager.optimize.process.ProtectActivity")),
          Intent().setComponent(android.content.ComponentName("com.huawei.systemmanager", "com.huawei.systemmanager.appcontrol.activity.StartupAppControlActivity")),
          Intent().setComponent(android.content.ComponentName("com.samsung.android.lool", "com.samsung.android.sm.ui.battery.BatteryActivity")),
          Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply { data = Uri.parse("package:$packageName") }
        )

        for (intent in autostartIntents) {
          intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          try {
            appContext.startActivity(intent)
            promise.resolve(true)
            return@post
          } catch (_: Throwable) {}
        }
        promise.resolve(false)
      } catch (t: Throwable) {
        promise.resolve(false)
      }
    }
  }

  @ReactMethod
  fun stopCallAudio(promise: Promise) {
    IncomingCallRingtoneManager.stopRinging(appContext)
    inCallActive = false
    desiredSpeakerOn = false
    mainHandler.removeCallbacksAndMessages(reinforceToken)
    mainHandler.post {
      try {
        cleanupInternal()
        promise.resolve(true)
      } catch (t: Throwable) {
        promise.resolve(false)
      }
    }
  }

  override fun invalidate() {
    inCallActive = false
    desiredSpeakerOn = false
    mainHandler.removeCallbacksAndMessages(null)
    mainHandler.post { cleanupInternal() }
    super.invalidate()
  }

  private fun getAudioManager(): AudioManager? {
    return appContext.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
  }

  @Suppress("DEPRECATION")
  private fun applyRoutingInternal(am: AudioManager, speakerOn: Boolean) {
    try {
      if (am.mode != AudioManager.MODE_IN_COMMUNICATION) {
        am.mode = AudioManager.MODE_IN_COMMUNICATION
      }
    } catch (_: Throwable) {}

    try {
      am.isSpeakerphoneOn = speakerOn
    } catch (_: Throwable) {}

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      Api31Helper.setCommunicationRoute(am, speakerOn)
    }

    requestCallFocus(am)
  }

  private fun scheduleReinforcement() {
    // Only verify once gently after initial call audio startup
    mainHandler.removeCallbacksAndMessages(reinforceToken)
    mainHandler.postAtTime(
      {
        if (inCallActive) {
          val am = getAudioManager()
          if (am != null) {
            applyRoutingInternal(am, desiredSpeakerOn)
          }
        }
      },
      reinforceToken,
      SystemClock.uptimeMillis() + 400L
    )
  }

  private fun scheduleShortReinforcement() {
    // No-op to prevent buffer glitching on active stream
  }

  @Suppress("DEPRECATION")
  private fun requestCallFocus(am: AudioManager) {
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        if (focusRequestObj != null) return
        focusRequestObj = Api26Helper.requestFocus(am, focusChangeListener)
      } else {
        am.requestAudioFocus(
          focusChangeListener,
          AudioManager.STREAM_VOICE_CALL,
          AudioManager.AUDIOFOCUS_GAIN_TRANSIENT
        )
      }
    } catch (_: Throwable) {}
  }

  @Suppress("DEPRECATION")
  private fun abandonCallFocus(am: AudioManager) {
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        val req = focusRequestObj
        if (req != null) {
          Api26Helper.abandonFocus(am, req)
        }
        focusRequestObj = null
      } else {
        am.abandonAudioFocus(focusChangeListener)
      }
    } catch (_: Throwable) {}
  }

  private fun registerCommListener(am: AudioManager) {
    // Route changes are cleanly handled without aggressive polling loops
  }

  private fun unregisterCommListener(am: AudioManager) {
    // No-op
  }

  @Suppress("DEPRECATION")
  private fun acquireLocks() {
    try {
      if (wakeLock == null) {
        val pm = appContext.getSystemService(Context.POWER_SERVICE) as? PowerManager
        if (pm != null) {
          val wl = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "GetNotifye:CallAudioWakeLock")
          wl.setReferenceCounted(false)
          wakeLock = wl
        }
      }
      if (wakeLock?.isHeld == false) {
        wakeLock?.acquire(60 * 60 * 1000L)
      }
    } catch (_: Throwable) {}

    try {
      if (wifiLock == null) {
        val wm = appContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
        if (wm != null) {
          val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            WifiManager.WIFI_MODE_FULL_LOW_LATENCY
          } else {
            WifiManager.WIFI_MODE_FULL_HIGH_PERF
          }
          val wfl = wm.createWifiLock(mode, "GetNotifye:CallWifiLock")
          wfl.setReferenceCounted(false)
          wifiLock = wfl
        }
      }
      if (wifiLock?.isHeld == false) {
        wifiLock?.acquire()
      }
    } catch (_: Throwable) {}
  }

  private fun releaseLocks() {
    try {
      if (wakeLock?.isHeld == true) {
        wakeLock?.release()
      }
    } catch (_: Throwable) {}

    try {
      if (wifiLock?.isHeld == true) {
        wifiLock?.release()
      }
    } catch (_: Throwable) {}
  }

  @Suppress("DEPRECATION")
  private fun cleanupInternal() {
    val am = getAudioManager()
    if (am != null) {
      unregisterCommListener(am)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        Api31Helper.clearRoute(am)
      }
      try {
        am.isSpeakerphoneOn = false
      } catch (_: Throwable) {}
      try {
        am.mode = AudioManager.MODE_NORMAL
      } catch (_: Throwable) {}
      abandonCallFocus(am)
    }
    releaseLocks()
  }

  @android.annotation.TargetApi(Build.VERSION_CODES.O)
  private object Api26Helper {
    fun requestFocus(
      am: AudioManager,
      listener: AudioManager.OnAudioFocusChangeListener
    ): Any {
      val attrs = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
        .build()
      val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
        .setAudioAttributes(attrs)
        .setOnAudioFocusChangeListener(listener)
        .build()
      am.requestAudioFocus(req)
      return req
    }

    fun abandonFocus(am: AudioManager, reqObj: Any) {
      val req = reqObj as? AudioFocusRequest ?: return
      am.abandonAudioFocusRequest(req)
    }
  }

  @android.annotation.TargetApi(Build.VERSION_CODES.S)
  private object Api31Helper {
    fun setCommunicationRoute(am: AudioManager, speakerOn: Boolean) {
      try {
        val devices = am.availableCommunicationDevices
        if (speakerOn) {
          val speaker = devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
          if (speaker != null) {
            am.setCommunicationDevice(speaker)
          }
        } else {
          val headset = devices.firstOrNull {
            it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO ||
            it.type == AudioDeviceInfo.TYPE_WIRED_HEADSET ||
            it.type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES ||
            it.type == AudioDeviceInfo.TYPE_BLE_HEADSET
          }
          if (headset != null) {
            am.setCommunicationDevice(headset)
          } else {
            val earpiece = devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE }
            if (earpiece != null) {
              am.setCommunicationDevice(earpiece)
            } else {
              am.clearCommunicationDevice()
            }
          }
        }
      } catch (_: Throwable) {}
    }

    fun clearRoute(am: AudioManager) {
      try {
        am.clearCommunicationDevice()
      } catch (_: Throwable) {}
    }

    fun registerListener(
      am: AudioManager,
      executor: Executor,
      onChange: (AudioDeviceInfo?) -> Unit
    ): Any? {
      return try {
        val listener = AudioManager.OnCommunicationDeviceChangedListener { device ->
          onChange(device)
        }
        am.addOnCommunicationDeviceChangedListener(executor, listener)
        listener
      } catch (_: Throwable) {
        null
      }
    }

    fun unregisterListener(am: AudioManager, listenerObj: Any) {
      try {
        val listener = listenerObj as? AudioManager.OnCommunicationDeviceChangedListener ?: return
        am.removeOnCommunicationDeviceChangedListener(listener)
      } catch (_: Throwable) {}
    }
  }
}
`;

const CALL_AUDIO_PACKAGE_KT = `package ${PACKAGE_NAME}

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

class CallAudioRouterPackage : ReactPackage {
  @Suppress("OVERRIDE_DEPRECATION")
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> {
    return listOf(CallAudioRouterModule(reactContext))
  }

  override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? {
    return if (name == CallAudioRouterModule.NAME) {
      CallAudioRouterModule(reactContext)
    } else {
      null
    }
  }

  override fun createViewManagers(
    reactContext: ReactApplicationContext
  ): List<ViewManager<in Nothing, in Nothing>> {
    return emptyList()
  }
}
`;

const REQUIRED_PERMISSIONS = [
  'android.permission.WAKE_LOCK',
  'android.permission.ACCESS_WIFI_STATE',
  'android.permission.MODIFY_AUDIO_SETTINGS',
  'android.permission.USE_FULL_SCREEN_INTENT',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_PHONE_CALL',
  'android.permission.VIBRATE',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.RECEIVE_BOOT_COMPLETED',
  'android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
];

function withCallAudioRouter(config) {
  config = withAndroidManifest(config, (mod) => {
    const manifest = mod.modResults.manifest;
    if (!manifest['uses-permission']) {
      manifest['uses-permission'] = [];
    }
    const existing = new Set(
      manifest['uses-permission'].map((item) => item.$?.['android:name']).filter(Boolean)
    );
    for (const perm of REQUIRED_PERMISSIONS) {
      if (!existing.has(perm)) {
        manifest['uses-permission'].push({
          $: { 'android:name': perm },
        });
      }
    }

    // Configure MainActivity to display when locked and turn the screen on for VoIP incoming calls
    const app = manifest.application?.[0];
    if (app) {
      if (Array.isArray(app.activity)) {
        const mainActivity = app.activity.find((a) => a.$?.['android:name'] === '.MainActivity');
        if (mainActivity && mainActivity.$) {
          mainActivity.$['android:showWhenLocked'] = 'true';
          mainActivity.$['android:turnScreenOn'] = 'true';
        }
      }

      // Register high-priority FirebaseMessagingService subclass for lock-screen full-screen ringing
      if (!Array.isArray(app.service)) {
        app.service = [];
      }
      const hasCallService = app.service.some(
        (s) => s.$?.['android:name'] === '.IncomingCallMessagingService'
      );
      if (!hasCallService) {
        app.service.push({
          $: {
            'android:name': '.IncomingCallMessagingService',
            'android:exported': 'false',
          },
          'intent-filter': [
            {
              $: { 'android:priority': '1000' },
              action: [
                { $: { 'android:name': 'com.google.firebase.MESSAGING_EVENT' } },
              ],
            },
          ],
        });
      }

      // Register BroadcastReceiver for lock-screen Decline / Dismiss actions
      if (!Array.isArray(app.receiver)) {
        app.receiver = [];
      }
      const hasActionReceiver = app.receiver.some(
        (r) => r.$?.['android:name'] === '.IncomingCallActionReceiver'
      );
      if (!hasActionReceiver) {
        app.receiver.push({
          $: {
            'android:name': '.IncomingCallActionReceiver',
            'android:exported': 'false',
          },
        });
      }
    }

    return mod;
  });

  config = withAppBuildGradle(config, (mod) => {
    let contents = mod.modResults.contents;
    if (!contents.includes('com.google.firebase:firebase-messaging')) {
      const depAnchor = 'dependencies {';
      if (contents.includes(depAnchor)) {
        contents = contents.replace(
          depAnchor,
          `${depAnchor}\n    implementation("com.google.firebase:firebase-messaging:25.0.1")`
        );
      }
    }
    mod.modResults.contents = contents;
    return mod;
  });

  config = withDangerousMod(config, [
    'android',
    async (mod) => {
      const targetDir = path.join(
        mod.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'java',
        ...PACKAGE_NAME.split('.')
      );
      fs.mkdirSync(targetDir, { recursive: true });
      fs.writeFileSync(
        path.join(targetDir, 'IncomingCallRingtoneManager.kt'),
        INCOMING_CALL_RINGTONE_MANAGER_KT,
        'utf8'
      );
      fs.writeFileSync(
        path.join(targetDir, 'IncomingCallActionReceiver.kt'),
        INCOMING_CALL_ACTION_RECEIVER_KT,
        'utf8'
      );
      fs.writeFileSync(
        path.join(targetDir, 'IncomingCallMessagingService.kt'),
        INCOMING_CALL_MESSAGING_SERVICE_KT,
        'utf8'
      );
      fs.writeFileSync(
        path.join(targetDir, 'CallAudioRouterModule.kt'),
        CALL_AUDIO_MODULE_KT,
        'utf8'
      );
      fs.writeFileSync(
        path.join(targetDir, 'CallAudioRouterPackage.kt'),
        CALL_AUDIO_PACKAGE_KT,
        'utf8'
      );

      // Copy ringtone.wav into res/raw/ringtone.wav for native Android notification sound
      const rawResDir = path.join(mod.modRequest.platformProjectRoot, 'app', 'src', 'main', 'res', 'raw');
      fs.mkdirSync(rawResDir, { recursive: true });
      const assetRingtone = path.resolve(__dirname, '../assets/ringtone.wav');
      if (fs.existsSync(assetRingtone)) {
        fs.copyFileSync(assetRingtone, path.join(rawResDir, 'ringtone.wav'));
      }

      return mod;
    },
  ]);

  config = withMainApplication(config, (mod) => {
    let contents = mod.modResults.contents;
    if (!contents.includes('add(CallAudioRouterPackage())')) {
      const anchor = 'PackageList(this).packages.apply {';
      if (contents.includes(anchor)) {
        contents = contents.replace(
          anchor,
          `${anchor}\n              add(CallAudioRouterPackage())`
        );
      }
    }
    mod.modResults.contents = contents;
    return mod;
  });

  config = withMainActivity(config, (mod) => {
    let contents = mod.modResults.contents;
    if (!contents.includes('handleIncomingCallIntent')) {
      if (!contents.includes('import android.content.Intent')) {
        contents = contents.replace(
          'import android.os.Build',
          'import android.content.Intent\nimport android.os.Build\nimport android.view.WindowManager\nimport org.json.JSONObject'
        );
      } else if (!contents.includes('import org.json.JSONObject')) {
        contents = contents.replace(
          'import android.content.Intent',
          'import android.content.Intent\nimport android.view.WindowManager\nimport org.json.JSONObject'
        );
      }

      const onCreateAnchor = 'super.onCreate(null)';
      const lockScreenSetup = `${onCreateAnchor}
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
      setShowWhenLocked(true)
      setTurnScreenOn(true)
    } else {
      @Suppress("DEPRECATION")
      window.addFlags(
        WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
        WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON or
        WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
      )
    }
    handleIncomingCallIntent(intent)`;

      if (contents.includes(onCreateAnchor)) {
        contents = contents.replace(onCreateAnchor, lockScreenSetup);
      }

      const helperMethods = `
  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    handleIncomingCallIntent(intent)
  }

  private fun handleIncomingCallIntent(intent: Intent?) {
    if (intent == null) return
    val callId = intent.getStringExtra(IncomingCallRingtoneManager.EXTRA_CALL_ID) ?: return
    if (callId.isEmpty()) return
    val action = intent.getStringExtra(IncomingCallRingtoneManager.EXTRA_CALL_ACTION) ?: "RING"
    if (action == "ANSWER" || action == "DECLINE") {
      IncomingCallRingtoneManager.stopRinging(applicationContext)
    }
    val payload = JSONObject().apply {
      put("callId", callId)
      put("callerId", intent.getStringExtra(IncomingCallRingtoneManager.EXTRA_CALLER_ID) ?: "")
      put("tagId", intent.getStringExtra(IncomingCallRingtoneManager.EXTRA_TAG_ID) ?: "")
      put("tagName", intent.getStringExtra(IncomingCallRingtoneManager.EXTRA_TAG_NAME) ?: "Vehicle Tag")
      put("scannerId", intent.getStringExtra(IncomingCallRingtoneManager.EXTRA_SCANNER_ID) ?: "")
      put("action", action)
    }
    IncomingCallRingtoneManager.setPendingCall(applicationContext, payload)
    CallAudioRouterModule.emitNativeCallEvent(payload.toString())
  }
}
`;
      const lastBrace = contents.lastIndexOf('}');
      if (lastBrace !== -1) {
        contents = contents.slice(0, lastBrace) + helperMethods;
      }
    }
    mod.modResults.contents = contents;
    return mod;
  });

  return config;
}

module.exports = withCallAudioRouter;
