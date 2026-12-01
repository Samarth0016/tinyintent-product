package expo.modules.tinyintentactions

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.media.AudioManager
import android.net.Uri
import android.provider.AlarmClock
import android.provider.CalendarContract
import android.provider.CalendarContract.Calendars
import android.provider.CalendarContract.Events
import android.provider.CalendarContract.Reminders
import android.provider.ContactsContract
import android.speech.tts.TextToSpeech
import android.view.WindowManager
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.security.MessageDigest
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import java.util.Calendar
import java.util.TimeZone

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

  private fun granted(permission: String) = context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

  // A visible calendar the app may write to, the primary one first. null = no calendar account on this phone.
  private fun defaultCalendarId(): Long? {
    val where = "${Calendars.VISIBLE} = 1 AND ${Calendars.CALENDAR_ACCESS_LEVEL} >= ${Calendars.CAL_ACCESS_CONTRIBUTOR}"
    // Some vendor calendar providers lack IS_PRIMARY; retry without the ordering rather than fail.
    for (order in listOf("${Calendars.IS_PRIMARY} DESC", null)) {
      try {
        context.contentResolver.query(Calendars.CONTENT_URI, arrayOf(Calendars._ID), where, null, order)?.use { c ->
          return if (c.moveToFirst()) c.getLong(0) else null
        }
      } catch (_: IllegalArgumentException) {
      } catch (_: android.database.sqlite.SQLiteException) {
      }
    }
    return null
  }

  override fun definition() = ModuleDefinition {
    Name("TinyIntentActions")

    Function("externalFilesDir") { filesBase().absolutePath }

    // Plan 1.1: true when the installed APK is signed with the Android debug key, i.e. built on the PC (the A32
    // research phone). An APK installed from Play carries Google's app signing key, so this is false there.
    Function("debugSigned") {
      val info = context.packageManager.getPackageInfo(context.packageName, PackageManager.GET_SIGNING_CERTIFICATES)
      val signers = info.signingInfo?.apkContentsSigners ?: return@Function false
      val x509 = CertificateFactory.getInstance("X.509")
      signers.any { sig ->
        val cert = x509.generateCertificate(sig.toByteArray().inputStream()) as X509Certificate
        cert.subjectX500Principal.name.contains("CN=Android Debug")
      }
    }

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

    // Plan 8.8: Undo on the alarm card. Asks the Clock app to dismiss the alarm at that time (24-hour). False when no
    // Clock app handles it; Clocks may also show their own screen or refuse an alarm that isn't due soon.
    Function("dismissAlarm") { hour: Int, minute: Int ->
      try {
        start(Intent(AlarmClock.ACTION_DISMISS_ALARM).apply {
          putExtra(AlarmClock.EXTRA_ALARM_SEARCH_MODE, AlarmClock.ALARM_SEARCH_MODE_TIME)
          putExtra(AlarmClock.EXTRA_HOUR, hour)
          putExtra(AlarmClock.EXTRA_MINUTES, minute)
        })
        true
      } catch (_: ActivityNotFoundException) {
        false
      }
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

    // Plan 8.2: saves the event without opening the calendar, with a notification when it starts.
    // Returns the event id, or null (no permission, or no calendar account); JS then falls back to insertCalendarEvent.
    Function("insertEventDirect") { title: String, beginMs: Double, allDay: Boolean ->
      if (!granted(Manifest.permission.READ_CALENDAR) || !granted(Manifest.permission.WRITE_CALENDAR)) return@Function null
      val calendarId = defaultCalendarId() ?: return@Function null
      val begin = beginMs.toLong()
      val values = ContentValues().apply {
        put(Events.CALENDAR_ID, calendarId)
        put(Events.TITLE, title)
        put(Events.HAS_ALARM, 1)
        if (allDay) {
          // Android stores all-day events at UTC midnight in the UTC time zone.
          val local = Calendar.getInstance().apply { timeInMillis = begin }
          val utc = Calendar.getInstance(TimeZone.getTimeZone("UTC")).apply {
            clear()
            set(local.get(Calendar.YEAR), local.get(Calendar.MONTH), local.get(Calendar.DAY_OF_MONTH))
          }
          put(Events.DTSTART, utc.timeInMillis)
          put(Events.DTEND, utc.timeInMillis + 24 * 60 * 60 * 1000)
          put(Events.EVENT_TIMEZONE, "UTC")
          put(Events.ALL_DAY, 1)
        } else {
          put(Events.DTSTART, begin)
          put(Events.DTEND, begin + 15 * 60 * 1000)
          put(Events.EVENT_TIMEZONE, TimeZone.getDefault().id)
        }
      }
      val uri = context.contentResolver.insert(Events.CONTENT_URI, values) ?: return@Function null
      val eventId = ContentUris.parseId(uri)
      context.contentResolver.insert(Reminders.CONTENT_URI, ContentValues().apply {
        put(Reminders.EVENT_ID, eventId)
        put(Reminders.MINUTES, 0)
        put(Reminders.METHOD, Reminders.METHOD_ALERT)
      })
      eventId.toDouble()
    }

    // Plan 8.2: Undo on the reminder card. True if the event was deleted.
    Function("deleteEvent") { id: Double ->
      if (!granted(Manifest.permission.WRITE_CALENDAR)) return@Function false
      context.contentResolver.delete(ContentUris.withAppendedId(Events.CONTENT_URI, id.toLong()), null, null) > 0
    }

    // Plan 8.1: starts the call without the dialer. False without CALL_PHONE, so JS opens the dialer instead.
    // Android itself sends emergency numbers to the dialer. Uri.fromParts keeps '#' and spaces from cutting the number.
    Function("placeCall") { number: String ->
      if (!granted(Manifest.permission.CALL_PHONE)) return@Function false
      start(Intent(Intent.ACTION_CALL, Uri.fromParts("tel", number, null)))
      true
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

    // Plan 8.8: the media volume now, in percent, and how much one volume step is (so JS can tell where "up" lands).
    Function("getVolume") {
      val am = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
      val max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC).coerceAtLeast(1)
      mapOf("pct" to Math.round(am.getStreamVolume(AudioManager.STREAM_MUSIC) * 100f / max), "step" to 100.0 / max)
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

    // Plan 2.3/3: size and last-modified time of a file by absolute path (the model may live outside filesBase()),
    // or null if there is no such file.
    Function("fileInfo") { path: String ->
      val f = File(path)
      if (f.isFile) mapOf("size" to f.length().toDouble(), "mtime" to f.lastModified().toDouble()) else null
    }

    // Plan 2.2: SHA-256 of a file as lowercase hex, read in 1 MB chunks so a 379 MB model never sits in memory.
    // An AsyncFunction runs off the JS thread.
    AsyncFunction("sha256") { path: String ->
      val md = MessageDigest.getInstance("SHA-256")
      File(path).inputStream().use { input ->
        val buf = ByteArray(1 shl 20)
        while (true) {
          val n = input.read(buf)
          if (n < 0) break
          md.update(buf, 0, n)
        }
      }
      md.digest().joinToString("") { "%02x".format(it.toInt() and 0xff) }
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
