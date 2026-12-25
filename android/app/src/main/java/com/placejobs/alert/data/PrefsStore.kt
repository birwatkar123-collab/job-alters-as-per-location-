package com.placejobs.alert.data

import android.content.Context
import com.placejobs.alert.BuildConfig
import com.placejobs.alert.model.ALL_CATEGORIES
import com.placejobs.alert.model.SavedAlert
import com.placejobs.alert.model.UserSettings
import org.json.JSONArray
import org.json.JSONObject
import java.util.Calendar

class PrefsStore(context: Context) {
    private val prefs = context.getSharedPreferences("placejobs_alert_prefs", Context.MODE_PRIVATE)

    fun loadSettings(): UserSettings {
        val cats = prefs.getStringSet("categories", null) ?: ALL_CATEGORIES.toSet()
        return UserSettings(
            backendUrl = prefs.getString("backend_url", BuildConfig.DEFAULT_BACKEND_URL)
                ?.ifBlank { BuildConfig.DEFAULT_BACKEND_URL }
                ?: BuildConfig.DEFAULT_BACKEND_URL,
            categories = cats.ifEmpty { ALL_CATEGORIES.toSet() },
            keywords = prefs.getString("keywords", "") ?: "",
            regionMode = prefs.getString("region_mode", "both") ?: "both",
            radiusMeters = prefs.getInt("radius_meters", 250).coerceIn(50, 2000),
            dwellMinutes = prefs.getInt("dwell_minutes", 2).coerceIn(1, 30),
            cooldownDays = prefs.getInt("cooldown_days", 7).coerceIn(1, 30),
            dailyCap = prefs.getInt("daily_cap", 6).coerceIn(1, 20),
            quietStartHour = prefs.getInt("quiet_start_hour", 22).coerceIn(0, 23),
            quietEndHour = prefs.getInt("quiet_end_hour", 7).coerceIn(0, 23),
            monitoringEnabled = prefs.getBoolean("monitoring_enabled", false)
        )
    }

    fun saveSettings(settings: UserSettings) {
        prefs.edit()
            .putString("backend_url", settings.backendUrl.trim().trimEnd('/'))
            .putStringSet("categories", settings.categories)
            .putString("keywords", settings.keywords.trim())
            .putString("region_mode", settings.regionMode)
            .putInt("radius_meters", settings.radiusMeters.coerceIn(50, 2000))
            .putInt("dwell_minutes", settings.dwellMinutes.coerceIn(1, 30))
            .putInt("cooldown_days", settings.cooldownDays.coerceIn(1, 30))
            .putInt("daily_cap", settings.dailyCap.coerceIn(1, 20))
            .putInt("quiet_start_hour", settings.quietStartHour)
            .putInt("quiet_end_hour", settings.quietEndHour)
            .putBoolean("monitoring_enabled", settings.monitoringEnabled)
            .apply()
    }

    fun setMonitoringEnabled(enabled: Boolean) {
        prefs.edit().putBoolean("monitoring_enabled", enabled).apply()
    }

    // Stores only placeId -> cooldown expiry timestamp (compliant with Maps ToS; no Places attributes cached)
    fun getActiveCooldownPlaceIds(nowMs: Long = System.currentTimeMillis()): Set<String> {
        val raw = prefs.getString("place_cooldowns", "{}") ?: "{}"
        val obj = runCatching { JSONObject(raw) }.getOrDefault(JSONObject())
        val active = mutableSetOf<String>()
        val cleaned = JSONObject()
        val keys = obj.keys()
        while (keys.hasNext()) {
            val pid = keys.next()
            val until = obj.optLong(pid, 0L)
            if (until > nowMs) {
                active.add(pid)
                cleaned.put(pid, until)
            }
        }
        prefs.edit().putString("place_cooldowns", cleaned.toString()).apply()
        return active
    }

    fun recordPlaceCooldown(placeId: String, days: Int, nowMs: Long = System.currentTimeMillis()) {
        if (placeId.isBlank()) return
        val raw = prefs.getString("place_cooldowns", "{}") ?: "{}"
        val obj = runCatching { JSONObject(raw) }.getOrDefault(JSONObject())
        obj.put(placeId, nowMs + days.toLong() * 86_400_000L)
        prefs.edit().putString("place_cooldowns", obj.toString()).apply()
    }

