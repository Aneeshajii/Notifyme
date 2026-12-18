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
const DEFAULT_PRODUCTION_API_BASE_URL = 'https://notifyme-api-px9n.onrender.com/api';

/**
 * Resolves and validates the compile-time HTTPS API base URL from EAS build profile env
 * (`EXPO_PUBLIC_API_BASE_URL` in eas.json or EAS Environment Variables).
 * Never allows plain HTTP or accidental preview->production builds.
 */
function resolveBuildApiBaseUrl(env = process.env) {
  const profile = String(env.EAS_BUILD_PROFILE || '').trim().toLowerCase();
  const raw = String(env.EXPO_PUBLIC_API_BASE_URL || '').trim();

  if (!raw && (profile === 'preview' || profile === 'development')) {
    throw new Error(
      `withCallAudioRouter: EXPO_PUBLIC_API_BASE_URL is required for EAS "${profile}" builds (set your HTTPS staging URL in eas.json or EAS env).`
    );
  }

  const chosen = (raw || DEFAULT_PRODUCTION_API_BASE_URL).replace(/\/+$/, '');
  let parsed;
  try {
    parsed = new URL(chosen);
  } catch {
    throw new Error(`withCallAudioRouter: EXPO_PUBLIC_API_BASE_URL is not a valid URL (got: "${chosen}")`);
  }

  if (parsed.protocol !== 'https:') {
    throw new Error(`withCallAudioRouter: EXPO_PUBLIC_API_BASE_URL must use https:// (got: "${chosen}")`);
  }
  if (!parsed.hostname) {
    throw new Error(`withCallAudioRouter: EXPO_PUBLIC_API_BASE_URL must include a hostname (got: "${chosen}")`);
  }

  if (
    (profile === 'preview' || profile === 'development') &&
    parsed.hostname.toLowerCase() === 'notifyme-api-px9n.onrender.com' &&
    env.ALLOW_PROD_API_IN_PREVIEW !== '1'
  ) {
    throw new Error(
      `withCallAudioRouter: Refusing to build EAS "${profile}" against production API (${parsed.hostname}). Set EXPO_PUBLIC_API_BASE_URL to your staging HTTPS URL (or set ALLOW_PROD_API_IN_PREVIEW=1 to override intentionally).`
    );
  }

  return chosen.endsWith('/api') ? chosen : `${chosen}/api`;
}

