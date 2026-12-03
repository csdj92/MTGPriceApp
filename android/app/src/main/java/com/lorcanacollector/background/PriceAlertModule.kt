package com.lorcanacollector.background

import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.lorcanacollector.MainActivity
import com.lorcanacollector.R

/**
 * Shows price-alert notifications for src/services/priceAlerts.ts. Works from the
 * background job too (headless JS). Tapping one opens the app's watchlist through
 * the lorcanacollector://watchlist link.
 */
class PriceAlertModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

  override fun getName(): String = "PriceAlertNotifier"

  private fun ensureChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = reactContext.getSystemService(NotificationManager::class.java) ?: return
    if (manager.getNotificationChannel(CHANNEL_ID) == null) {
      val channel = NotificationChannel(CHANNEL_ID, "Price alerts", NotificationManager.IMPORTANCE_DEFAULT)
      channel.description = "When a watched card reaches your buy or sell price"
      manager.createNotificationChannel(channel)
    }
  }

  @ReactMethod
  fun areEnabled(promise: Promise) {
    promise.resolve(NotificationManagerCompat.from(reactContext).areNotificationsEnabled())
  }

  @SuppressLint("MissingPermission") // checked with areNotificationsEnabled(); SecurityException caught
  @ReactMethod
  fun show(key: String, title: String, body: String, promise: Promise) {
    try {
      val manager = NotificationManagerCompat.from(reactContext)
      if (!manager.areNotificationsEnabled()) {
        promise.resolve(false)
        return
      }
      ensureChannel()
      val open = Intent(Intent.ACTION_VIEW, Uri.parse("lorcanacollector://watchlist"))
          .setClass(reactContext, MainActivity::class.java)
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
      val pending = PendingIntent.getActivity(
          reactContext, key.hashCode(), open,
          PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
      val notification = NotificationCompat.Builder(reactContext, CHANNEL_ID)
          .setSmallIcon(R.drawable.ic_stat_price_alert)
          .setContentTitle(title)
          .setContentText(body)
          .setStyle(NotificationCompat.BigTextStyle().bigText(body))
          .setContentIntent(pending)
          .setAutoCancel(true)
          .setPriority(NotificationCompat.PRIORITY_DEFAULT)
          .setCategory(NotificationCompat.CATEGORY_RECOMMENDATION)
          .build()
      manager.notify(key.hashCode(), notification)
      promise.resolve(true)
    } catch (e: SecurityException) {
      promise.resolve(false)
    } catch (e: Exception) {
      promise.reject("NOTIFY_FAILED", e)
    }
  }

  companion object {
    const val CHANNEL_ID = "price_alerts"
  }
}