    fun clearAllCooldowns() {
        prefs.edit().putString("place_cooldowns", "{}").apply()
    }

    fun canSendNotificationToday(dailyCap: Int): Boolean {
        val dayKey = todayKey()
        val savedDay = prefs.getString("notif_day", "")
        val count = if (savedDay == dayKey) prefs.getInt("notif_count", 0) else 0
        return count < dailyCap
    }

    fun recordNotificationSent() {
        val dayKey = todayKey()
        val savedDay = prefs.getString("notif_day", "")
        val count = if (savedDay == dayKey) prefs.getInt("notif_count", 0) else 0
        prefs.edit()
            .putString("notif_day", dayKey)
            .putInt("notif_count", count + 1)
            .apply()
    }

    fun isQuietHours(quietStartHour: Int, quietEndHour: Int): Boolean {
        val hour = Calendar.getInstance().get(Calendar.HOUR_OF_DAY)
        return if (quietStartHour <= quietEndHour) {
            hour in quietStartHour until quietEndHour
        } else {
            hour >= quietStartHour || hour < quietEndHour
        }
    }

    fun loadAlerts(nowMs: Long = System.currentTimeMillis()): List<SavedAlert> {
        val cutoff = nowMs - 30L * 86_400_000L
        val raw = prefs.getString("saved_alerts", "[]") ?: "[]"
        val arr = runCatching { JSONArray(raw) }.getOrDefault(JSONArray())
        val list = mutableListOf<SavedAlert>()
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            val createdAt = o.optLong("createdAtMs", 0L)
            if (createdAt < cutoff) continue
            list.add(
                SavedAlert(
                    id = o.optString("id"),
                    placeId = o.optString("placeId"),
                    placeName = o.optString("placeName"),
                    category = o.optString("category"),
                    city = o.optString("city"),
                    title = o.optString("title"),
                    source = o.optString("source"),
                    url = o.optString("url"),
                    matchType = o.optString("matchType", "portal_search"),
                    contactPhone = o.optString("contactPhone"),
                    contactEmail = o.optString("contactEmail"),
                    websiteUri = o.optString("websiteUri"),
                    status = o.optString("status", "new"),
                    createdAtMs = createdAt
                )
            )
        }
        return list.sortedByDescending { it.createdAtMs }
    }

    fun upsertAlerts(newAlerts: List<SavedAlert>) {
        val existing = loadAlerts().toMutableList()
        val existingUrls = existing.map { it.url }.toMutableSet()
        for (a in newAlerts) {
            if (a.url !in existingUrls) {
                existing.add(0, a)
                existingUrls.add(a.url)
            }
        }
        saveAlertsList(existing.take(150))
    }

    fun updateAlertStatus(alertId: String, status: String) {
        val updated = loadAlerts().map { if (it.id == alertId) it.copy(status = status) else it }
        saveAlertsList(updated)
    }

    private fun saveAlertsList(list: List<SavedAlert>) {
        val arr = JSONArray()
        for (a in list) {
            arr.put(
                JSONObject().apply {
                    put("id", a.id)
                    put("placeId", a.placeId)
                    put("placeName", a.placeName)
                    put("category", a.category)
                    put("city", a.city)
                    put("title", a.title)
                    put("source", a.source)
                    put("url", a.url)
                    put("matchType", a.matchType)
                    put("contactPhone", a.contactPhone)
                    put("contactEmail", a.contactEmail)
                    put("websiteUri", a.websiteUri)
                    put("status", a.status)
                    put("createdAtMs", a.createdAtMs)
                }
            )
        }
        prefs.edit().putString("saved_alerts", arr.toString()).apply()
    }

    private fun todayKey(): String {
        val c = Calendar.getInstance()
        return "${c.get(Calendar.YEAR)}-${c.get(Calendar.DAY_OF_YEAR)}"
    }
}
