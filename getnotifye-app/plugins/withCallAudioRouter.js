const fs = require('fs');
const path = require('path');
const {
  withAndroidManifest,
  withDangerousMod,
  withMainApplication,
} = require('expo/config-plugins');

const PACKAGE_NAME = 'com.getnotifye.app';

const CALL_AUDIO_MODULE_KT = `package ${PACKAGE_NAME}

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
import java.util.concurrent.Executor

class CallAudioRouterModule(
  private val reactContext: ReactApplicationContext
) : ReactContextBaseJavaModule(reactContext) {

  companion object {
    const val NAME = "CallAudioRouter"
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
  fun startCallAudio(speakerOn: Boolean, promise: Promise) {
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
        val pm = appContext.getSystemService(Context.POWER_SERVICE) as? PowerManager
        if (pm != null) {
          @Suppress("DEPRECATION")
          val wake = pm.newWakeLock(
            PowerManager.ACQUIRE_CAUSES_WAKEUP or PowerManager.SCREEN_BRIGHT_WAKE_LOCK or PowerManager.ON_AFTER_RELEASE,
            "GetNotifye:CallWakeScreen"
          )
          wake.acquire(10000) // 10 seconds to allow user to see and interact with incoming call
        }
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
    if (app && Array.isArray(app.activity)) {
      const mainActivity = app.activity.find((a) => a.$?.['android:name'] === '.MainActivity');
      if (mainActivity && mainActivity.$) {
        mainActivity.$['android:showWhenLocked'] = 'true';
        mainActivity.$['android:turnScreenOn'] = 'true';
        mainActivity.$['android:showForAllUsers'] = 'true';
      }
    }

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

  return config;
}

module.exports = withCallAudioRouter;
