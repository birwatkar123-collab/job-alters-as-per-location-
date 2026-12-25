package com.placejobs.alert.service

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat
import com.placejobs.alert.data.PrefsStore

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED) return
        val settings = PrefsStore(context).loadSettings()
        if (settings.monitoringEnabled) {
            val svc = Intent(context, LocationScanService::class.java).apply {
                action = LocationScanService.ACTION_START
            }
            ContextCompat.startForegroundService(context, svc)
        }
    }
}
