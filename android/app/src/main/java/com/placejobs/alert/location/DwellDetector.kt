package com.placejobs.alert.location

import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Battery-friendly dwell detector: avoids triggering while driving past at speed
 * and fires once the user remains near a spot for at least [dwellMinutes].
 */
class DwellDetector(
    private val maxClusterRadiusMeters: Double = 80.0,
    private val maxDrivingSpeedMps: Float = 5.0f
) {
    private var anchorLat: Double? = null
    private var anchorLng: Double? = null
    private var anchorStartedMs: Long = 0L
    private var triggeredForAnchor: Boolean = false

    fun onLocationFix(
        latitude: Double,
        longitude: Double,
        speedMps: Float,
        nowMs: Long,
        dwellMinutes: Int
    ): Boolean {
        if (speedMps > maxDrivingSpeedMps) {
            reset()
            return false
        }
        val aLat = anchorLat
        val aLng = anchorLng
        if (aLat == null || aLng == null) {
            anchorLat = latitude
            anchorLng = longitude
            anchorStartedMs = nowMs
            triggeredForAnchor = false
            return false
        }

        val dist = haversineMeters(aLat, aLng, latitude, longitude)
        if (dist > maxClusterRadiusMeters) {
            anchorLat = latitude
            anchorLng = longitude
            anchorStartedMs = nowMs
            triggeredForAnchor = false
            return false
        }

        val dwellMs = dwellMinutes.coerceAtLeast(1) * 60_000L
        if (!triggeredForAnchor && (nowMs - anchorStartedMs) >= dwellMs) {
            triggeredForAnchor = true
            return true
        }
        return false
    }

    fun reset() {
        anchorLat = null
        anchorLng = null
        anchorStartedMs = 0L
        triggeredForAnchor = false
    }

    companion object {
        fun haversineMeters(lat1: Double, lng1: Double, lat2: Double, lng2: Double): Double {
            val r = 6371000.0
            val dLat = Math.toRadians(lat2 - lat1)
            val dLng = Math.toRadians(lng2 - lng1)
            val a = sin(dLat / 2) * sin(dLat / 2) +
                cos(Math.toRadians(lat1)) * cos(Math.toRadians(lat2)) *
                sin(dLng / 2) * sin(dLng / 2)
            return 2 * r * atan2(sqrt(a), sqrt(1 - a))
        }
    }
}