const INCOMING_CALL_RINGTONE_MANAGER_KT = `package ${PACKAGE_NAME}

import android.app.KeyguardManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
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
import android.provider.Settings
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import org.json.JSONArray
import org.json.JSONObject

object IncomingCallRingtoneManager {
  // Canonical native channel for incoming calls (v6 honors DND + lets IncomingCallRingingService play phone/app ringtone respecting silent/vibrate modes)
  const val CHANNEL_ID = "incoming_calls_v6"
  const val ACTIVE_CALL_CHANNEL_ID = "active_call_ongoing_v1"
  const val MESSAGES_CHANNEL_ID = "messages"

  const val NOTIFICATION_ID = 9911
  const val MISSED_CALL_NOTIFICATION_ID = 9912
  const val ACTIVE_CALL_NOTIFICATION_ID = 9915

  const val ACTION_DECLINE_CALL = "${PACKAGE_NAME}.ACTION_DECLINE_CALL"
  const val ACTION_DISMISS_CALL = "${PACKAGE_NAME}.ACTION_DISMISS_CALL"

  const val EXTRA_CALL_ID = "extra_call_id"
  const val EXTRA_CALLER_ID = "extra_caller_id"
  const val EXTRA_TAG_ID = "extra_tag_id"
  const val EXTRA_TAG_NAME = "extra_tag_name"
  const val EXTRA_SCANNER_ID = "extra_scanner_id"
  const val EXTRA_SESSION_REF = "extra_session_ref"
  const val EXTRA_DECLINE_REF = "extra_decline_ref"
  const val EXTRA_EXPIRES_AT = "extra_expires_at"
  const val EXTRA_CALL_ACTION = "extra_call_action"

  private const val PREFS_NAME = "getnotifye_incoming_call_prefs"
  private const val KEY_PENDING_JSON = "pending_call_json"
  private const val KEY_PENDING_TS = "pending_call_ts"
  private const val KEY_PENDING_DECLINE_JSON = "pending_decline_json"
  private const val KEY_PENDING_DECLINE_TS = "pending_decline_ts"
  private const val KEY_CALL_DIAG_EVENTS = "call_diag_events_v1"
  private const val KEY_CALL_RINGTONE_MODE = "call_ringtone_mode"
  const val RINGTONE_MODE_PHONE = "phone"
  const val RINGTONE_MODE_APP = "app"

  private val mainHandler = Handler(Looper.getMainLooper())
  private var mediaPlayer: MediaPlayer? = null
  private var fallbackRingtone: Ringtone? = null
  private var screenWakeLock: PowerManager.WakeLock? = null
  private var ringCpuWakeLock: PowerManager.WakeLock? = null
  private var ringAudioFocusReq: Any? = null
  private var autoStopRunnable: Runnable? = null

  private val ringFocusListener = AudioManager.OnAudioFocusChangeListener {
    // Keep ringtone active cleanly across transient system audio focus notifications
  }

  @Volatile
  var activeRingingCallId: String? = null
    private set

  // Tracked independently from isRingingNow so Socket.IO JS ringing never prevents FCM from starting
  // the lock-screen IncomingCallRingingService + CallStyle notification.
  @Volatile
  var postedNotificationCallId: String? = null
    private set

  @Volatile
  var answeredCallId: String? = null
    private set

  @Volatile
  var lastMissedNotifiedCallId: String? = null
    private set

  @Volatile
  private var isRingingNow: Boolean = false

  @Volatile
  private var pendingCallMemoryJson: String? = null
  private val ringLock = Any()
  private val diagLock = Any()

  @Volatile
  private var pendingCallMemoryTs: Long = 0L

  fun isRinging(): Boolean = isRingingNow

  fun isRingingForCall(callId: String?): Boolean {
    if (!isRingingNow || callId.isNullOrBlank()) return false
    return activeRingingCallId == callId
  }

  fun hasPostedNotificationForCall(callId: String?): Boolean {
    if (callId.isNullOrBlank()) return false
    return postedNotificationCallId == callId
  }

  fun markNotificationPosted(callId: String?) {
    postedNotificationCallId = if (callId.isNullOrBlank()) null else callId
  }

  fun markCallAnswered(callId: String?) {
    if (!callId.isNullOrBlank()) {
      answeredCallId = callId
    }
  }

  fun wasCallAnswered(callId: String?): Boolean {
    return !callId.isNullOrBlank() && answeredCallId == callId
  }

  fun hasPendingCall(context: Context, callId: String? = null): Boolean {
    return try {
      val existing = pendingCallMemoryJson
        ?: context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).getString(KEY_PENDING_JSON, null)
        ?: return false
      if (callId.isNullOrBlank()) return true
      JSONObject(existing).optString("callId", "") == callId
    } catch (_: Throwable) {
      false
    }
  }

  fun recordDiagnostic(context: Context, callId: String, stage: String, detail: String = "") {
    synchronized(diagLock) {
      try {
        val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val raw = prefs.getString(KEY_CALL_DIAG_EVENTS, null)
        val arr = if (!raw.isNullOrBlank()) JSONArray(raw) else JSONArray()
        val entry = JSONObject().apply {
          put("ts", System.currentTimeMillis())
          put("callId", callId.take(48))
          put("stage", stage.take(48))
          if (detail.isNotEmpty()) put("detail", detail.take(240))
        }
        val next = JSONArray()
        next.put(entry)
        val maxKeep = 29
        for (i in 0 until minOf(arr.length(), maxKeep)) {
          next.put(arr.get(i))
        }
        prefs.edit().putString(KEY_CALL_DIAG_EVENTS, next.toString()).apply()
        Log.i("IncomingCallDiag", "[" + stage + "] callId=" + callId + " " + detail)
      } catch (_: Throwable) {}
    }
  }

  fun getDiagnosticsSnapshot(context: Context): String {
    synchronized(diagLock) {
      val appCtx = context.applicationContext
      ensureCallChannel(appCtx)
      val out = JSONObject()
      try {
        val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val raw = prefs.getString(KEY_CALL_DIAG_EVENTS, "[]") ?: "[]"
        out.put("events", JSONArray(raw))
        val nm = appCtx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
        val pm = appCtx.getSystemService(Context.POWER_SERVICE) as? PowerManager
        out.put("channelId", CHANNEL_ID)
        out.put("notificationsEnabled", NotificationManagerCompat.from(appCtx).areNotificationsEnabled())
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          val ch = nm?.getNotificationChannel(CHANNEL_ID)
          out.put("channelImportance", ch?.importance ?: -1)
          out.put("channelSoundSet", ch?.sound != null)
          out.put("channelBypassDnd", ch?.canBypassDnd() ?: false)
        }
        out.put("canUseFullScreenIntent", Build.VERSION.SDK_INT < 34 || (nm?.canUseFullScreenIntent() == true))
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
          out.put("batteryOptimizationIgnored", pm?.isIgnoringBatteryOptimizations(appCtx.packageName) ?: false)
          out.put("deviceIdleMode", pm?.isDeviceIdleMode ?: false)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
          out.put("powerSaveMode", pm?.isPowerSaveMode ?: false)
        }
      } catch (_: Throwable) {}
      return out.toString()
    }
  }

  fun clearDiagnostics(context: Context) {
    synchronized(diagLock) {
      try {
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
          .edit().remove(KEY_CALL_DIAG_EVENTS).apply()
      } catch (_: Throwable) {}
    }
  }

  fun ensureCallChannel(context: Context) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val nm = context.applicationContext.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return

      // Clean up older call channels so Settings only shows the canonical incoming_calls_v6 channel
      try { nm.deleteNotificationChannel("incoming_calls_v5") } catch (_: Throwable) {}
      try { nm.deleteNotificationChannel("incoming_calls_v4") } catch (_: Throwable) {}
      try { nm.deleteNotificationChannel("incoming_calls_v3") } catch (_: Throwable) {}
      try { nm.deleteNotificationChannel("incoming_calls_v2") } catch (_: Throwable) {}

      // 1. Canonical incoming_calls_v6 channel (IMPORTANCE_HIGH, DND-compliant, sound=null so startRingingNow handles Phone/App ringtone, Silent/Vibrate, Samsung dual-SIM & ring volume cleanly)
      if (nm.getNotificationChannel(CHANNEL_ID) == null) {
        val channel = NotificationChannel(
          CHANNEL_ID,
          "Incoming Vehicle Calls",
          NotificationManager.IMPORTANCE_HIGH
        ).apply {
          description = "High-priority full-screen incoming call alerts when someone scans your QR tag"
          enableVibration(true)
          vibrationPattern = longArrayOf(0L, 1000L, 800L, 1000L, 800L)
          lockscreenVisibility = Notification.VISIBILITY_PUBLIC
          setBypassDnd(false)
          setSound(null, null)
        }
        nm.createNotificationChannel(channel)
      }

      // 2. Ongoing active call foreground service channel (low importance, silent)
      if (nm.getNotificationChannel(ACTIVE_CALL_CHANNEL_ID) == null) {
        val activeChannel = NotificationChannel(
          ACTIVE_CALL_CHANNEL_ID,
          "Active Voice Call",
          NotificationManager.IMPORTANCE_LOW
        ).apply {
          description = "Keeps your microphone audio active during an ongoing GetNotifye voice call"
          setShowBadge(false)
          enableVibration(false)
          setSound(null, null)
        }
        nm.createNotificationChannel(activeChannel)
      }

      // 3. Messages / missed calls channel
      if (nm.getNotificationChannel(MESSAGES_CHANNEL_ID) == null) {
        val msgChannel = NotificationChannel(
          MESSAGES_CHANNEL_ID,
          "Tag Messages & Missed Calls",
          NotificationManager.IMPORTANCE_HIGH
        ).apply {
          description = "Messages and missed call alerts for your vehicle QR tags"
          enableVibration(true)
          lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        }
        nm.createNotificationChannel(msgChannel)
      }
    }
  }

  fun getRingtoneMode(context: Context): String {
    return try {
      val mode = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        .getString(KEY_CALL_RINGTONE_MODE, RINGTONE_MODE_PHONE)
      if (mode == RINGTONE_MODE_APP) RINGTONE_MODE_APP else RINGTONE_MODE_PHONE
    } catch (_: Throwable) {
      RINGTONE_MODE_PHONE
    }
  }

  fun setRingtoneMode(context: Context, mode: String): String {
    val clean = if (mode == RINGTONE_MODE_APP) RINGTONE_MODE_APP else RINGTONE_MODE_PHONE
    try {
      context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        .edit()
        .putString(KEY_CALL_RINGTONE_MODE, clean)
        .commit()
    } catch (_: Throwable) {}
    return clean
  }

  private fun getBundledRingtoneUri(appCtx: Context): Uri? {
    return try {
      val rawResId = appCtx.resources.getIdentifier("ringtone", "raw", appCtx.packageName)
      if (rawResId != 0) Uri.parse("android.resource://" + appCtx.packageName + "/" + rawResId) else null
    } catch (_: Throwable) {
      null
    }
  }

  private fun getSamsungSim2RingtoneUri(appCtx: Context): Uri? {
    return try {
      if (!Build.MANUFACTURER.orEmpty().contains("samsung", ignoreCase = true)) return null
      val raw = Settings.System.getString(appCtx.contentResolver, "ringtone_2")
      if (!raw.isNullOrBlank()) Uri.parse(raw) else null
    } catch (_: Throwable) {
      null
    }
  }

  fun getOrderedRingtoneSources(context: Context): List<Pair<String, Uri>> {
    val appCtx = context.applicationContext
    val mode = getRingtoneMode(appCtx)

    val actualDefault: Uri? = try {
      RingtoneManager.getActualDefaultRingtoneUri(appCtx, RingtoneManager.TYPE_RINGTONE)
    } catch (se: SecurityException) {
      Log.w("IncomingCall", "getActualDefaultRingtoneUri SecurityException", se)
      null
    } catch (t: Throwable) {
      Log.w("IncomingCall", "getActualDefaultRingtoneUri failed", t)
      null
    }

    val systemDefault: Uri? = try {
      RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
    } catch (t: Throwable) {
      null
    }

    val samsungSim2: Uri? = getSamsungSim2RingtoneUri(appCtx)
    val bundled: Uri? = getBundledRingtoneUri(appCtx)

    val rawCandidates = if (mode == RINGTONE_MODE_APP) {
      listOfNotNull(
        bundled?.let { "bundled_res_raw" to it },
        actualDefault?.let { "phone_actual_default" to it },
        systemDefault?.let { "system_default" to it },
        samsungSim2?.let { "samsung_sim2_ringtone" to it }
      )
    } else {
      listOfNotNull(
        actualDefault?.let { "phone_actual_default" to it },
        systemDefault?.let { "system_default" to it },
        samsungSim2?.let { "samsung_sim2_ringtone" to it },
        bundled?.let { "bundled_res_raw" to it }
      )
    }

    val seen = HashSet<String>()
    val deduped = ArrayList<Pair<String, Uri>>(rawCandidates.size)
    for (pair in rawCandidates) {
      if (seen.add(pair.second.toString())) {
        deduped.add(pair)
      }
    }
    return deduped
  }

  fun getRingtoneUri(context: Context): Uri {
    val appCtx = context.applicationContext
    val sources = getOrderedRingtoneSources(appCtx)
    for ((label, uri) in sources) {
      try {
        if (uri.scheme == "android.resource") {
          return uri
        }
        val afd = appCtx.contentResolver.openAssetFileDescriptor(uri, "r")
        if (afd != null) {
          try { afd.close() } catch (_: Throwable) {}
          return uri
        }
      } catch (se: SecurityException) {
        Log.w("IncomingCall", "getRingtoneUri SecurityException for $label, trying next", se)
      } catch (_: Throwable) {
        // Note: alias URIs like content://settings/system/ringtone are playable via RingtoneManager even if openAssetFileDescriptor throws; keep as candidate if needed
        if (uri.toString().startsWith("content://settings/")) {
          return uri
        }
      }
    }
    return RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
  }

  fun buildIncomingCallNotification(
    context: Context,
    callId: String,
    callerId: String,
    tagId: String,
    tagName: String,
    scannerId: String,
    sessionRef: String,
    declineRef: String,
    expiresAt: Long,
    onlyAlertOnce: Boolean = false,
    forForegroundService: Boolean = false
  ): Notification {
    val appCtx = context.applicationContext
    ensureCallChannel(appCtx)

    val fullScreenIntent = Intent(appCtx, MainActivity::class.java).apply {
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or
        Intent.FLAG_ACTIVITY_SINGLE_TOP or
        Intent.FLAG_ACTIVITY_CLEAR_TOP or
        Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
      putExtra(EXTRA_CALL_ID, callId)
      putExtra(EXTRA_CALLER_ID, callerId)
      putExtra(EXTRA_TAG_ID, tagId)
      putExtra(EXTRA_TAG_NAME, tagName)
      putExtra(EXTRA_SCANNER_ID, scannerId)
      putExtra(EXTRA_SESSION_REF, sessionRef)
      putExtra(EXTRA_EXPIRES_AT, expiresAt)
      putExtra(EXTRA_CALL_ACTION, "RING")
    }

    val answerIntent = Intent(appCtx, MainActivity::class.java).apply {
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or
        Intent.FLAG_ACTIVITY_SINGLE_TOP or
        Intent.FLAG_ACTIVITY_CLEAR_TOP or
        Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
      putExtra(EXTRA_CALL_ID, callId)
      putExtra(EXTRA_CALLER_ID, callerId)
      putExtra(EXTRA_TAG_ID, tagId)
      putExtra(EXTRA_TAG_NAME, tagName)
      putExtra(EXTRA_SCANNER_ID, scannerId)
      putExtra(EXTRA_SESSION_REF, sessionRef)
      putExtra(EXTRA_EXPIRES_AT, expiresAt)
      putExtra(EXTRA_CALL_ACTION, "ANSWER")
    }

    val declineIntent = Intent(appCtx, IncomingCallActionReceiver::class.java).apply {
      action = ACTION_DECLINE_CALL
      putExtra(EXTRA_CALL_ID, callId)
      putExtra(EXTRA_CALLER_ID, callerId)
      putExtra(EXTRA_DECLINE_REF, declineRef)
    }

    val dismissIntent = Intent(appCtx, IncomingCallActionReceiver::class.java).apply {
      action = ACTION_DISMISS_CALL
      putExtra(EXTRA_CALL_ID, callId)
    }

    val piFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    } else {
      PendingIntent.FLAG_UPDATE_CURRENT
    }

    val fullScreenPi = PendingIntent.getActivity(appCtx, 9911, fullScreenIntent, piFlags)
    val answerPi = PendingIntent.getActivity(appCtx, 9912, answerIntent, piFlags)
    val declinePi = PendingIntent.getBroadcast(appCtx, 9913, declineIntent, piFlags)
    val dismissPi = PendingIntent.getBroadcast(appCtx, 9914, dismissIntent, piFlags)

    val iconId = appCtx.resources.getIdentifier("notification_icon", "drawable", appCtx.packageName)
    val smallIconRes: Int = if (iconId != 0) iconId else android.R.drawable.sym_call_incoming

    val remainingMs = if (expiresAt > 0L) {
      (expiresAt - System.currentTimeMillis()).coerceIn(5000L, 45000L)
    } else {
      45000L
    }

    val nm = appCtx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
    val canUseFsi = Build.VERSION.SDK_INT < 34 || (nm?.canUseFullScreenIntent() == true)

    val callerPerson = Person.Builder()
      .setName(tagName)
      .setImportant(true)
      .build()

    // Never call setSilent(true): Android/Samsung OneUI suppresses heads-up & fullScreenIntent on silent notifications.
    // incoming_calls_v5 carries the ringtone URI + FLAG_INSISTENT so system_server loops audio even when killed/locked.
    val builder = NotificationCompat.Builder(appCtx, CHANNEL_ID)
      .setSmallIcon(smallIconRes)
      .setContentTitle("Incoming Vehicle Call")
      .setContentText("Someone scanned \\"$tagName\\" and is calling you")
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setCategory(NotificationCompat.CATEGORY_CALL)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setOngoing(true)
      .setOnlyAlertOnce(onlyAlertOnce)
      .setAutoCancel(true)
      .setTimeoutAfter(remainingMs)
      .setContentIntent(fullScreenPi)
      .setDeleteIntent(dismissPi)

    // Android 14+ (API 34) throws IllegalArgumentException if CallStyle is posted via
    // NotificationManager.notify() without an active foreground service OR fullScreenIntent.
    val useCallStyle = forForegroundService || canUseFsi || Build.VERSION.SDK_INT < 34
    if (useCallStyle) {
      builder.setStyle(NotificationCompat.CallStyle.forIncomingCall(callerPerson, declinePi, answerPi))
    } else {
      builder
        .addAction(0, "Decline", declinePi)
        .addAction(0, "Answer", answerPi)
    }

    if (canUseFsi) {
      builder.setFullScreenIntent(fullScreenPi, true)
    }

    val built = builder.build()
    if (!onlyAlertOnce) {
      built.flags = built.flags or Notification.FLAG_NO_CLEAR
    }
    Log.i("IncomingCall", "Built incoming call notification callId=$callId channel=$CHANNEL_ID canUseFsi=$canUseFsi fgs=$forForegroundService callStyle=$useCallStyle onlyAlertOnce=$onlyAlertOnce")
    return built
  }

  /**
   * Safe fallback when IncomingCallRingingService cannot be promoted to foreground.
   * Never uses CallStyle without FSI on API 34+ and never lets nm.notify() block ringing.
   */
  fun postFallbackIncomingCallNotification(
    context: Context,
    callId: String,
    callerId: String,
    tagId: String,
    tagName: String,
    scannerId: String,
    sessionRef: String,
    declineRef: String,
    expiresAt: Long
  ) {
    val appCtx = context.applicationContext
    try {
      val nm = appCtx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
      val canUseFsi = Build.VERSION.SDK_INT < 34 || (nm?.canUseFullScreenIntent() == true)
      val notificationsEnabled = NotificationManagerCompat.from(appCtx).areNotificationsEnabled()
      val notification = buildIncomingCallNotification(
        appCtx,
        callId,
        callerId,
        tagId,
        tagName,
        scannerId,
        sessionRef,
        declineRef,
        expiresAt,
        onlyAlertOnce = false,
        forForegroundService = false
      )
      nm?.notify(NOTIFICATION_ID, notification)
      recordDiagnostic(
        appCtx,
        callId,
        "NOTIFICATION_SHOWN",
        "fallback=true channel=$CHANNEL_ID canUseFsi=$canUseFsi notifEnabled=$notificationsEnabled"
      )
    } catch (t: Throwable) {
      Log.e("IncomingCall", "Fallback notification post failed for callId=$callId", t)
      recordDiagnostic(appCtx, callId, "NOTIFICATION_FAILED", t.javaClass.simpleName + ":" + (t.message ?: ""))
    }
    wakeScreen(appCtx, 15000L)
    startRingingNow(appCtx, callId)
  }

  fun isChannelAudible(context: Context): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return true
    return try {
      val nm = context.applicationContext.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
      val ch = nm?.getNotificationChannel(CHANNEL_ID) ?: return false
      ch.importance >= NotificationManager.IMPORTANCE_HIGH && ch.sound != null
    } catch (_: Throwable) {
      false
    }
  }

  fun showMissedCallNotification(context: Context, callId: String, tagName: String) {
    val appCtx = context.applicationContext
    if (callId.isNotBlank() && lastMissedNotifiedCallId == callId) return
    if (callId.isNotBlank()) lastMissedNotifiedCallId = callId
    ensureCallChannel(appCtx)

    val openIntent = Intent(appCtx, MainActivity::class.java).apply {
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
    }
    val piFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    } else {
      PendingIntent.FLAG_UPDATE_CURRENT
    }
    val contentPi = PendingIntent.getActivity(appCtx, 9916, openIntent, piFlags)
    val iconId = appCtx.resources.getIdentifier("notification_icon", "drawable", appCtx.packageName)
    val smallIconRes: Int = if (iconId != 0) iconId else android.R.drawable.sym_call_missed

    val missedNotif = NotificationCompat.Builder(appCtx, MESSAGES_CHANNEL_ID)
      .setSmallIcon(smallIconRes)
      .setContentTitle("Missed Vehicle Call")
      .setContentText("Missed call on \\"$tagName\\"")
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setCategory(NotificationCompat.CATEGORY_MISSED_CALL)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setAutoCancel(true)
      .setContentIntent(contentPi)
      .build()

    val notifId = if (callId.isNotBlank()) MISSED_CALL_NOTIFICATION_ID + (callId.hashCode() and 0x0FFF) else MISSED_CALL_NOTIFICATION_ID
    val nm = appCtx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
    nm?.notify(notifId, missedNotif)
    recordDiagnostic(appCtx, callId, "MISSED_FALLBACK_SHOWN", "tag=" + tagName)
  }

  @Suppress("DEPRECATION")
  fun wakeScreen(context: Context, durationMs: Long = 15000L) {
    try {
      val pm = context.applicationContext.getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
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
    } catch (t: Throwable) {
      Log.w("IncomingCall", "wakeScreen warning", t)
    }
  }

  fun acquireRingCpuWakeLock(context: Context, durationMs: Long = 50000L) {
    try {
      val pm = context.applicationContext.getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
      if (ringCpuWakeLock == null) {
        val wl = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "GetNotifye:IncomingCallCpuWake")
        wl.setReferenceCounted(false)
        ringCpuWakeLock = wl
      }
      if (ringCpuWakeLock?.isHeld == false) {
        ringCpuWakeLock?.acquire(durationMs)
      }
    } catch (t: Throwable) {
      Log.w("IncomingCall", "acquireRingCpuWakeLock warning", t)
    }
  }

  @Suppress("DEPRECATION")
  private fun requestRingtoneAudioFocus(context: Context) {
    try {
      val am = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        if (ringAudioFocusReq != null) return
        val attrs = AudioAttributes.Builder()
          .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
          .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
          .build()
        val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
          .setAudioAttributes(attrs)
          .setOnAudioFocusChangeListener(ringFocusListener)
          .build()
        am.requestAudioFocus(req)
        ringAudioFocusReq = req
      } else {
        am.requestAudioFocus(
          ringFocusListener,
          AudioManager.STREAM_RING,
          AudioManager.AUDIOFOCUS_GAIN_TRANSIENT
        )
      }
    } catch (_: Throwable) {}
  }

  @Suppress("DEPRECATION")
  private fun abandonRingtoneAudioFocus(context: Context) {
    try {
      val am = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        val req = ringAudioFocusReq as? AudioFocusRequest
        if (req != null) {
          am.abandonAudioFocusRequest(req)
        }
        ringAudioFocusReq = null
      } else {
        am.abandonAudioFocus(ringFocusListener)
      }
    } catch (_: Throwable) {}
  }

  fun startRinging(context: Context, callId: String = "") {
    val appCtx = context.applicationContext
    if (Looper.myLooper() == Looper.getMainLooper()) {
      startRingingOnMain(appCtx, callId)
    } else {
      mainHandler.post { startRingingOnMain(appCtx, callId) }
    }
  }

  /** Returns Pair(canPlaySound, canVibrate) while strictly respecting Silent, Vibrate, Ring volume & Do Not Disturb. */
  @Suppress("DEPRECATION")
  private fun shouldRingAndVibrate(appCtx: Context): Pair<Boolean, Boolean> {
    val am = appCtx.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
    val nm = appCtx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
    val ringerMode = am?.ringerMode ?: AudioManager.RINGER_MODE_NORMAL

    // 1. Silent mode: never force-play sound or vibrate
    if (ringerMode == AudioManager.RINGER_MODE_SILENT) {
      Log.i("IncomingCall", "Ringing suppressed: phone is in RINGER_MODE_SILENT")
      return Pair(false, false)
    }

    // 2. Do Not Disturb (Android 6.0+)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && nm != null) {
      val filter = nm.currentInterruptionFilter
      if (filter == NotificationManager.INTERRUPTION_FILTER_NONE ||
          filter == NotificationManager.INTERRUPTION_FILTER_ALARMS) {
        Log.i("IncomingCall", "Ringing suppressed by Do Not Disturb (filter=$filter)")
        return Pair(false, false)
      }
      if (filter == NotificationManager.INTERRUPTION_FILTER_PRIORITY) {
        val policy = try { nm.notificationPolicy } catch (_: Throwable) { null }
        val callsAllowed = policy != null && (policy.priorityCategories and NotificationManager.Policy.PRIORITY_CATEGORY_CALLS) != 0
        val allowAnyone = callsAllowed && policy?.priorityCallSenders == NotificationManager.Policy.PRIORITY_SENDERS_ANY
        if (!allowAnyone) {
          Log.i("IncomingCall", "Ringing suppressed by Priority Do Not Disturb")
          return Pair(false, false)
        }
      }
    }

    // 3. Vibrate mode: vibrate ONLY, no ringtone audio
    if (ringerMode == AudioManager.RINGER_MODE_VIBRATE) {
      Log.i("IncomingCall", "Phone is in RINGER_MODE_VIBRATE: vibration only, no audio")
      return Pair(false, true)
    }

    // 4. Normal mode: respect ringtone stream volume and Vibrate-when-ringing system toggle
    val ringVol = am?.getStreamVolume(AudioManager.STREAM_RING) ?: 1
    val vibrateWhenRinging = try {
      Settings.System.getInt(appCtx.contentResolver, Settings.System.VIBRATE_WHEN_RINGING, 1) != 0
    } catch (_: Throwable) {
      true
    }
    if (ringVol <= 0) {
      Log.i("IncomingCall", "Ring volume is 0 in RINGER_MODE_NORMAL: skipping audio")
      return Pair(false, vibrateWhenRinging)
    }

    return Pair(true, vibrateWhenRinging)
  }

  /** Starts ringtone (user's chosen phone ringtone -> system default -> bundled fallback) + vibration synchronously on the calling thread. */
  fun startRingingNow(context: Context, callId: String = "") {
    startRingingOnMain(context.applicationContext, callId)
  }

  @Suppress("DEPRECATION")
  private fun startRingingOnMain(appCtx: Context, callId: String) {
    synchronized(ringLock) {
    // Duplicate-ring guard: never restart ringtone if already ringing for the same callId
    if (isRingingNow && callId.isNotEmpty() && activeRingingCallId == callId) {
      return@synchronized
    }

    stopMediaOnly(appCtx)
    activeRingingCallId = if (callId.isNotEmpty()) callId else activeRingingCallId
    isRingingNow = true
    acquireRingCpuWakeLock(appCtx, 50000L)

    val (canPlaySound, canVibrate) = shouldRingAndVibrate(appCtx)

    if (!canPlaySound && !canVibrate) {
      recordDiagnostic(appCtx, callId, "RINGTONE_SILENT", "suppressed_by_silent_or_dnd")
    } else if (canPlaySound) {
      requestRingtoneAudioFocus(appCtx)
      val ringAttrs = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
        .build()
      val sources = getOrderedRingtoneSources(appCtx)
      var startedSource: String? = null

      for ((sourceLabel, uri) in sources) {
        // Attempt 1: MediaPlayer with USAGE_NOTIFICATION_RINGTONE (scales with Ring volume + loops cleanly)
        var mp: MediaPlayer? = null
        try {
          mp = MediaPlayer()
          mp.setAudioAttributes(ringAttrs)
          if (sourceLabel == "bundled_res_raw") {
            val rawResId = appCtx.resources.getIdentifier("ringtone", "raw", appCtx.packageName)
            val afd = if (rawResId != 0) appCtx.resources.openRawResourceFd(rawResId) else null
            if (afd != null) {
              mp.setDataSource(afd.fileDescriptor, afd.startOffset, afd.length)
              afd.close()
            } else {
              mp.setDataSource(appCtx, uri)
            }
          } else {
            mp.setDataSource(appCtx, uri)
          }
          mp.isLooping = true
          mp.prepare()
          mp.start()
          mediaPlayer = mp
          startedSource = "$sourceLabel (MediaPlayer)"
          Log.i("IncomingCall", "Ringing via MediaPlayer source=" + sourceLabel + " mode=" + getRingtoneMode(appCtx) + " callId=" + callId)
          recordDiagnostic(appCtx, callId, "RINGTONE_STARTED", "source=$sourceLabel engine=MediaPlayer")
          break
        } catch (se: SecurityException) {
          Log.w("IncomingCall", "MediaPlayer SecurityException on source=$sourceLabel, trying Ringtone IPC", se)
          try { mp?.release() } catch (_: Throwable) {}
          mediaPlayer = null
        } catch (t: Throwable) {
          Log.w("IncomingCall", "MediaPlayer failed on source=" + sourceLabel + ": " + (t.message ?: ""))
          try { mp?.release() } catch (_: Throwable) {}
          mediaPlayer = null
        }

        // Attempt 2: System Ringtone IPC (handles protected Samsung/OEM content:// URIs safely)
        if (mediaPlayer == null) {
          try {
            val r = RingtoneManager.getRingtone(appCtx, uri)
            if (r != null) {
              if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                r.audioAttributes = ringAttrs
              }
              if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                r.isLooping = true
              }
              r.play()
              fallbackRingtone = r
              startedSource = "$sourceLabel (Ringtone)"
              Log.i("IncomingCall", "Ringing via Ringtone source=" + sourceLabel + " mode=" + getRingtoneMode(appCtx) + " callId=" + callId)
              recordDiagnostic(appCtx, callId, "RINGTONE_STARTED", "source=$sourceLabel engine=Ringtone")
              break
            }
          } catch (se: SecurityException) {
            Log.w("IncomingCall", "Ringtone SecurityException on source=$sourceLabel, falling back to next source", se)
            fallbackRingtone = null
          } catch (t: Throwable) {
            Log.w("IncomingCall", "Ringtone failed on source=" + sourceLabel + ": " + (t.message ?: ""))
            fallbackRingtone = null
          }
        }
      }

      if (startedSource == null) {
        Log.e("IncomingCall", "All ringtone sources failed for callId=$callId")
        recordDiagnostic(appCtx, callId, "RINGTONE_FAILED", "all_sources_failed")
      }
    } else {
      recordDiagnostic(appCtx, callId, "RINGTONE_VIBRATE_ONLY", "ringer_mode_vibrate_or_zero_vol")
    }

    if (canVibrate) {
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
    }

    mainHandler.post {
      autoStopRunnable?.let { mainHandler.removeCallbacks(it) }
      val stopTask = Runnable { stopRinging(appCtx) }
      autoStopRunnable = stopTask
      mainHandler.postDelayed(stopTask, 45000L)
    }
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

    abandonRingtoneAudioFocus(context)
  }

  fun stopRinging(context: Context, expectedCallId: String? = null) {
    synchronized(ringLock) {
    val appCtx = context.applicationContext
    val activeMatches = expectedCallId.isNullOrBlank() ||
      ((activeRingingCallId.isNullOrBlank() || activeRingingCallId == expectedCallId) &&
       (postedNotificationCallId.isNullOrBlank() || postedNotificationCallId == expectedCallId))
    if (activeMatches) {
      isRingingNow = false
      activeRingingCallId = null
      postedNotificationCallId = null
      stopMediaOnly(appCtx)
      IncomingCallRingingService.stop(appCtx)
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
      try {
        if (ringCpuWakeLock?.isHeld == true) {
          ringCpuWakeLock?.release()
        }
      } catch (_: Throwable) {}
      ringCpuWakeLock = null
    }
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

  fun clearPendingCall(context: Context, expectedCallId: String? = null) {
    if (!expectedCallId.isNullOrBlank()) {
      try {
        val existing = pendingCallMemoryJson
          ?: context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).getString(KEY_PENDING_JSON, null)
        if (existing != null) {
          val obj = JSONObject(existing)
          if (obj.optString("callId", "") != expectedCallId) return
        }
      } catch (_: Throwable) {}
    }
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

  fun queuePendingDecline(context: Context, payload: JSONObject) {
    try {
      val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      prefs.edit()
        .putString(KEY_PENDING_DECLINE_JSON, payload.toString())
        .putLong(KEY_PENDING_DECLINE_TS, System.currentTimeMillis())
        .apply()
    } catch (_: Throwable) {}
  }

  fun consumePendingDecline(context: Context): String? {
    return try {
      val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      val saved = prefs.getString(KEY_PENDING_DECLINE_JSON, null)
      val ts = prefs.getLong(KEY_PENDING_DECLINE_TS, 0L)
      prefs.edit().remove(KEY_PENDING_DECLINE_JSON).remove(KEY_PENDING_DECLINE_TS).apply()
      if (saved != null && System.currentTimeMillis() - ts <= 120000L) saved else null
    } catch (_: Throwable) {
      null
    }
  }
}
`;

