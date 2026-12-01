package expo.modules.tinyintentactions

import android.app.Activity
import android.content.pm.PackageManager
import android.os.Build
import com.google.android.gms.tasks.Task
import com.google.android.play.core.assetpacks.AssetPackException
import com.google.android.play.core.assetpacks.AssetPackManager
import com.google.android.play.core.assetpacks.AssetPackManagerFactory
import com.google.android.play.core.assetpacks.AssetPackState
import com.google.android.play.core.assetpacks.AssetPackStateUpdateListener
import com.google.android.play.core.assetpacks.AssetPackStates
import com.google.android.play.core.assetpacks.model.AssetPackErrorCode
import com.google.android.play.core.assetpacks.model.AssetPackStatus
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

// RELEASE_PLAN.md Phase 5: the bridge to Play Asset Delivery for the fast-follow pack "model_pack" (Phase 4, SRS D3).
// The Play Store downloads the pack right after install (this app has no INTERNET permission) and keeps it as plain
// files in the app's private storage, where llama.cpp can open the model. An install that didn't come from Play (adb,
// sideload) has no pack: the calls report "unavailable" and JS falls back to the folder adb pushes to (Phase 3).
class ModelPackModule : Module() {
  private val pack = "model_pack"
  private val manager: AssetPackManager by lazy {
    AssetPackManagerFactory.getInstance(appContext.reactContext ?: throw IllegalStateException("React context unavailable"))
  }
  private val listener = object : AssetPackStateUpdateListener {
    override fun onStateUpdate(state: AssetPackState) {
      if (state.name() == pack) sendEvent("onModelPack", stateMap(state))
    }
  }

  private fun statusName(status: Int) = when (status) {
    AssetPackStatus.PENDING -> "pending"
    AssetPackStatus.DOWNLOADING -> "downloading"
    AssetPackStatus.TRANSFERRING -> "transferring"
    AssetPackStatus.COMPLETED -> "completed"
    AssetPackStatus.FAILED -> "failed"
    AssetPackStatus.CANCELED -> "canceled"
    AssetPackStatus.WAITING_FOR_WIFI -> "waitingWifi"
    AssetPackStatus.NOT_INSTALLED -> "notInstalled"
    AssetPackStatus.REQUIRES_USER_CONFIRMATION -> "requiresConfirmation"
    else -> "unknown"
  }

  private fun stateMap(s: AssetPackState) = mapOf(
    "status" to statusName(s.status()),
    "error" to s.errorCode(),
    "downloaded" to s.bytesDownloaded().toDouble(),
    "total" to s.totalBytesToDownload().toDouble(),
  )

  // These codes mean "no pack service for this install" (not from Play, no Play Store, ...), not a failed download.
  private val unavailableCodes = setOf(
    AssetPackErrorCode.APP_UNAVAILABLE,
    AssetPackErrorCode.PACK_UNAVAILABLE,
    AssetPackErrorCode.API_NOT_AVAILABLE,
    AssetPackErrorCode.ACCESS_DENIED,
    AssetPackErrorCode.APP_NOT_OWNED,
    AssetPackErrorCode.UNRECOGNIZED_INSTALLATION,
  )

  private fun failureMap(e: Exception?): Map<String, Any> {
    val code = (e as? AssetPackException)?.errorCode ?: AssetPackErrorCode.API_NOT_AVAILABLE
    val status = if (code in unavailableCodes) "unavailable" else "failed"
    return mapOf("status" to status, "error" to code, "downloaded" to 0.0, "total" to 0.0)
  }

  // Play serves packs only to installs it made, or to a bundletool --local-testing install (bundletool marks it with
  // "local_testing_dir" metadata). Asked about an adb install, Play answered NETWORK_ERROR (-6) on a Pixel 7a, so the
  // installer is checked first instead of trusting the error code.
  private fun packsPossible(): Boolean {
    val ctx = appContext.reactContext ?: return false
    val pm = ctx.packageManager
    val installer = try {
      if (Build.VERSION.SDK_INT >= 30) pm.getInstallSourceInfo(ctx.packageName).installingPackageName
      else @Suppress("DEPRECATION") pm.getInstallerPackageName(ctx.packageName)
    } catch (_: Exception) {
      null
    }
    if (installer == "com.android.vending") return true
    val meta = pm.getApplicationInfo(ctx.packageName, PackageManager.GET_META_DATA).metaData
    return meta?.containsKey("local_testing_dir") == true
  }

  private val notFromPlay = mapOf("status" to "unavailable", "error" to AssetPackErrorCode.APP_UNAVAILABLE, "downloaded" to 0.0, "total" to 0.0)

  private fun resolveState(task: Task<AssetPackStates>, promise: Promise) {
    task.addOnCompleteListener { t ->
      val s = if (t.isSuccessful) t.result.packStates()[pack] else null
      promise.resolve(if (s != null) stateMap(s) else failureMap(t.exception))
    }
  }

  override fun definition() = ModuleDefinition {
    Name("TinyIntentModelPack")
    Events("onModelPack")

    OnStartObserving { manager.registerListener(listener) }
    OnStopObserving { manager.unregisterListener(listener) }

    // The pack's assets folder (the model is at <it>/models/<file>), or null while it isn't on the phone.
    Function("modelPackPath") {
      try {
        manager.getPackLocation(pack)?.assetsPath()
      } catch (_: Exception) {
        null
      }
    }

    AsyncFunction("modelPackState") { promise: Promise ->
      if (!packsPossible()) promise.resolve(notFromPlay) else resolveState(manager.getPackStates(listOf(pack)), promise)
    }

    // Starts the download, or resumes or retries it. Progress then arrives as onModelPack events.
    AsyncFunction("fetchModelPack") { promise: Promise ->
      if (!packsPossible()) promise.resolve(notFromPlay) else resolveState(manager.fetch(listOf(pack)), promise)
    }

    // Play's own "download over mobile data?" dialog, for waitingWifi / requiresConfirmation. True if the user agreed.
    AsyncFunction("confirmCellular") { promise: Promise ->
      val activity = appContext.currentActivity ?: return@AsyncFunction promise.resolve(false)
      manager.showConfirmationDialog(activity).addOnCompleteListener { t ->
        promise.resolve(t.isSuccessful && t.result == Activity.RESULT_OK)
      }
    }.runOnQueue(Queues.MAIN)

    // FR-32 "Delete model". The model must be released first (JS does that).
    AsyncFunction("removeModelPack") { promise: Promise ->
      manager.removePack(pack).addOnCompleteListener { t -> promise.resolve(t.isSuccessful) }
    }
  }
}
