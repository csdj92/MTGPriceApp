package com.lorcanacollector.background

import android.content.Context
import android.util.Log
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.facebook.react.ReactApplication
import com.facebook.react.ReactInstanceEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import com.facebook.react.jstasks.HeadlessJsTaskEventListener
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.coroutines.resume

/**
 * Once a day (on any network, not on low battery) runs the JS task 'PriceRefresh'
 * registered in index.js, which refreshes every price by set if the last refresh
 * is over a day old (src/services/dailyPriceRefresh.ts).
 *
 * The task is started directly on the React context rather than through
 * HeadlessJsTaskService: Android 8+ does not let a background app start a
 * service, and this worker usually runs while the app is in the background.
 */
class PriceRefreshWorker(appContext: Context, params: WorkerParameters) :
    CoroutineWorker(appContext, params) {

  override suspend fun doWork(): Result = withContext(Dispatchers.Main) {
    val finished = withTimeoutOrNull(TASK_TIMEOUT_MS + 30_000) {
      val reactContext = reactContext()
      runTask(reactContext)
    }
    if (finished == null) {
      Log.w(TAG, "Price refresh did not finish in time")
      Result.retry()
    } else {
      Result.success()
    }
  }

  private suspend fun reactContext(): ReactContext {
    val reactHost = (applicationContext as ReactApplication).reactHost
        ?: error("ReactHost is not available")
    reactHost.currentReactContext?.let { return it }
    return suspendCancellableCoroutine { cont ->
      val listener = object : ReactInstanceEventListener {
        override fun onReactContextInitialized(context: ReactContext) {
          reactHost.removeReactInstanceEventListener(this)
          if (cont.isActive) cont.resume(context)
        }
      }
      reactHost.addReactInstanceEventListener(listener)
      cont.invokeOnCancellation { reactHost.removeReactInstanceEventListener(listener) }
      reactHost.start()
    }
  }

  private suspend fun runTask(reactContext: ReactContext): Unit = suspendCancellableCoroutine { cont ->
    val tasks = HeadlessJsTaskContext.getInstance(reactContext)
    var taskId = -1
    val listener = object : HeadlessJsTaskEventListener {
      override fun onHeadlessJsTaskStart(id: Int) = Unit
      override fun onHeadlessJsTaskFinish(id: Int) {
        if (id != taskId) return
        tasks.removeTaskEventListener(this)
        if (cont.isActive) cont.resume(Unit)
      }
    }
    tasks.addTaskEventListener(listener)
    cont.invokeOnCancellation { tasks.removeTaskEventListener(listener) }
    // Allowed in the foreground too: if the app is open, the JS side shares one refresh.
    taskId = tasks.startTask(
        HeadlessJsTaskConfig(TASK_KEY, Arguments.createMap(), TASK_TIMEOUT_MS, true)
    )
    Log.i(TAG, "Started price refresh task $taskId")
  }

  companion object {
    private const val TAG = "PriceRefreshWorker"
    private const val TASK_KEY = "PriceRefresh"
    private const val TASK_TIMEOUT_MS = 5 * 60 * 1000L
    private const val WORK_NAME = "price-refresh"
    // Name used by an earlier test build; cancelled so only one schedule exists.
    private const val OLD_WORK_NAME = "daily-price-refresh"

    /**
     * Safe to call on every launch. UPDATE keeps the existing period (it does not
     * postpone the next run) but applies changes to this request. No initial delay:
     * the JS side does nothing if prices were refreshed within the last day.
     */
    fun schedule(context: Context) {
      val request = PeriodicWorkRequestBuilder<PriceRefreshWorker>(1, TimeUnit.DAYS)
          .setConstraints(
              Constraints.Builder()
                  .setRequiredNetworkType(NetworkType.CONNECTED)
                  .setRequiresBatteryNotLow(true)
                  .build()
          )
          .build()
      val workManager = WorkManager.getInstance(context)
      workManager.cancelUniqueWork(OLD_WORK_NAME)
      workManager.enqueueUniquePeriodicWork(WORK_NAME, ExistingPeriodicWorkPolicy.UPDATE, request)
    }
  }
}