const INCOMING_CALL_RINGING_SERVICE_KT = `package ${PACKAGE_NAME}

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.util.Log
import androidx.core.app.ServiceCompat

/**
 * Option A: Short-lived Ringing Foreground Service started from high-priority FCM CALL wake.
 * Prevents Android 12-15 & Samsung OneUI App Freezer / Doze from pausing MediaPlayer while the
 * screen is locked. Promotes the CallStyle notification to foreground, then stops cleanly on
 * Answer / Decline / Cancel / Timeout.
 */
class IncomingCallRingingService : Service() {

  companion object {
    private val timeoutHandler = Handler(Looper.getMainLooper())
    private var timeoutRunnable: Runnable? = null

    fun start(
      context: Context,
      callId: String,
      callerId: String,
      tagId: String,
      tagName: String,
      scannerId: String,
      sessionRef: String,
      declineRef: String,
      expiresAt: Long
    ): Boolean {
      return try {
        val intent = Intent(context.applicationContext, IncomingCallRingingService::class.java).apply {
          putExtra(IncomingCallRingtoneManager.EXTRA_CALL_ID, callId)
          putExtra(IncomingCallRingtoneManager.EXTRA_CALLER_ID, callerId)
          putExtra(IncomingCallRingtoneManager.EXTRA_TAG_ID, tagId)
          putExtra(IncomingCallRingtoneManager.EXTRA_TAG_NAME, tagName)
          putExtra(IncomingCallRingtoneManager.EXTRA_SCANNER_ID, scannerId)
          putExtra(IncomingCallRingtoneManager.EXTRA_SESSION_REF, sessionRef)
          putExtra(IncomingCallRingtoneManager.EXTRA_DECLINE_REF, declineRef)
          putExtra(IncomingCallRingtoneManager.EXTRA_EXPIRES_AT, expiresAt)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          context.applicationContext.startForegroundService(intent)
        } else {
          context.applicationContext.startService(intent)
        }
        true
      } catch (t: Throwable) {
        Log.w("IncomingCall", "IncomingCallRingingService.start failed, falling back", t)
        false
      }
    }

    fun stop(context: Context) {
      timeoutRunnable?.let { timeoutHandler.removeCallbacks(it) }
      timeoutRunnable = null
      try {
        context.applicationContext.stopService(
          Intent(context.applicationContext, IncomingCallRingingService::class.java)
        )
      } catch (_: Throwable) {}
    }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val callId = intent?.getStringExtra(IncomingCallRingtoneManager.EXTRA_CALL_ID) ?: ""
    val callerId = intent?.getStringExtra(IncomingCallRingtoneManager.EXTRA_CALLER_ID) ?: ""
    val tagId = intent?.getStringExtra(IncomingCallRingtoneManager.EXTRA_TAG_ID) ?: ""
    val tagName = intent?.getStringExtra(IncomingCallRingtoneManager.EXTRA_TAG_NAME)?.takeIf { it.isNotBlank() } ?: "Vehicle Tag"
    val scannerId = intent?.getStringExtra(IncomingCallRingtoneManager.EXTRA_SCANNER_ID) ?: ""
    val sessionRef = intent?.getStringExtra(IncomingCallRingtoneManager.EXTRA_SESSION_REF) ?: ""
    val declineRef = intent?.getStringExtra(IncomingCallRingtoneManager.EXTRA_DECLINE_REF) ?: ""
    val expiresAt = intent?.getLongExtra(IncomingCallRingtoneManager.EXTRA_EXPIRES_AT, 0L) ?: 0L

    val notification = IncomingCallRingtoneManager.buildIncomingCallNotification(
      applicationContext,
      callId,
      callerId,
      tagId,
      tagName,
      scannerId,
      sessionRef,
      declineRef,
      expiresAt,
      onlyAlertOnce = false,
      forForegroundService = true
    )

    try {
      if (Build.VERSION.SDK_INT >= 34) {
        ServiceCompat.startForeground(
          this,
          IncomingCallRingtoneManager.NOTIFICATION_ID,
          notification,
          ServiceInfo.FOREGROUND_SERVICE_TYPE_SHORT_SERVICE
        )
      } else {
        startForeground(IncomingCallRingtoneManager.NOTIFICATION_ID, notification)
      }
      IncomingCallRingtoneManager.recordDiagnostic(applicationContext, callId, "FGS_STARTED", "shortService promoted")
      IncomingCallRingtoneManager.recordDiagnostic(applicationContext, callId, "NOTIFICATION_SHOWN", "fgs=true channel=" + IncomingCallRingtoneManager.CHANNEL_ID)
    } catch (t: Throwable) {
      Log.e("IncomingCall", "startForeground failed in IncomingCallRingingService", t)
      IncomingCallRingtoneManager.recordDiagnostic(applicationContext, callId, "FGS_FAILED", t.javaClass.simpleName + ":" + (t.message ?: ""))
      IncomingCallRingtoneManager.postFallbackIncomingCallNotification(
        applicationContext,
        callId,
        callerId,
        tagId,
        tagName,
        scannerId,
        sessionRef,
        declineRef,
        expiresAt
      )
      stopSelf()
      return START_NOT_STICKY
    }

    IncomingCallRingtoneManager.wakeScreen(applicationContext, 15000L)
    IncomingCallRingtoneManager.startRingingNow(applicationContext, callId)

    val remainingMs = if (expiresAt > 0L) {
      (expiresAt - System.currentTimeMillis()).coerceIn(5000L, 45000L)
    } else {
      45000L
    }
    timeoutRunnable?.let { timeoutHandler.removeCallbacks(it) }
    val stopTask = Runnable { IncomingCallRingtoneManager.stopRinging(applicationContext, callId) }
    timeoutRunnable = stopTask
    timeoutHandler.postDelayed(stopTask, remainingMs)

    return START_NOT_STICKY
  }

  override fun onTimeout(startId: Int, fgsType: Int) {
    Log.w("IncomingCall", "IncomingCallRingingService shortService onTimeout triggered")
    IncomingCallRingtoneManager.stopRinging(applicationContext)
    stopSelf()
  }

  override fun onDestroy() {
    timeoutRunnable?.let { timeoutHandler.removeCallbacks(it) }
    timeoutRunnable = null
    try {
      ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_DETACH)
    } catch (_: Throwable) {}
    super.onDestroy()
  }
}
`;

