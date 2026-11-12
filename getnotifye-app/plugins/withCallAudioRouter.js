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
        if (inCallActive) {
          scheduleShortReinforcement()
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
        if (inCallActive) {
          val am = getAudioManager()
          if (am != null) {
            applyRoutingInternal(am, desiredSpeakerOn)
          }
          scheduleReinforcement()
        }
        promise.resolve(true)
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
  }

  private fun scheduleReinforcement() {
    mainHandler.removeCallbacksAndMessages(reinforceToken)
    val delays = longArrayOf(150L, 450L, 1000L)
    for (delayMs in delays) {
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
        SystemClock.uptimeMillis() + delayMs
      )
    }
  }

  private fun scheduleShortReinforcement() {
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
      SystemClock.uptimeMillis() + 180L
    )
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
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return
    if (commListenerObj != null) return
    commListenerObj = Api31Helper.registerListener(am, mainExecutor) { device ->
      if (!inCallActive || device == null) return@registerListener
      val wrongRouteForEarpiece = !desiredSpeakerOn && device.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER
      val wrongRouteForSpeaker = desiredSpeakerOn && device.type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE
      if (wrongRouteForEarpiece || wrongRouteForSpeaker) {
        val targetSpeaker = desiredSpeakerOn
        val now = SystemClock.elapsedRealtime()
        if (now - lastEnforceMs >= 80L) {
          lastEnforceMs = now
          mainHandler.post {
            if (inCallActive && desiredSpeakerOn == targetSpeaker) {
              val manager = getAudioManager()
              if (manager != null) {
                applyRoutingInternal(manager, targetSpeaker)
              }
            }
          }
        }
      }
    }
  }

  private fun unregisterCommListener(am: AudioManager) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return
    val listener = commListenerObj ?: return
    Api31Helper.unregisterListener(am, listener)
    commListenerObj = null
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
        val chosen: AudioDeviceInfo? = if (speakerOn) {
          devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
        } else {
          devices.firstOrNull {
            it.type == AudioDeviceInfo.TYPE_BLE_HEADSET ||
              it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO ||
              it.type == AudioDeviceInfo.TYPE_USB_HEADSET ||
              it.type == AudioDeviceInfo.TYPE_WIRED_HEADSET ||
              it.type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES
          } ?: devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE }
        }

        if (chosen != null) {
          am.setCommunicationDevice(chosen)
        } else if (!speakerOn) {
          am.clearCommunicationDevice()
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
