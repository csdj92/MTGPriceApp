package com.lorcanacollector.background

import android.view.View
import com.facebook.fbreact.specs.NativeHeadlessJsTaskSupportSpec
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.jstasks.HeadlessJsTaskContext
import com.facebook.react.module.annotations.ReactModule
import com.facebook.react.uimanager.ReactShadowNode
import com.facebook.react.uimanager.ViewManager

/**
 * Provides the HeadlessJsTaskSupport native module. RN 0.83 ships it as an
 * internal class that no core package registers, so AppRegistry could not report
 * a headless task as finished and PriceRefreshWorker waited for the full timeout.
 * Same behavior as com.facebook.react.modules.core.HeadlessJsTaskSupportModule.
 */
@ReactModule(name = NativeHeadlessJsTaskSupportSpec.NAME)
class HeadlessTaskSupportModule(reactContext: ReactApplicationContext) :
    NativeHeadlessJsTaskSupportSpec(reactContext) {

  override fun notifyTaskFinished(taskIdDouble: Double) {
    val taskId = taskIdDouble.toInt()
    val tasks = HeadlessJsTaskContext.getInstance(reactApplicationContext)
    if (tasks.isTaskRunning(taskId)) {
      tasks.finishTask(taskId)
    }
  }

  override fun notifyTaskRetry(taskIdDouble: Double, promise: Promise) {
    val taskId = taskIdDouble.toInt()
    val tasks = HeadlessJsTaskContext.getInstance(reactApplicationContext)
    promise.resolve(tasks.isTaskRunning(taskId) && tasks.retryTask(taskId))
  }
}

class BackgroundPackage : ReactPackage {
  override fun createViewManagers(
      reactContext: ReactApplicationContext
  ): List<ViewManager<View, ReactShadowNode<*>>> = emptyList()

  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
      listOf(HeadlessTaskSupportModule(reactContext), PriceAlertModule(reactContext))
}