const ACTIVE_CALL_FOREGROUND_SERVICE_KT = `package ${PACKAGE_NAME}

import android.Manifest
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

/**
 * Foreground Service (foregroundServiceType="microphone") kept alive ONLY while a user-initiated
 * WebRTC voice call is active so Android 14+ does not revoke microphone capture when the screen locks.
 */
class ActiveCallForegroundService : Service() {

  companion object {
    const val EXTRA_TAG_NAME = "extra_active_call_tag_name"

    fun start(context: Context, tagName: String = "GetNotifye Call") {
      try {
        val hasMic = ContextCompat.checkSelfPermission(
          context,
          Manifest.permission.RECORD_AUDIO
        ) == PackageManager.PERMISSION_GRANTED
        if (!hasMic) return

        val intent = Intent(context.applicationContext, ActiveCallForegroundService::class.java).apply {
          putExtra(EXTRA_TAG_NAME, tagName)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          context.applicationContext.startForegroundService(intent)
        } else {
          context.applicationContext.startService(intent)
        }
      } catch (_: Throwable) {}
    }

    fun stop(context: Context) {
      try {
        val intent = Intent(context.applicationContext, ActiveCallForegroundService::class.java)
        context.applicationContext.stopService(intent)
      } catch (_: Throwable) {}
    }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val hasMic = ContextCompat.checkSelfPermission(
      this,
      Manifest.permission.RECORD_AUDIO
    ) == PackageManager.PERMISSION_GRANTED
    if (!hasMic) {
      stopSelf()
      return START_NOT_STICKY
    }

    IncomingCallRingtoneManager.ensureCallChannel(applicationContext)
    val tagName = intent?.getStringExtra(EXTRA_TAG_NAME)?.takeIf { it.isNotBlank() } ?: "GetNotifye Call"

    val openIntent = Intent(applicationContext, MainActivity::class.java).apply {
      this.flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
    }
    val piFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    } else {
      PendingIntent.FLAG_UPDATE_CURRENT
    }
    val contentPi = PendingIntent.getActivity(applicationContext, 9915, openIntent, piFlags)
    val iconId = applicationContext.resources.getIdentifier("notification_icon", "drawable", packageName)
    val smallIconRes = if (iconId != 0) iconId else applicationInfo.icon

    val notification = NotificationCompat.Builder(applicationContext, IncomingCallRingtoneManager.ACTIVE_CALL_CHANNEL_ID)
      .setSmallIcon(smallIconRes)
      .setContentTitle("Voice Call in Progress")
      .setContentText(tagName)
      .setOngoing(true)
      .setCategory(NotificationCompat.CATEGORY_CALL)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setContentIntent(contentPi)
      .build()

    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        ServiceCompat.startForeground(
          this,
          IncomingCallRingtoneManager.ACTIVE_CALL_NOTIFICATION_ID,
          notification,
          ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
        )
      } else {
        startForeground(IncomingCallRingtoneManager.ACTIVE_CALL_NOTIFICATION_ID, notification)
      }
    } catch (_: Throwable) {
      stopSelf()
    }

    return START_NOT_STICKY
  }

  override fun onDestroy() {
    try {
      ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    } catch (_: Throwable) {}
    super.onDestroy()
  }
}
`;

