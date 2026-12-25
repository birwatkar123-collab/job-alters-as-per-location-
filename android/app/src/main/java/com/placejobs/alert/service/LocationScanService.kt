package com.placejobs.alert.service

import android.Manifest
import android.app.Service
import android.content.Intent
import android.content.pm.PackageManager
import android.os.IBinder
import android.os.Looper
import androidx.core.content.ContextCompat
import com.google.android.gms.location.FusedLocationProviderClient
import com.google.android.gms.location.LocationCallback
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationResult
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.placejobs.alert.data.PrefsStore
import com.placejobs.alert.location.DwellDetector
import com.placejobs.alert.model.SavedAlert
import com.placejobs.alert.network.BackendApiClient
import com.placejobs.alert.notify.JobAlertNotifier
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import java.util.UUID

class LocationScanService : Service() {
    companion object {
        const val ACTION_START = "com.placejobs.alert.ACTION_START"
        const val ACTION_STOP = "com.placejobs.alert.ACTION_STOP"
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private lateinit var fusedClient: FusedLocationProviderClient
    private lateinit var store: PrefsStore
    private val api = BackendApiClient()
    private val dwellDetector = DwellDetector()
    private var locationCallback: LocationCallback? = null

    override fun onCreate() {
        super.onCreate()
        fusedClient = LocationServices.getFusedLocationProviderClient(this)
        store = PrefsStore(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            store.setMonitoringEnabled(false)
            stopSelf()
            return START_NOT_STICKY
        }

        store.setMonitoringEnabled(true)
        startForeground(
            JobAlertNotifier.SERVICE_NOTIFICATION_ID,
            JobAlertNotifier.buildServiceNotification(
                this,
                "Scanning nearby malls, hospitals & offices when you stop"
            )
        )
        startLocationUpdates()
        return START_STICKY
    }

    private fun startLocationUpdates() {
        val hasFine = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.ACCESS_FINE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
        val hasCoarse = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.ACCESS_COARSE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
        if (!hasFine && !hasCoarse) {
            stopSelf()
            return
        }

        locationCallback?.let { fusedClient.removeLocationUpdates(it) }

        val request = LocationRequest.Builder(
            Priority.PRIORITY_BALANCED_POWER_ACCURACY,
            60_000L
        )
            .setMinUpdateIntervalMillis(30_000L)
            .setMinUpdateDistanceMeters(40f)
            .build()

        val cb = object : LocationCallback() {
            override fun onLocationResult(result: LocationResult) {
                val loc = result.lastLocation ?: return
                val settings = store.loadSettings()
                val shouldScan = dwellDetector.onLocationFix(
                    latitude = loc.latitude,
                    longitude = loc.longitude,
                    speedMps = loc.speed,
                    nowMs = System.currentTimeMillis(),
                    dwellMinutes = settings.dwellMinutes
                )
                if (!shouldScan) return
                if (store.isQuietHours(settings.quietStartHour, settings.quietEndHour)) return
                if (!store.canSendNotificationToday(settings.dailyCap)) return

                scope.launch {
                    val cooldownIds = store.getActiveCooldownPlaceIds()
                    val scan = api.scanLocation(
                        latitude = loc.latitude,
                        longitude = loc.longitude,
                        settings = settings,
                        mutedPlaceIds = cooldownIds
                    ).getOrNull() ?: return@launch

                    val place = scan.primaryPlace ?: return@launch
                    val jobs = scan.jobs ?: return@launch
                    if (place.placeId.isBlank() || place.placeId in cooldownIds) return@launch

                    store.recordPlaceCooldown(place.placeId, settings.cooldownDays)
                    val now = System.currentTimeMillis()
                    val phone = jobs.contact.phone.ifBlank { place.contact.phone }
                    val email = jobs.contact.email
                    val website = jobs.contact.careersUrl.ifBlank { place.contact.websiteUri }

                    val toSave = buildList {
                        for (live in jobs.livePostings.take(5)) {
                            add(
                                SavedAlert(
                                    id = UUID.randomUUID().toString(),
                                    placeId = place.placeId,
                                    placeName = place.name,
                                    category = place.category,
                                    city = place.city,
                                    title = live.title,
                                    source = live.source,
                                    url = live.url,
                                    matchType = "live_posting",
                                    contactPhone = phone,
                                    contactEmail = email,
                                    websiteUri = website,
                                    status = "new",
                                    createdAtMs = now
                                )
                            )
                        }
                    }

                    if (toSave.isNotEmpty()) {
                        store.upsertAlerts(toSave)
                        store.recordNotificationSent()
                        JobAlertNotifier.postJobAlertNotification(this@LocationScanService, place, jobs)
                    }
                }
            }
        }
        locationCallback = cb
        fusedClient.requestLocationUpdates(request, cb, Looper.getMainLooper())
    }

    override fun onDestroy() {
        locationCallback?.let { fusedClient.removeLocationUpdates(it) }
        scope.cancel()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null
}
