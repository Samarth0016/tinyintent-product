package expo.modules.tinyintentactions

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.media.AudioManager
import android.net.Uri
import android.provider.AlarmClock
import android.provider.CalendarContract
import android.provider.ContactsContract
import android.speech.tts.TextToSpeech
import android.view.WindowManager
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

// Ported from the research app (tinyintent/app/modules/tinyintent-actions, proven on the Galaxy A32).
// Added: keepScreenOn, so evals and benches don't drop to the little cores when the screen times out.
class TinyIntentActionsModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw IllegalStateException("React context unavailable")

  private fun start(intent: Intent) {
    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    context.startActivity(intent)
  }

  private fun filesBase(): File = context.getExternalFilesDir(null) ?: context.filesDir

  override fun definition() = ModuleDefinition {
    Name("TinyIntentActions")

    Function("externalFilesDir") { filesBase().absolutePath }

    Function("setTimer") { seconds: Int, label: String?, skipUi: Boolean ->
      start(Intent(AlarmClock.ACTION_SET_TIMER).apply {
        putExtra(AlarmClock.EXTRA_LENGTH, seconds)
        putExtra(AlarmClock.EXTRA_SKIP_UI, skipUi)
        if (!label.isNullOrBlank()) putExtra(AlarmClock.EXTRA_MESSAGE, label)
      })
    }

    // days use java.util.Calendar constants: SUNDAY=1 .. SATURDAY=7
    Function("setAlarm") { hour: Int, minute: Int, label: String?, days: List<Int>?, skipUi: Boolean ->
      start(Intent(AlarmClock.ACTION_SET_ALARM).apply {
        putExtra(AlarmClock.EXTRA_HOUR, hour)
        putExtra(AlarmClock.EXTRA_MINUTES, minute)
        putExtra(AlarmClock.EXTRA_SKIP_UI, skipUi)
        if (!label.isNullOrBlank()) putExtra(AlarmClock.EXTRA_MESSAGE, label)
        if (!days.isNullOrEmpty()) putExtra(AlarmClock.EXTRA_DAYS, ArrayList(days))
      })
    }

    Function("insertCalendarEvent") { title: String, beginMs: Double, allDay: Boolean ->
      start(Intent(Intent.ACTION_INSERT).apply {
        data = CalendarContract.Events.CONTENT_URI
        putExtra(CalendarContract.Events.TITLE, title)
        putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, beginMs.toLong())
        putExtra(CalendarContract.EXTRA_EVENT_END_TIME, beginMs.toLong() + 15 * 60 * 1000)
        putExtra(CalendarContract.EXTRA_EVENT_ALL_DAY, allDay)
      })
    }

    Function("setTorch") { on: Boolean ->
      val cm = context.getSystemService(Context.CAMERA_SERVICE) as CameraManager
      val id = cm.cameraIdList.firstOrNull {
        cm.getCameraCharacteristics(it).get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true
      } ?: throw IllegalStateException("No camera with a flash")
      cm.setTorchMode(id, on)
    }

    // Returns the launched app's label, or null if nothing matched.
    Function("launchApp") { name: String ->
      val pm = context.packageManager
      val q = name.trim().lowercase()
      val apps = pm.queryIntentActivities(
        Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0
      ).map { it.loadLabel(pm).toString() to it.activityInfo.packageName }
      val match = apps.firstOrNull { it.first.lowercase() == q }
        ?: apps.firstOrNull { it.first.lowercase().startsWith(q) }
        ?: apps.firstOrNull { it.first.lowercase().contains(q) }
        ?: apps.firstOrNull { it.second.lowercase().contains(q.replace(" ", "")) }
        ?: return@Function null
      start(pm.getLaunchIntentForPackage(match.second) ?: return@Function null)
      match.first
    }

    Function("setVolume") { action: String, level: Int ->
      val am = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
      val s = AudioManager.STREAM_MUSIC
      val flags = AudioManager.FLAG_SHOW_UI
      when (action) {
        "up" -> repeat(2) { am.adjustStreamVolume(s, AudioManager.ADJUST_RAISE, flags) }
        "down" -> repeat(2) { am.adjustStreamVolume(s, AudioManager.ADJUST_LOWER, flags) }
        "mute" -> am.adjustStreamVolume(s, AudioManager.ADJUST_MUTE, flags)
        "unmute" -> am.adjustStreamVolume(s, AudioManager.ADJUST_UNMUTE, flags)
        "set" -> am.setStreamVolume(s, Math.round(level.coerceIn(0, 100) / 100f * am.getStreamMaxVolume(s)), flags)
        else -> throw IllegalArgumentException("Unknown volume action $action")
      }
      Math.round(am.getStreamVolume(s) * 100f / am.getStreamMaxVolume(s))
    }

    // Open a URL in a specific app when installed (e.g. Maps, YouTube), otherwise let Android pick.
    Function("openUrl") { url: String, packageName: String? ->
      val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
      if (packageName != null) {
        try {
          start(Intent(intent).setPackage(packageName))
          return@Function packageName
        } catch (_: ActivityNotFoundException) {
        }
      }
      start(intent)
      null
    }

    Function("openSettings") { action: String ->
      start(Intent(action))
    }

    // Every contact with a phone number, as (name, number). Matching is plain code in JS (FR-25); needs READ_CONTACTS.
    AsyncFunction("allContacts") {
      val cols = arrayOf(
        ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
        ContactsContract.CommonDataKinds.Phone.NUMBER
      )
      val rows = mutableListOf<Map<String, String>>()
      context.contentResolver.query(ContactsContract.CommonDataKinds.Phone.CONTENT_URI, cols, null, null, null)?.use { c ->
        while (c.moveToNext()) {
          val name = c.getString(0) ?: continue
          val number = c.getString(1) ?: continue
          rows += mapOf("name" to name, "number" to number)
        }
      }
      rows
    }

    // Writes (or appends) a UTF-8 file under the app's external files dir; returns the absolute path.
    Function("writeFile") { relativePath: String, content: String, append: Boolean ->
      val f = File(filesBase(), relativePath)
      f.parentFile?.mkdirs()
      if (append) f.appendText(content) else f.writeText(content)
      f.absolutePath
    }

    // Reads a UTF-8 file under the app's files dir; null if it doesn't exist.
    Function("readFile") { relativePath: String ->
      val f = File(filesBase(), relativePath)
      if (f.exists()) f.readText() else null
    }

    Function("listFiles") { relativeDir: String ->
      File(filesBase(), relativeDir).listFiles()?.map { mapOf("name" to it.name, "size" to it.length().toDouble()) } ?: emptyList()
    }

    // FR-10: true when the package can't open network sockets at all (no INTERNET permission), so audio it handles
    // stays on the phone by construction. Used to vet a speech recognizer before addressing it by package.
    Function("lacksInternet") { pkg: String ->
      context.packageManager.checkPermission(android.Manifest.permission.INTERNET, pkg) !=
        android.content.pm.PackageManager.PERMISSION_GRANTED
    }

    // FR-24: voices of the default TTS engine that are installed and need no network, as Android itself reports them.
    // Spoken answers carry command details (contact names, reminder text), so only these voices may speak them.
    AsyncFunction("offlineVoices") { promise: Promise ->
      var tts: TextToSpeech? = null
      tts = TextToSpeech(context) { status ->
        val voices = if (status == TextToSpeech.SUCCESS) tts?.voices.orEmpty() else emptySet()
        val out = voices
          .filter { !it.isNetworkConnectionRequired && !it.features.contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED) }
          .map { mapOf("id" to it.name, "lang" to it.locale.toLanguageTag()) }
        tts?.shutdown()
        promise.resolve(out)
      }
    }

    Function("cpuCount") { Runtime.getRuntime().availableProcessors() }

    Function("keepScreenOn") { on: Boolean ->
      val activity = appContext.currentActivity ?: return@Function
      activity.runOnUiThread {
        if (on) activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        else activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
      }
    }
  }
}