function buildIncomingCallActionReceiverKt(apiBaseUrl) {
  return `package ${PACKAGE_NAME}

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import org.json.JSONObject
import java.io.OutputStreamWriter
import java.net.URL
import javax.net.ssl.HttpsURLConnection

class IncomingCallActionReceiver : BroadcastReceiver() {
  companion object {
    // Fixed build-time HTTPS endpoint from EAS profile env (never http, never read from Intent extras or user input)
    private const val DECLINE_ENDPOINT = "${apiBaseUrl}/calls/decline-by-ref"
  }

  override fun onReceive(context: Context, intent: Intent?) {
    val action = intent?.action ?: return
    val callId = intent.getStringExtra(IncomingCallRingtoneManager.EXTRA_CALL_ID) ?: ""
    val callerId = intent.getStringExtra(IncomingCallRingtoneManager.EXTRA_CALLER_ID) ?: ""
    val declineRef = intent.getStringExtra(IncomingCallRingtoneManager.EXTRA_DECLINE_REF) ?: ""

    if (action == IncomingCallRingtoneManager.ACTION_DECLINE_CALL || action == IncomingCallRingtoneManager.ACTION_DISMISS_CALL) {
      IncomingCallRingtoneManager.stopRinging(context, callId)
      IncomingCallRingtoneManager.clearPendingCall(context, callId)

      if (action == IncomingCallRingtoneManager.ACTION_DECLINE_CALL && (callId.isNotEmpty() || callerId.isNotEmpty())) {
        val payload = JSONObject().apply {
          put("callId", callId)
          put("callerId", callerId)
          put("action", "DECLINE")
        }
        // Emit immediately if JS is alive
        CallAudioRouterModule.emitNativeCallEvent(payload.toString())

        // Condition 5: Headless Decline when app is killed using single-use short-TTL declineRef (ZERO JWT stored natively)
        if (callId.isNotEmpty() && declineRef.isNotEmpty()) {
          val pendingResult = goAsync()
          val appCtx = context.applicationContext
          Thread {
            var delivered = false
            var conn: HttpsURLConnection? = null
            try {
              val url = URL(DECLINE_ENDPOINT)
              if (!url.protocol.equals("https", ignoreCase = true)) {
                throw SecurityException("Refusing non-HTTPS decline endpoint")
              }
              conn = (url.openConnection() as HttpsURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 4000
                readTimeout = 4000
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
              }
              val body = JSONObject().apply {
                put("callId", callId)
                put("declineRef", declineRef)
              }.toString()
              OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { writer ->
                writer.write(body)
                writer.flush()
              }
              val code = conn.responseCode
              delivered = code in 200..299
            } catch (_: Throwable) {
              delivered = false
            } finally {
              try { conn?.disconnect() } catch (_: Throwable) {}
              if (!delivered) {
                IncomingCallRingtoneManager.queuePendingDecline(appCtx, payload)
              }
              try { pendingResult.finish() } catch (_: Throwable) {}
            }
          }.start()
        } else {
          // Legacy Expo payload (no declineRef): queue for sync on next app open if JS wasn't running
          IncomingCallRingtoneManager.queuePendingDecline(context.applicationContext, payload)
        }
      }
    }
  }
}
`;
}

