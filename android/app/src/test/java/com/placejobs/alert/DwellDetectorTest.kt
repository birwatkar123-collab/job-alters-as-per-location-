package com.placejobs.alert

import com.placejobs.alert.location.DwellDetector
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DwellDetectorTest {
    @Test
    fun triggersOnceAfterStayingWithinRadiusForDwellDuration() {
        val detector = DwellDetector(maxClusterRadiusMeters = 80.0, maxDrivingSpeedMps = 5.0f)
        val t0 = 1_000_000L
        assertFalse(detector.onLocationFix(19.0760, 72.8777, 0.5f, t0, dwellMinutes = 2))
        assertFalse(detector.onLocationFix(19.0761, 72.8777, 0.4f, t0 + 60_000L, dwellMinutes = 2))
        assertTrue(detector.onLocationFix(19.0761, 72.8778, 0.2f, t0 + 125_000L, dwellMinutes = 2))
        // Should not trigger again for the same stationary anchor
        assertFalse(detector.onLocationFix(19.0761, 72.8778, 0.0f, t0 + 185_000L, dwellMinutes = 2))
    }

    @Test
    fun skipsDriveByAtRoadSpeed() {
        val detector = DwellDetector(maxClusterRadiusMeters = 80.0, maxDrivingSpeedMps = 5.0f)
        val t0 = 2_000_000L
        assertFalse(detector.onLocationFix(19.0760, 72.8777, 12.0f, t0, dwellMinutes = 1))
        assertFalse(detector.onLocationFix(19.0760, 72.8777, 12.0f, t0 + 90_000L, dwellMinutes = 1))
    }
}
