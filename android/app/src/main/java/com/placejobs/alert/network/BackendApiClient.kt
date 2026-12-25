package com.placejobs.alert.network

import com.placejobs.alert.model.ContactInfo
import com.placejobs.alert.model.JobScanPayload
import com.placejobs.alert.model.LivePosting
import com.placejobs.alert.model.LocationScanResponse
import com.placejobs.alert.model.PlaceResult
import com.placejobs.alert.model.PortalLink
import com.placejobs.alert.model.UserSettings
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

class BackendApiClient {
    private val client = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .build()

    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()

    suspend fun scanLocation(
        latitude: Double,
        longitude: Double,
        settings: UserSettings,
        mutedPlaceIds: Set<String>
    ): Result<LocationScanResponse> = withContext(Dispatchers.IO) {
        val baseUrl = settings.backendUrl.trim().trimEnd('/')
        if (!baseUrl.startsWith("https://") && !baseUrl.startsWith("http://")) {
            return@withContext Result.failure(IllegalArgumentException("Invalid backend URL"))
        }

        val payload = JSONObject().apply {
            put("latitude", latitude)
            put("longitude", longitude)
            put("radiusMeters", settings.radiusMeters)
            put("keywords", settings.keywords)
            put("regionMode", settings.regionMode)
            put("categories", JSONArray(settings.categories.toList()))
            put("mutedPlaceIds", JSONArray(mutedPlaceIds.toList()))
        }

        val request = Request.Builder()
            .url("$baseUrl/api/scan-location")
            .post(payload.toString().toRequestBody(jsonMediaType))
            .build()

        runCatching {
            client.newCall(request).execute().use { resp ->
                val rawBody = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    val errMsg = runCatching { JSONObject(rawBody).optString("error") }
                        .getOrNull()
                        ?.ifBlank { null }
                        ?: "Server error (${resp.code})"
                    throw IllegalStateException(errMsg)
                }
                parseLocationScanResponse(JSONObject(rawBody))
            }
        }
    }

    suspend fun scanJobsForPlace(
        place: PlaceResult,
        settings: UserSettings
    ): Result<JobScanPayload> = withContext(Dispatchers.IO) {
        val baseUrl = settings.backendUrl.trim().trimEnd('/')
        val payload = JSONObject().apply {
            put("placeName", place.name)
            put("category", place.category)
            put("city", place.city)
            put("keywords", settings.keywords)
            put("regionMode", settings.regionMode)
            put("websiteUri", place.contact.websiteUri)
            put("phone", place.contact.phone)
        }
        val request = Request.Builder()
            .url("$baseUrl/api/jobs/scan")
            .post(payload.toString().toRequestBody(jsonMediaType))
            .build()

        runCatching {
            client.newCall(request).execute().use { resp ->
                val rawBody = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    val errMsg = runCatching { JSONObject(rawBody).optString("error") }
                        .getOrNull()
                        ?.ifBlank { null }
                        ?: "Job scan failed (${resp.code})"
                    throw IllegalStateException(errMsg)
                }
                parseJobPayload(JSONObject(rawBody))
            }
        }
    }

    private fun parseLocationScanResponse(root: JSONObject): LocationScanResponse {
        val placesArr = root.optJSONArray("places") ?: JSONArray()
        val places = buildList {
            for (i in 0 until placesArr.length()) {
                val obj = placesArr.optJSONObject(i) ?: continue
                add(parsePlace(obj))
            }
        }
        val primaryPlace = root.optJSONObject("primaryPlace")?.let(::parsePlace)
        val jobs = root.optJSONObject("jobs")?.let(::parseJobPayload)
        return LocationScanResponse(places = places, primaryPlace = primaryPlace, jobs = jobs)
    }

    private fun parsePlace(obj: JSONObject): PlaceResult {
        val contactObj = obj.optJSONObject("contact") ?: JSONObject()
        return PlaceResult(
            placeId = obj.optString("placeId"),
            name = obj.optString("name", "Unnamed Place"),
            category = obj.optString("category", "Other"),
            city = obj.optString("city"),
            formattedAddress = obj.optString("formattedAddress"),
            distanceMeters = if (obj.has("distanceMeters") && !obj.isNull("distanceMeters")) {
                obj.optInt("distanceMeters")
            } else null,
            contact = ContactInfo(
                phone = contactObj.optString("phone"),
                email = contactObj.optString("email"),
                websiteUri = contactObj.optString("websiteUri"),
                careersUrl = contactObj.optString("careersUrl"),
                googleMapsUri = contactObj.optString("googleMapsUri")
            )
        )
    }

    private fun parseJobPayload(obj: JSONObject): JobScanPayload {
        val liveArr = obj.optJSONArray("livePostings") ?: JSONArray()
        val live = buildList {
            for (i in 0 until liveArr.length()) {
                val j = liveArr.optJSONObject(i) ?: continue
                add(
                    LivePosting(
                        title = j.optString("title"),
                        employer = j.optString("employer"),
                        source = j.optString("source"),
                        url = j.optString("url"),
                        postedAt = j.optString("postedAt"),
                        snippet = j.optString("snippet")
                    )
                )
            }
        }
        val portalArr = obj.optJSONArray("portalLinks") ?: JSONArray()
        val portals = buildList {
            for (i in 0 until portalArr.length()) {
                val p = portalArr.optJSONObject(i) ?: continue
                add(
                    PortalLink(
                        source = p.optString("source"),
                        title = p.optString("title"),
                        url = p.optString("url"),
                        region = p.optString("region")
                    )
                )
            }
        }
        val contactObj = obj.optJSONObject("contact") ?: JSONObject()
        return JobScanPayload(
            livePostings = live,
            portalLinks = portals,
            contact = ContactInfo(
                phone = contactObj.optString("phone"),
                email = contactObj.optString("email"),
                websiteUri = contactObj.optString("websiteUri"),
                careersUrl = contactObj.optString("careersUrl"),
                googleMapsUri = contactObj.optString("googleMapsUri")
            ),
            scannedAt = obj.optString("scannedAt")
        )
    }
}