const INCOMING_CALL_MESSAGING_SERVICE_KT = `package ${PACKAGE_NAME}

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.service.ExpoFirebaseMessagingService
import org.json.JSONObject

class IncomingCallMessagingService : ExpoFirebaseMessagingService() {

  private fun extractCallPayload(remoteMessage: RemoteMessage): JSONObject? {
    val data = remoteMessage.data
    if (data.isEmpty()) return null

    // 1. Legacy Expo Push format: custom data object serialized inside data["body"]
    val bodyStr = data["body"]
    if (!bodyStr.isNullOrBlank() && bodyStr.trim().startsWith("{")) {
      try {
        val obj = JSONObject(bodyStr)
        if (obj.has("type")) return obj
      } catch (_: Throwable) {}
    }

    // 2. Direct FCM HTTP v1 data-only format: flat string keys
    if (data.containsKey("type")) {
      val obj = JSONObject()
      for ((k, v) in data) {
        obj.put(k, v)
      }
      return obj
    }
    return null
  }

  private fun parseLongSafe(obj: JSONObject?, key: String): Long {
    if (obj == null || !obj.has(key)) return 0L
    val raw = obj.opt(key) ?: return 0L
    return when (raw) {
      is Number -> raw.toLong()
      is String -> raw.trim().toLongOrNull() ?: 0L
      else -> 0L
    }
  }

  override fun onMessageReceived(remoteMessage: RemoteMessage) {
    try {
      val payload = extractCallPayload(remoteMessage)
      val msgType = payload?.optString("type", "") ?: ""

      if (msgType == "CALL") {
        val callId = payload?.optString("callId", "") ?: ""
        val callerId = payload?.optString("callerId", "") ?: ""
        val tagId = payload?.optString("tagId", "") ?: ""
        val tagName = payload?.optString("tagName", "Vehicle Tag")?.takeIf { it.isNotBlank() } ?: "Vehicle Tag"
        val scannerId = payload?.optString("scannerId", "") ?: ""
        val sessionRef = payload?.optString("sessionRef", "") ?: ""
        val declineRef = payload?.optString("declineRef", "") ?: ""
        val expiresAt = parseLongSafe(payload, "expiresAt")

        IncomingCallRingtoneManager.recordDiagnostic(
          applicationContext,
          callId,
          "PUSH_RECEIVED",
          "priority=" + remoteMessage.priority + " origPriority=" + remoteMessage.originalPriority + " ttl=" + (if (expiresAt > 0L) (expiresAt - System.currentTimeMillis()).toString() + "ms" else "none")
        )

        // Guard 1: Reject expired call pushes (never ring for stale calls)
        if (expiresAt > 0L && System.currentTimeMillis() > expiresAt) {
          IncomingCallRingtoneManager.recordDiagnostic(applicationContext, callId, "EXPIRED_DROPPED", "expired_before_arrival")
          return
        }

        // Guard 2: Skip ONLY if the lock-screen notification / foreground ringing service was ALREADY posted for this callId.
        // Never skip just because JS started ringing on a live socket while the phone was locked.
        if (callId.isNotEmpty() && IncomingCallRingtoneManager.hasPostedNotificationForCall(callId)) {
          IncomingCallRingtoneManager.recordDiagnostic(applicationContext, callId, "DEDUPED_SKIPPED", "already_posted")
          return
        }

        IncomingCallRingtoneManager.ensureCallChannel(applicationContext)
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
        val pm = getSystemService(Context.POWER_SERVICE) as? android.os.PowerManager
        val canUseFsi = Build.VERSION.SDK_INT < 34 || (nm?.canUseFullScreenIntent() == true)
        val notificationsEnabled = androidx.core.app.NotificationManagerCompat.from(applicationContext).areNotificationsEnabled()
        val channelAudible = IncomingCallRingtoneManager.isChannelAudible(applicationContext)
        val batteryIgnored = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) (pm?.isIgnoringBatteryOptimizations(applicationContext.packageName) ?: false) else true
        val dozeIdle = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) (pm?.isDeviceIdleMode ?: false) else false
        IncomingCallRingtoneManager.recordDiagnostic(
          applicationContext,
          callId,
          "HANDLER_FIRED",
          "notif=" + notificationsEnabled + " fsi=" + canUseFsi + " chAudible=" + channelAudible + " batUnrestricted=" + batteryIgnored + " doze=" + dozeIdle
        )

        // 1. Acquire CPU wake lock & wake screen immediately so Android Doze cannot stall ringtone or service startup
        IncomingCallRingtoneManager.acquireRingCpuWakeLock(applicationContext, 50000L)
        IncomingCallRingtoneManager.wakeScreen(applicationContext, 15000L)
        IncomingCallRingtoneManager.markNotificationPosted(callId)
        val nativePayload = JSONObject().apply {
          put("callId", callId)
          if (callerId.isNotEmpty()) put("callerId", callerId)
          if (tagId.isNotEmpty()) put("tagId", tagId)
          put("tagName", tagName)
          if (scannerId.isNotEmpty()) put("scannerId", scannerId)
          if (sessionRef.isNotEmpty()) put("sessionRef", sessionRef)
          if (expiresAt > 0L) put("expiresAt", expiresAt)
          put("action", "RING")
        }
        IncomingCallRingtoneManager.setPendingCall(applicationContext, nativePayload)

        // 2. Start short-lived ForegroundService FIRST so CallStyle is always posted via startForeground()
        // (Android 14+ throws IllegalArgumentException if CallStyle is posted via nm.notify() without FGS or FSI).
        // If startForegroundService fails, post a safe non-CallStyle fallback notification and ring directly.
        val fgsStarted = IncomingCallRingingService.start(
          applicationContext,
          callId,
          callerId,
          tagId,
          tagName,
          scannerId,
          sessionRef,
          declineRef,
          expiresAt
        )
        if (!fgsStarted) {
          IncomingCallRingtoneManager.postFallbackIncomingCallNotification(
            applicationContext,
            callId,
            callerId,
            tagId,
            tagName,
            scannerId,
            sessionRef,
            declineRef,
            expiresAt
          )
        }

        // 4. Notify running JS immediately if app process is active
        CallAudioRouterModule.emitNativeCallEvent(nativePayload.toString())
        return
      }

      if (msgType == "CALL_ENDED" || msgType == "CALL_CANCELLED") {
        val callId = payload?.optString("callId", "") ?: ""
        val tagName = payload?.optString("tagName", "Vehicle Tag")?.takeIf { it.isNotBlank() } ?: "Vehicle Tag"
        val hadUnansweredAlert =
          (callId.isNotBlank() && IncomingCallRingtoneManager.hasPostedNotificationForCall(callId)) ||
          IncomingCallRingtoneManager.hasPendingCall(applicationContext, callId)
        val wasAnswered = IncomingCallRingtoneManager.wasCallAnswered(callId)
        IncomingCallRingtoneManager.stopRinging(applicationContext, callId)
        IncomingCallRingtoneManager.clearPendingCall(applicationContext, callId)
        IncomingCallRingtoneManager.recordDiagnostic(applicationContext, callId, "CALL_ENDED_STOP", msgType)
        if (hadUnansweredAlert && !wasAnswered) {
          IncomingCallRingtoneManager.showMissedCallNotification(applicationContext, callId, tagName)
        }
        val endPayload = JSONObject().apply {
          put("callId", callId)
          put("action", "ENDED")
        }
        CallAudioRouterModule.emitNativeCallEvent(endPayload.toString())
        return
      }

      if (msgType == "MISSED_CALL") {
        val callId = payload?.optString("callId", "") ?: ""
        val tagName = payload?.optString("tagName", "Vehicle Tag")?.takeIf { it.isNotBlank() } ?: "Vehicle Tag"
        IncomingCallRingtoneManager.stopRinging(applicationContext, callId)
        IncomingCallRingtoneManager.clearPendingCall(applicationContext, callId)
        IncomingCallRingtoneManager.showMissedCallNotification(applicationContext, callId, tagName)

        val endPayload = JSONObject().apply {
          put("callId", callId)
          put("action", "ENDED")
        }
        CallAudioRouterModule.emitNativeCallEvent(endPayload.toString())
        return
      }
    } catch (t: Throwable) {
      Log.e("IncomingCall", "Error handling incoming call push", t)
    }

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
import com.facebook.react.bridge.Arguments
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
    IncomingCallRingtoneManager.ensureCallChannel(reactContext.applicationContext)
  }

  private val appContext: Context = reactContext.applicationContext
  private val mainHandler = Handler(Looper.getMainLooper())
  private val mainExecutor = Executor { runnable -> mainHandler.post(runnable) }

  @Volatile private var inCallActive: Boolean = false
  @Volatile private var desiredSpeakerOn: Boolean = false

  private var focusRequestObj: Any? = null
  private var wakeLock: PowerManager.WakeLock? = null
  private var wifiLock: WifiManager.WifiLock? = null

  private val focusChangeListener = AudioManager.OnAudioFocusChangeListener {
    // Keep call audio mode intact across transient focus changes
  }

  private val reinforceToken = Any()

  override fun getName(): String = NAME

  @ReactMethod
  fun getCallRingtonePreference(promise: Promise) {
    promise.resolve(IncomingCallRingtoneManager.getRingtoneMode(appContext))
  }

  @ReactMethod
  fun setCallRingtonePreference(mode: String, promise: Promise) {
    promise.resolve(IncomingCallRingtoneManager.setRingtoneMode(appContext, mode))
  }

  @ReactMethod
  fun startIncomingRingtone(callId: String, promise: Promise) {
    try {
      IncomingCallRingtoneManager.startRinging(appContext, callId)
      promise.resolve(true)
    } catch (_: Throwable) {
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun ensureChannels(promise: Promise) {
    try {
      IncomingCallRingtoneManager.ensureCallChannel(appContext)
      promise.resolve(true)
    } catch (_: Throwable) {
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun getCallDiagnostics(promise: Promise) {
    try {
      promise.resolve(IncomingCallRingtoneManager.getDiagnosticsSnapshot(appContext))
    } catch (_: Throwable) {
      promise.resolve("{}")
    }
  }

  @ReactMethod
  fun clearCallDiagnostics(promise: Promise) {
    try {
      IncomingCallRingtoneManager.clearDiagnostics(appContext)
      promise.resolve(true)
    } catch (_: Throwable) {
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun recordCallDiagnostic(callId: String, stage: String, detail: String, promise: Promise) {
    try {
      IncomingCallRingtoneManager.recordDiagnostic(appContext, callId, stage, detail)
      promise.resolve(true)
    } catch (_: Throwable) {
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun isNativeRinging(promise: Promise) {
    promise.resolve(IncomingCallRingtoneManager.isRinging())
  }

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
  fun consumePendingDecline(promise: Promise) {
    try {
      val pending = IncomingCallRingtoneManager.consumePendingDecline(appContext)
      promise.resolve(pending)
    } catch (_: Throwable) {
      promise.resolve(null)
    }
  }

  @ReactMethod
  fun getDeviceBrandInfo(promise: Promise) {
    try {
      val map = Arguments.createMap().apply {
        putString("manufacturer", Build.MANUFACTURER ?: "")
        putString("brand", Build.BRAND ?: "")
        putString("model", Build.MODEL ?: "")
        putInt("apiLevel", Build.VERSION.SDK_INT)
      }
      promise.resolve(map)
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
        // Keep active call microphone alive across screen lock on Android 14+
        ActiveCallForegroundService.start(appContext, "GetNotifye Voice Call")
        val am = getAudioManager()
        if (am != null) {
          try { am.isMicrophoneMute = false } catch (_: Throwable) {}
          requestCallFocus(am)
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
  fun setMicrophoneMute(muted: Boolean, promise: Promise) {
    mainHandler.post {
      try {
        val am = getAudioManager()
        if (am != null) {
          am.isMicrophoneMute = muted
        }
        promise.resolve(true)
      } catch (_: Throwable) {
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
        if (inCallActive) {
          scheduleReinforcement()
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
          if (pm != null && pm.isIgnoringBatteryOptimizations(appContext.packageName)) {
            promise.resolve(false)
            return@post
          }
          // Play-policy-safe: open the system Battery Optimization list screen (no restricted REQUEST_IGNORE_BATTERY_OPTIMIZATIONS permission needed)
          val listIntent = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          }
          appContext.startActivity(listIntent)
          promise.resolve(true)
          return@post
        }
        promise.resolve(false)
      } catch (_: Throwable) {
        try {
          val detailsIntent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
            data = Uri.parse("package:" + appContext.packageName)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          }
          appContext.startActivity(detailsIntent)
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
          Intent().setComponent(android.content.ComponentName("com.oplus.safecenter", "com.oplus.safecenter.startupapp.StartupAppListActivity")),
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
    mainHandler.removeCallbacksAndMessages(reinforceToken)
    val delays = longArrayOf(250L, 750L, 1500L)
    val now = SystemClock.uptimeMillis()
    for (d in delays) {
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
        now + d
      )
    }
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
    ActiveCallForegroundService.stop(appContext)
    val am = getAudioManager()
    if (am != null) {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        Api31Helper.clearRoute(am)
      }
      try {
        am.isMicrophoneMute = false
      } catch (_: Throwable) {}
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
          if (speaker != null && am.communicationDevice?.id != speaker.id) {
            try { am.clearCommunicationDevice() } catch (_: Throwable) {}
            am.setCommunicationDevice(speaker)
          }
        } else {
          val headset = devices.firstOrNull {
            it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO ||
            it.type == AudioDeviceInfo.TYPE_WIRED_HEADSET ||
            it.type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES ||
            it.type == AudioDeviceInfo.TYPE_BLE_HEADSET
          }
          val target = headset ?: devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE }
          if (target != null) {
            if (am.communicationDevice?.id != target.id) {
              try { am.clearCommunicationDevice() } catch (_: Throwable) {}
              am.setCommunicationDevice(target)
            }
          } else {
            am.clearCommunicationDevice()
          }
        }
      } catch (_: Throwable) {}
    }

    fun clearRoute(am: AudioManager) {
      try {
        am.clearCommunicationDevice()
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

// Aligned strictly with declared services & Play Console policies:
// - Removed unused FOREGROUND_SERVICE_PHONE_CALL & FOREGROUND_SERVICE_MEDIA_PLAYBACK
// - Removed Play-restricted REQUEST_IGNORE_BATTERY_OPTIMIZATIONS (uses ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS instead)
const REQUIRED_PERMISSIONS = [
  'android.permission.WAKE_LOCK',
  'android.permission.ACCESS_WIFI_STATE',
  'android.permission.MODIFY_AUDIO_SETTINGS',
  'android.permission.USE_FULL_SCREEN_INTENT',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_MICROPHONE',
  'android.permission.VIBRATE',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.RECEIVE_BOOT_COMPLETED',
];

const DISALLOWED_PERMISSIONS = new Set([
  'android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
  'android.permission.FOREGROUND_SERVICE_PHONE_CALL',
  'android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK',
]);

function withCallAudioRouter(config) {
  config = withAndroidManifest(config, (mod) => {
    const manifest = mod.modResults.manifest;
    if (!manifest['uses-permission']) {
      manifest['uses-permission'] = [];
    }
    manifest['uses-permission'] = manifest['uses-permission'].filter(
      (item) => !DISALLOWED_PERMISSIONS.has(item.$?.['android:name'])
    );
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

      if (!Array.isArray(app.service)) {
        app.service = [];
      }

      // Single high-priority FirebaseMessagingService subclass (Rule B: never add a second MESSAGING_EVENT service)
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

      // Option A: Declare IncomingCallRingingService (foregroundServiceType="shortService") for lock-screen ringing reliability
      const hasRingingFgs = app.service.some(
        (svc) => svc.$?.['android:name'] === '.IncomingCallRingingService'
      );
      if (!hasRingingFgs) {
        app.service.push({
          $: {
            'android:name': '.IncomingCallRingingService',
            'android:exported': 'false',
            'android:foregroundServiceType': 'shortService',
          },
        });
      }

      // Condition 3: Declare ActiveCallForegroundService (foregroundServiceType="microphone") to match FOREGROUND_SERVICE_MICROPHONE
      const hasActiveCallFgs = app.service.some(
        (s) => s.$?.['android:name'] === '.ActiveCallForegroundService'
      );
      if (!hasActiveCallFgs) {
        app.service.push({
          $: {
            'android:name': '.ActiveCallForegroundService',
            'android:exported': 'false',
            'android:foregroundServiceType': 'microphone',
          },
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
        path.join(targetDir, 'ActiveCallForegroundService.kt'),
        ACTIVE_CALL_FOREGROUND_SERVICE_KT,
        'utf8'
      );
      fs.writeFileSync(
        path.join(targetDir, 'IncomingCallRingingService.kt'),
        INCOMING_CALL_RINGING_SERVICE_KT,
        'utf8'
      );
      const apiBaseUrl = resolveBuildApiBaseUrl(process.env);
      fs.writeFileSync(
        path.join(targetDir, 'IncomingCallActionReceiver.kt'),
        buildIncomingCallActionReceiverKt(apiBaseUrl),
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

      // Copy ringtone.wav into res/raw/ringtone.wav for native Android ringtone playback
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
          'import android.app.KeyguardManager\nimport android.content.Context\nimport android.content.Intent\nimport android.os.Build\nimport android.view.WindowManager\nimport org.json.JSONObject'
        );
      } else if (!contents.includes('import org.json.JSONObject')) {
        contents = contents.replace(
          'import android.content.Intent',
          'import android.app.KeyguardManager\nimport android.content.Context\nimport android.content.Intent\nimport android.view.WindowManager\nimport org.json.JSONObject'
        );
      } else if (!contents.includes('import android.content.Context')) {
        contents = contents.replace(
          'import android.content.Intent',
          'import android.content.Context\nimport android.content.Intent'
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
    val expiresAt = intent.getLongExtra(IncomingCallRingtoneManager.EXTRA_EXPIRES_AT, 0L)
    if (expiresAt > 0L && System.currentTimeMillis() > expiresAt) {
      IncomingCallRingtoneManager.stopRinging(applicationContext, callId)
      IncomingCallRingtoneManager.clearPendingCall(applicationContext, callId)
      return
    }
    val action = intent.getStringExtra(IncomingCallRingtoneManager.EXTRA_CALL_ACTION) ?: "RING"
    IncomingCallRingtoneManager.recordDiagnostic(applicationContext, callId, "FULLSCREEN_ACTIVITY_LAUNCHED", "action=" + action)
    if (action == "ANSWER") {
      IncomingCallRingtoneManager.markCallAnswered(callId)
      IncomingCallRingtoneManager.stopRinging(applicationContext, callId)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        try {
          val km = getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
          if (km?.isKeyguardLocked == true) {
            km.requestDismissKeyguard(this, null)
          }
        } catch (_: Throwable) {}
      }
    } else if (action == "DECLINE") {
      IncomingCallRingtoneManager.stopRinging(applicationContext, callId)
    }
    val payload = JSONObject().apply {
      put("callId", callId)
      put("callerId", intent.getStringExtra(IncomingCallRingtoneManager.EXTRA_CALLER_ID) ?: "")
      put("tagId", intent.getStringExtra(IncomingCallRingtoneManager.EXTRA_TAG_ID) ?: "")
      put("tagName", intent.getStringExtra(IncomingCallRingtoneManager.EXTRA_TAG_NAME) ?: "Vehicle Tag")
      put("scannerId", intent.getStringExtra(IncomingCallRingtoneManager.EXTRA_SCANNER_ID) ?: "")
      put("sessionRef", intent.getStringExtra(IncomingCallRingtoneManager.EXTRA_SESSION_REF) ?: "")
      if (expiresAt > 0L) put("expiresAt", expiresAt)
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

withCallAudioRouter.resolveBuildApiBaseUrl = resolveBuildApiBaseUrl;
module.exports = withCallAudioRouter;
